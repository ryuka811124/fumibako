import { routeApproval } from '../../shared/approval.js';
import { yen } from '../../shared/format.js';
import { isDraft, label, publishedAs } from '../../shared/versions.js';
import { db } from '../db/db.js';
import { runFlow } from '../flows/engine.js';
import { HttpError, requireDocument, type SessionUser } from './access.js';
import { audit } from './audit.js';
import { metadataOf } from './documents.js';
import { notify } from './notify.js';
import { reindex } from './search.js';
import { getSettings } from './settings.js';

async function approverIds() {
  const cfg = await getSettings();
  const legal = cfg.legalApproverId ?? (await db.selectFrom('users').select('id').where('role', '=', 'legal').where('active', '=', true).orderBy('id').executeTakeFirst())?.id;
  const exec = cfg.executiveApproverId;
  if (!legal || !exec) throw new HttpError(500, '設定画面で法務・役員の承認者を登録してください');
  return { legal, exec, threshold: cfg.approvalAmountThreshold };
}

/**
 * Sends the current draft for approval. The route is decided now, by the 承認ルートの決定 flow,
 * and stored with the request, so later changes to the organisation do not change it.
 */
export async function submitForApproval(u: SessionUser, documentId: number, note: string) {
  const { doc } = await requireDocument(u, documentId, 'edit');
  if (doc.status !== '下書き' && doc.status !== '差戻し') throw new HttpError(409, `${doc.status}の文書は申請できません`);
  if (doc.checked_out_by) throw new HttpError(409, 'チェックアウト中は申請できません（チェックインしてください）');
  const version = await db.selectFrom('versions').selectAll().where('id', '=', doc.current_version_id!).executeTakeFirstOrThrow();
  if (!isDraft(version)) throw new HttpError(409, '最新版が下書き（0.x / 1.x）ではありません');
  const type = await db.selectFrom('document_types').selectAll().where('id', '=', doc.type_id).executeTakeFirstOrThrow();
  const contract = doc.contract_id ? await db.selectFrom('contracts').selectAll().where('id', '=', doc.contract_id).executeTakeFirst() : null;
  const ids = await approverIds();
  const manager = u.manager_id ? await db.selectFrom('users').select(['id', 'manager_id']).where('id', '=', u.manager_id).executeTakeFirst() : null;

  let approvalId = 0;
  const run = await runFlow('承認ルートの決定', 'イベント', u.id, async (ctx) => {
    const steps = (await ctx.step('ルールの適用', async () => {
      const route = routeApproval({
        requesterId: u.id,
        requesterManagerId: manager?.id ?? null,
        managerOfManagerId: manager?.manager_id ?? null,
        isContract: type.is_contract,
        confidential: doc.confidentiality === '機密',
        amount: contract?.amount ?? null,
        legalApproverId: ids.legal,
        executiveApproverId: ids.exec,
        amountThreshold: ids.threshold
      });
      const why = [type.is_contract ? '契約書' : type.name, doc.confidentiality, contract?.amount != null ? yen(contract.amount) : null].filter(Boolean).join('・');
      return { detail: `${why} → ${route.map((s) => s.name).join(' → ')}`, value: route };
    }))!;
    const names = new Map((await db.selectFrom('users').select(['id', 'name']).where('id', 'in', steps.map((s) => s.approverId)).execute()).map((r) => [r.id, r.name]));
    await ctx.step('申請の登録', async () => {
      await db.transaction().execute(async (tx) => {
        const a = await tx.insertInto('approvals').values({ document_id: documentId, version_id: version.id, status: '進行中', requested_by: u.id, note: note.trim() }).returning('id').executeTakeFirstOrThrow();
        approvalId = a.id;
        await tx
          .insertInto('approval_steps')
          .values(steps.map((s, i) => ({ approval_id: a.id, seq: i + 1, name: s.name, approver_id: s.approverId, reason: s.reason, status: i === 0 ? ('承認待ち' as const) : ('待機' as const) })))
          .execute();
        await tx.updateTable('documents').set({ status: '承認待ち', updated_at: new Date() }).where('id', '=', documentId).execute();
        if (contract && contract.status === '下書き') await tx.updateTable('contracts').set({ status: '承認待ち', updated_at: new Date() }).where('id', '=', contract.id).execute();
        await audit({ actorId: u.id, action: '承認申請', objectType: 'document', objectId: documentId, objectLabel: doc.title, detail: { version: label(version), route: steps.map((s) => `${s.name}:${names.get(s.approverId)}`), note: note.trim() } }, tx);
      });
      return { detail: `版 ${label(version)}・${steps.length} 段階（${steps.map((s) => names.get(s.approverId)).join(' → ')}）` };
    });
    await ctx.step('承認者への通知', async () => {
      const r = await notify(steps[0].approverId, {
        title: `承認依頼：${doc.title}`,
        body: `${u.name} さんから「${doc.title}」版 ${label(version)} の承認依頼です（${steps[0].name}）。${note.trim() ? `\nコメント：${note.trim()}` : ''}`,
        link: `/documents/${documentId}?tab=approval`
      });
      return { detail: `${names.get(steps[0].approverId)} さんへ通知${r === '失敗' ? '（メール失敗）' : ''}`, warn: r === '失敗' };
    });
    return { summary: `「${doc.title}」${steps.map((s) => s.name).join(' → ')}`, value: steps };
  });
  if (run.status === '失敗') throw new HttpError(400, run.summary.replace(/^エラー: /, ''));
  await reindex([documentId]);
  return { approvalId, runId: run.runId };
}

async function openApproval(approvalId: number) {
  const a = await db.selectFrom('approvals').selectAll().where('id', '=', approvalId).executeTakeFirst();
  if (!a) throw new HttpError(404, '承認依頼が見つかりません');
  if (a.status !== '進行中') throw new HttpError(409, `この依頼は${a.status}済みです`);
  const steps = await db.selectFrom('approval_steps').selectAll().where('approval_id', '=', approvalId).orderBy('seq').execute();
  return { a, steps };
}

/** An approver's decision on the current step. The last approval publishes the draft as the next major version. */
export async function decide(u: SessionUser, approvalId: number, decision: 'approve' | 'reject', comment: string) {
  const { a, steps } = await openApproval(approvalId);
  const step = steps.find((s) => s.status === '承認待ち');
  if (!step || step.approver_id !== u.id) throw new HttpError(403, 'この段階の承認者ではありません');
  if (decision === 'reject' && !comment.trim()) throw new HttpError(400, '差戻しの理由を入力してください');
  const doc = await db.selectFrom('documents').selectAll().where('id', '=', a.document_id).executeTakeFirstOrThrow();
  const version = await db.selectFrom('versions').selectAll().where('id', '=', a.version_id).executeTakeFirstOrThrow();
  const next = steps.find((s) => s.seq === step.seq + 1);
  let published: string | null = null;

  await db.transaction().execute(async (tx) => {
    await tx.updateTable('approval_steps').set({ status: decision === 'approve' ? '承認' : '却下', comment: comment.trim(), decided_at: new Date() }).where('id', '=', step.id).execute();
    await audit({ actorId: u.id, action: decision === 'approve' ? '承認' : '差戻し', objectType: 'document', objectId: doc.id, objectLabel: doc.title, detail: { step: step.name, version: label(version), comment: comment.trim() } }, tx);
    if (decision === 'reject') {
      await tx.updateTable('approval_steps').set({ status: 'スキップ' }).where('approval_id', '=', a.id).where('status', '=', '待機').execute();
      await tx.updateTable('approvals').set({ status: '却下', decided_at: new Date() }).where('id', '=', a.id).execute();
      await tx.updateTable('documents').set({ status: '差戻し', updated_at: new Date() }).where('id', '=', doc.id).execute();
      if (doc.contract_id) await tx.updateTable('contracts').set({ status: '下書き', updated_at: new Date() }).where('id', '=', doc.contract_id).where('status', '=', '承認待ち').execute();
      await notify(a.requested_by, { title: `差戻し：${doc.title}`, body: `${u.name} さん（${step.name}）が差し戻しました。\n理由：${comment.trim()}`, link: `/documents/${doc.id}?tab=approval` }, tx);
    } else if (next) {
      await tx.updateTable('approval_steps').set({ status: '承認待ち' }).where('id', '=', next.id).execute();
      await notify(next.approver_id, { title: `承認依頼：${doc.title}`, body: `「${doc.title}」版 ${label(version)} の承認依頼です（${next.name}）。前の段階：${step.name} 承認済み。`, link: `/documents/${doc.id}?tab=approval` }, tx);
    } else {
      // the final approval: the approved draft becomes a major version, the file itself unchanged
      const major = publishedAs(version);
      published = label(major);
      await tx.updateTable('approvals').set({ status: '承認', decided_at: new Date() }).where('id', '=', a.id).execute();
      await tx.updateTable('documents').set({ status: '承認済', updated_at: new Date() }).where('id', '=', doc.id).execute();
      if (doc.contract_id) await tx.updateTable('contracts').set({ status: '有効', updated_at: new Date() }).where('id', '=', doc.contract_id).where('status', '=', '承認待ち').execute();
      const v = await tx
        .insertInto('versions')
        .values({ document_id: doc.id, ...major, file_name: version.file_name, sha256: version.sha256, text_content: version.text_content, comment: `承認により発行（版 ${label(version)} を承認）`, metadata: JSON.stringify(await metadataOf(doc.id, tx)), created_by: u.id })
        .returning('id')
        .executeTakeFirstOrThrow();
      await tx.updateTable('documents').set({ current_version_id: v.id, published_version_id: v.id }).where('id', '=', doc.id).execute();
      await audit({ actorId: u.id, action: '版の発行', objectType: 'document', objectId: doc.id, objectLabel: doc.title, detail: { from: label(version), version: published, sha256: version.sha256 } }, tx);
      await notify(a.requested_by, { title: `承認完了：${doc.title}`, body: `「${doc.title}」がすべての承認を得て、版 ${published} として発行されました。`, link: `/documents/${doc.id}?tab=versions` }, tx);
    }
  });
  await reindex([doc.id]);
  return { published, next: next && decision === 'approve' ? next.name : null };
}

export async function cancelApproval(u: SessionUser, approvalId: number) {
  const { a } = await openApproval(approvalId);
  if (a.requested_by !== u.id && u.role !== 'admin') throw new HttpError(403, '申請した本人だけが取り消せます');
  const doc = await db.selectFrom('documents').select(['id', 'title', 'contract_id']).where('id', '=', a.document_id).executeTakeFirstOrThrow();
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('approval_steps').set({ status: 'スキップ' }).where('approval_id', '=', a.id).where('status', 'in', ['待機', '承認待ち']).execute();
    await tx.updateTable('approvals').set({ status: '取消', decided_at: new Date() }).where('id', '=', a.id).execute();
    await tx.updateTable('documents').set({ status: '下書き', updated_at: new Date() }).where('id', '=', doc.id).execute();
    if (doc.contract_id) await tx.updateTable('contracts').set({ status: '下書き' }).where('id', '=', doc.contract_id).where('status', '=', '承認待ち').execute();
    await audit({ actorId: u.id, action: '申請取消', objectType: 'document', objectId: doc.id, objectLabel: doc.title }, tx);
  });
  await reindex([doc.id]);
}

/** Steps and people of one request, for the document page. */
export async function approvalsOf(documentId: number) {
  const list = await db
    .selectFrom('approvals as a')
    .innerJoin('users as r', 'r.id', 'a.requested_by')
    .innerJoin('versions as v', 'v.id', 'a.version_id')
    .select(['a.id', 'a.status', 'a.requested_at', 'a.decided_at', 'a.note', 'r.name as requester', 'a.requested_by', 'v.major', 'v.minor'])
    .where('a.document_id', '=', documentId)
    .orderBy('a.id', 'desc')
    .execute();
  const steps = list.length
    ? await db
        .selectFrom('approval_steps as s')
        .innerJoin('users as u', 'u.id', 's.approver_id')
        .innerJoin('departments as d', 'd.id', 'u.department_id')
        .select(['s.id', 's.approval_id', 's.seq', 's.name', 's.reason', 's.status', 's.comment', 's.decided_at', 's.approver_id', 'u.name as approver', 'u.title as approverTitle', 'd.name as approverDept'])
        .where('s.approval_id', 'in', list.map((a) => a.id))
        .orderBy('s.seq')
        .execute()
    : [];
  return list.map((a) => ({ ...a, version: label(a), steps: steps.filter((s) => s.approval_id === a.id) }));
}
