// A small workflow runner: each run and its steps are stored, so every automatic action
// can be traced on the 自動フロー page.
import { db } from '../db/db.js';

export type FlowName = '契約期限アラート' | '承認ルートの決定' | '保存期間の見直し' | '検索インデックスの再構築';
export type Trigger = 'スケジュール' | 'イベント' | '手動';

interface Step {
  name: string;
  status: '成功' | '失敗' | 'スキップ';
  detail: string;
  ms: number;
}

export class FlowContext {
  steps: Step[] = [];
  warnings = 0;

  /** Runs one step. The function returns its detail line; throw to fail the run. */
  async step<T = void>(name: string, fn: () => Promise<{ detail: string; value?: T; skipped?: boolean; warn?: boolean }>): Promise<T | undefined> {
    const started = performance.now();
    try {
      const r = await fn();
      if (r.warn) this.warnings++;
      this.steps.push({ name, status: r.skipped ? 'スキップ' : r.warn ? '失敗' : '成功', detail: r.detail, ms: Math.round(performance.now() - started) });
      return r.value;
    } catch (e) {
      this.steps.push({ name, status: '失敗', detail: (e as Error).message, ms: Math.round(performance.now() - started) });
      throw e;
    }
  }
}

export interface FlowResult<T> {
  runId: number;
  status: '成功' | '一部失敗' | '失敗';
  summary: string;
  value?: T;
}

export async function runFlow<T>(flow: FlowName, trigger: Trigger, startedBy: number | null, body: (ctx: FlowContext) => Promise<{ summary: string; value?: T }>): Promise<FlowResult<T>> {
  const run = await db.insertInto('flow_runs').values({ flow, trigger, status: '実行中', started_by: startedBy }).returning('id').executeTakeFirstOrThrow();
  const ctx = new FlowContext();
  const finish = async (status: '成功' | '一部失敗' | '失敗', summary: string) => {
    await db.transaction().execute(async (tx) => {
      if (ctx.steps.length) await tx.insertInto('flow_steps').values(ctx.steps.map((s, i) => ({ run_id: run.id, seq: i + 1, ...s }))).execute();
      await tx.updateTable('flow_runs').set({ status, summary, finished_at: new Date() }).where('id', '=', run.id).execute();
    });
  };
  try {
    const { summary, value } = await body(ctx);
    const status = ctx.warnings ? '一部失敗' : '成功';
    await finish(status, summary);
    return { runId: run.id, status, summary, value };
  } catch (e) {
    const summary = `エラー: ${(e as Error).message}`;
    await finish('失敗', summary);
    return { runId: run.id, status: '失敗', summary };
  }
}
