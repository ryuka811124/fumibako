import { addDays, addMonths, diffDays, type Day } from './dates.js';

export interface ContractTerms {
  startDate: Day;
  endDate: Day | null;
  autoRenew: boolean;
  renewalMonths: number | null;
  noticeDays: number | null;
  status: '下書き' | '承認待ち' | '有効' | '満了' | '解約';
}

export type AlertKind = 'end' | 'notice';

export interface Alert {
  kind: AlertKind;
  threshold: number;
  /** The day being warned about: the end date, or the last day to give notice. */
  targetDate: Day;
  daysLeft: number;
}

/** Last day to say the contract should not renew. Only auto-renewing contracts have one. */
export function noticeDeadline(c: ContractTerms): Day | null {
  if (!c.autoRenew || !c.endDate || !c.noticeDays) return null;
  return addDays(c.endDate, -c.noticeDays);
}

/**
 * The alert to send today, if any. Each kind sends only the nearest threshold that has been crossed,
 * and only once per threshold and target date (`sent` holds "kind:threshold:target" keys already sent).
 * Auto-renewing contracts are warned about the notice deadline; the others about their end date.
 */
export function dueAlerts(c: ContractTerms, today: Day, thresholds: { end: number[]; notice: number[] }, sent: Set<string>): Alert[] {
  if (c.status !== '有効' || !c.endDate) return [];
  const out: Alert[] = [];
  const check = (kind: AlertKind, target: Day | null, list: number[]) => {
    if (!target) return;
    const left = diffDays(today, target);
    if (left < 0) return;
    const crossed = [...list].sort((a, b) => a - b).find((t) => left <= t);
    if (crossed === undefined) return;
    if (sent.has(alertKey(kind, crossed, target))) return;
    out.push({ kind, threshold: crossed, targetDate: target, daysLeft: left });
  };
  const notice = noticeDeadline(c);
  if (notice) check('notice', notice, thresholds.notice);
  else check('end', c.endDate, thresholds.end);
  return out;
}

export const alertKey = (kind: AlertKind, threshold: number, target: Day) => `${kind}:${threshold}:${target}`;

/**
 * What happens to an active contract once its end date has passed: an auto-renewing one runs for another
 * term (as many terms as needed to cover today); any other one expires.
 */
export function rollover(c: ContractTerms, today: Day): { status: '有効' | '満了'; endDate: Day | null; renewals: number } | null {
  if (c.status !== '有効' || !c.endDate || c.endDate >= today) return null;
  if (!c.autoRenew || !c.renewalMonths) return { status: '満了', endDate: c.endDate, renewals: 0 };
  let end = c.endDate;
  let n = 0;
  while (end < today) {
    end = addMonths(end, c.renewalMonths);
    n++;
  }
  return { status: '有効', endDate: end, renewals: n };
}

export type Urgency = 'expired' | 'critical' | 'warning' | 'ok' | 'none';

/** For colouring lists: how close the next date that needs action is. */
export function urgency(c: ContractTerms, today: Day): { level: Urgency; date: Day | null; daysLeft: number | null; label: string } {
  if (c.status === '満了' || c.status === '解約') return { level: 'none', date: c.endDate, daysLeft: null, label: c.status };
  if (!c.endDate) return { level: 'none', date: null, daysLeft: null, label: '期間の定めなし' };
  const notice = noticeDeadline(c);
  const date = notice && notice >= today ? notice : c.endDate;
  const left = diffDays(today, date);
  const what = notice && notice >= today ? '更新拒絶の期限' : '満了';
  if (left < 0) return { level: 'expired', date, daysLeft: left, label: `${what}を${-left}日経過` };
  const level: Urgency = left <= 30 ? 'critical' : left <= 90 ? 'warning' : 'ok';
  return { level, date, daysLeft: left, label: left === 0 ? `本日が${what}` : `${what}まで${left}日` };
}
