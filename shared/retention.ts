import { addYears, type Day } from './dates.js';

export interface RetentionLabel {
  name: string;
  basis: 'created' | 'contract_end';
  years: number;
  action: 'review' | 'delete';
}

/**
 * The day a document may be disposed of. Retention that runs from the end of a contract
 * does not start while the contract is still running (null = not yet known).
 */
export function retainUntil(label: RetentionLabel, createdOn: Day, contract: { endDate: Day | null; status: string } | null): Day | null {
  if (label.basis === 'created') return addYears(createdOn, label.years);
  if (!contract || !contract.endDate) return null;
  if (contract.status === '有効' || contract.status === '下書き' || contract.status === '承認待ち') return null;
  return addYears(contract.endDate, label.years);
}

export type Disposition = { state: 'retained'; until: Day | null } | { state: 'held' } | { state: 'due'; until: Day; action: 'review' | 'delete' };

/** A legal hold always wins: nothing under hold is ever offered for disposal. */
export function disposition(label: RetentionLabel, createdOn: Day, contract: { endDate: Day | null; status: string } | null, legalHold: boolean, today: Day): Disposition {
  if (legalHold) return { state: 'held' };
  const until = retainUntil(label, createdOn, contract);
  if (until && until <= today) return { state: 'due', until, action: label.action };
  return { state: 'retained', until };
}

export function describeLabel(l: RetentionLabel): string {
  return `${l.basis === 'created' ? '作成から' : '契約終了から'}${l.years}年${l.action === 'delete' ? '・期間後に削除' : '・期間後に見直し'}`;
}
