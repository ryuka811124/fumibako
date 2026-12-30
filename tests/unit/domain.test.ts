import { describe, expect, it } from 'vitest';
import { addDays, addMonths, diffDays, isDay } from '../../shared/dates';
import { compareDesc, label, nextVersion, parseLabel, publishedAs } from '../../shared/versions';
import { atLeast, documentGrants, effectiveLevel, principalsOf, readers } from '../../shared/acl';
import { dueAlerts, noticeDeadline, rollover, urgency, type ContractTerms } from '../../shared/contracts';
import { disposition, retainUntil } from '../../shared/retention';
import { routeApproval } from '../../shared/approval';

describe('dates', () => {
  it('adds months without running past the end of a month', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11-30', 14)).toBe('2028-01-30');
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(diffDays('2026-12-30', '2027-03-30')).toBe(90);
  });
  it('accepts only real days', () => {
    expect(isDay('2027-02-29')).toBe(false);
    expect(isDay('2028-02-29')).toBe(true);
    expect(isDay('2027-1-5')).toBe(false);
  });
});

describe('versions', () => {
  it('numbers drafts as minor versions and publishes them as the next major', () => {
    expect(label(nextVersion(null, 'minor'))).toBe('0.1');
    expect(label(nextVersion(null, 'major'))).toBe('1.0');
    expect(label(nextVersion({ major: 0, minor: 3 }, 'minor'))).toBe('0.4');
    expect(label(nextVersion({ major: 2, minor: 1 }, 'major'))).toBe('3.0');
    expect(label(publishedAs({ major: 0, minor: 3 }))).toBe('1.0');
    expect(label(publishedAs({ major: 1, minor: 2 }))).toBe('2.0');
    expect(label(publishedAs({ major: 2, minor: 0 }))).toBe('2.0');
  });
  it('sorts newest first and parses labels', () => {
    const vs = ['1.0', '0.2', '1.1', '2.0', '0.10'].map((s) => parseLabel(s)!);
    expect(vs.sort(compareDesc).map(label)).toEqual(['2.0', '1.1', '1.0', '0.10', '0.2']);
    expect(parseLabel('v1')).toBeNull();
  });
});

describe('access control', () => {
  const member = { id: 7, departmentId: 2, role: 'member' as const };
  it('takes the strongest matching grant', () => {
    const grants = [
      { principal: 'all', level: 'read' as const },
      { principal: 'dept:2', level: 'edit' as const },
      { principal: 'dept:3', level: 'manage' as const }
    ];
    expect(effectiveLevel(member, grants)).toBe('edit');
    expect(effectiveLevel({ ...member, departmentId: 9 }, grants)).toBe('read');
    expect(effectiveLevel({ ...member, departmentId: 9 }, grants.slice(1))).toBeNull();
  });
  it('gives admins full control and auditors read access everywhere', () => {
    expect(effectiveLevel({ ...member, role: 'admin' }, [])).toBe('manage');
    expect(effectiveLevel({ ...member, role: 'auditor' }, [])).toBe('read');
    expect(effectiveLevel({ ...member, role: 'auditor' }, [{ principal: 'role:auditor', level: 'edit' }])).toBe('edit');
  });
  it('uses only the document grants when its permissions are unique', () => {
    const lib = [{ principal: 'all', level: 'read' as const }];
    const own = [{ principal: 'user:7', level: 'edit' as const }];
    expect(effectiveLevel({ ...member, id: 8 }, documentGrants('unique', lib, own))).toBeNull();
    expect(effectiveLevel(member, documentGrants('unique', lib, own))).toBe('edit');
    expect(effectiveLevel({ ...member, id: 8 }, documentGrants('inherit', lib, own))).toBe('read');
  });
  it('lists the readers stored in the search index', () => {
    expect(readers([{ principal: 'dept:2', level: 'edit' }])).toEqual(['dept:2', 'role:admin', 'role:auditor']);
    expect(principalsOf(member)).toEqual(['all', 'user:7', 'dept:2', 'role:member']);
    expect(atLeast('read', 'edit')).toBe(false);
    expect(atLeast('manage', 'edit')).toBe(true);
    expect(atLeast(null, 'read')).toBe(false);
  });
});

describe('contract alerts', () => {
  const fixed: ContractTerms = { startDate: '2026-04-01', endDate: '2027-03-31', autoRenew: false, renewalMonths: null, noticeDays: null, status: '有効' };
  const renewing: ContractTerms = { ...fixed, autoRenew: true, renewalMonths: 12, noticeDays: 90 };
  const T = { end: [90, 60, 30, 7], notice: [30, 14, 7] };

  it('sends the nearest crossed threshold, once', () => {
    expect(dueAlerts(fixed, '2026-12-30', T, new Set())).toEqual([{ kind: 'end', threshold: 90, targetDate: '2027-03-31', daysLeft: 91 }].slice(0, 0));
    expect(dueAlerts(fixed, '2027-01-01', T, new Set())).toEqual([{ kind: 'end', threshold: 90, targetDate: '2027-03-31', daysLeft: 89 }]);
    expect(dueAlerts(fixed, '2027-03-05', T, new Set())[0].threshold).toBe(30);
    expect(dueAlerts(fixed, '2027-03-05', T, new Set(['end:30:2027-03-31']))).toEqual([]);
    expect(dueAlerts(fixed, '2027-04-01', T, new Set())).toEqual([]);
    expect(dueAlerts({ ...fixed, status: '解約' }, '2027-03-30', T, new Set())).toEqual([]);
  });
  it('warns auto-renewing contracts about the notice deadline instead of the end', () => {
    expect(noticeDeadline(renewing)).toBe('2026-12-31');
    expect(noticeDeadline(fixed)).toBeNull();
    expect(dueAlerts(renewing, '2026-12-20', T, new Set())).toEqual([{ kind: 'notice', threshold: 14, targetDate: '2026-12-31', daysLeft: 11 }]);
  });
  it('renews or expires once the end date has passed', () => {
    expect(rollover(fixed, '2027-04-01')).toEqual({ status: '満了', endDate: '2027-03-31', renewals: 0 });
    expect(rollover(renewing, '2027-04-01')).toEqual({ status: '有効', endDate: '2028-03-31', renewals: 1 });
    expect(rollover(renewing, '2029-05-01')).toEqual({ status: '有効', endDate: '2030-03-31', renewals: 3 });
    expect(rollover(fixed, '2027-03-31')).toBeNull();
  });
  it('labels urgency by the next date that needs action', () => {
    expect(urgency(renewing, '2026-12-20')).toMatchObject({ level: 'critical', date: '2026-12-31', label: '更新拒絶の期限まで11日' });
    expect(urgency(renewing, '2027-01-10')).toMatchObject({ level: 'warning', date: '2027-03-31', label: '満了まで80日' });
    expect(urgency(fixed, '2026-06-01').level).toBe('ok');
    expect(urgency({ ...fixed, endDate: null }, '2026-06-01').label).toBe('期間の定めなし');
  });
});

describe('retention', () => {
  const contractLabel = { name: '契約書', basis: 'contract_end' as const, years: 10, action: 'review' as const };
  const general = { name: '一般', basis: 'created' as const, years: 5, action: 'delete' as const };
  it('starts counting at the contract end only once the contract is over', () => {
    expect(retainUntil(contractLabel, '2015-04-01', { endDate: '2016-03-31', status: '満了' })).toBe('2026-03-31');
    expect(retainUntil(contractLabel, '2015-04-01', { endDate: '2027-03-31', status: '有効' })).toBeNull();
    expect(retainUntil(general, '2021-12-01', null)).toBe('2026-12-01');
  });
  it('never offers a document under legal hold', () => {
    expect(disposition(general, '2020-01-10', null, false, '2026-12-30')).toEqual({ state: 'due', until: '2025-01-10', action: 'delete' });
    expect(disposition(general, '2020-01-10', null, true, '2026-12-30')).toEqual({ state: 'held' });
    expect(disposition(general, '2024-01-10', null, false, '2026-12-30')).toEqual({ state: 'retained', until: '2029-01-10' });
  });
});

describe('approval routing', () => {
  const base = { requesterId: 10, requesterManagerId: 4, managerOfManagerId: 2, isContract: false, confidential: false, amount: null, legalApproverId: 6, executiveApproverId: 2, amountThreshold: 10_000_000 };
  it('always starts with the manager', () => {
    expect(routeApproval(base)).toEqual([{ name: '上長承認', approverId: 4, reason: '申請者の上長' }]);
  });
  it('adds legal for contracts and the executive above the threshold', () => {
    const steps = routeApproval({ ...base, isContract: true, amount: 12_000_000 });
    expect(steps.map((s) => s.name)).toEqual(['上長承認', '法務確認', '役員決裁']);
    expect(steps[2].reason).toBe('契約金額 ¥12,000,000 が基準 ¥10,000,000 以上');
    expect(routeApproval({ ...base, isContract: true, amount: 9_999_999 }).map((s) => s.name)).toEqual(['上長承認', '法務確認']);
    expect(routeApproval({ ...base, confidential: true })[1].reason).toBe('機密文書のため');
  });
  it('never routes to the requester and merges a repeated approver', () => {
    const steps = routeApproval({ ...base, requesterManagerId: 2, amount: 20_000_000 });
    expect(steps).toEqual([{ name: '上長承認・役員決裁', approverId: 2, reason: '申請者の上長／契約金額 ¥20,000,000 が基準 ¥10,000,000 以上' }]);
    expect(() => routeApproval({ ...base, requesterManagerId: null, managerOfManagerId: null })).toThrow('上長');
  });
});
