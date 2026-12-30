/**
 * Who approves a document, decided when it is submitted and stored with the request:
 *   1. the requester's manager, always;
 *   2. legal, for contracts and for confidential documents;
 *   3. the executive approver, when the contract amount is at or above the threshold.
 * Someone never approves their own request: that step goes to the next person up instead.
 */
export interface RouteInput {
  requesterId: number;
  requesterManagerId: number | null;
  /** The manager's own manager, used when the requester's manager is the requester. */
  managerOfManagerId: number | null;
  isContract: boolean;
  confidential: boolean;
  amount: number | null;
  legalApproverId: number;
  executiveApproverId: number;
  amountThreshold: number;
}

export interface RouteStep {
  name: string;
  approverId: number;
  reason: string;
}

const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;

export function routeApproval(i: RouteInput): RouteStep[] {
  const steps: RouteStep[] = [];
  const manager = i.requesterManagerId ?? i.managerOfManagerId;
  if (manager === null) throw new Error('承認者（上長）が登録されていません');
  steps.push({ name: '上長承認', approverId: manager, reason: '申請者の上長' });
  const legal: string[] = [];
  if (i.isContract) legal.push('契約書');
  if (i.confidential) legal.push('機密文書');
  if (legal.length) steps.push({ name: '法務確認', approverId: i.legalApproverId, reason: `${legal.join('・')}のため` });
  if (i.amount !== null && i.amount >= i.amountThreshold)
    steps.push({ name: '役員決裁', approverId: i.executiveApproverId, reason: `契約金額 ${yen(i.amount)} が基準 ${yen(i.amountThreshold)} 以上` });
  // nobody approves their own request, and the same person is not asked twice in a row
  const out: RouteStep[] = [];
  for (const s of steps) {
    const approverId = s.approverId === i.requesterId ? (i.managerOfManagerId ?? s.approverId) : s.approverId;
    if (approverId === i.requesterId) throw new Error(`${s.name}の承認者が申請者本人になります`);
    if (out.length && out[out.length - 1].approverId === approverId) {
      out[out.length - 1].name += `・${s.name}`;
      out[out.length - 1].reason += `／${s.reason}`;
    } else out.push({ ...s, approverId });
  }
  return out;
}
