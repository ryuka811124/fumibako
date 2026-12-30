// Shapes of the API responses the pages use.
export type Role = 'admin' | 'legal' | 'manager' | 'member' | 'auditor';
export type Level = 'read' | 'edit' | 'manage';
export type DocStatus = '下書き' | '承認待ち' | '承認済' | '差戻し';
export type ContractStatus = '下書き' | '承認待ち' | '有効' | '満了' | '解約';
export type UrgencyLevel = 'expired' | 'critical' | 'warning' | 'ok' | 'none';

export interface Me {
  id: number;
  email: string;
  name: string;
  title: string;
  role: Role;
  department_id: number;
  department: string;
  unread: number;
  pendingApprovals: number;
  today: string;
}

export interface Urgency {
  level: UrgencyLevel;
  date: string | null;
  daysLeft: number | null;
  label: string;
}

export interface Lookup {
  departments: { id: number; code: string; name: string }[];
  types: { id: number; code: string; name: string; is_contract: boolean; requires_approval: boolean; retention: string }[];
  partners: { id: number; name: string; kana: string }[];
  users: { id: number; name: string; title: string; role: Role; department_id: number; department: string }[];
  labels: { id: number; name: string; basis: string; years: number; action: string }[];
  libraries: { id: number; name: string; department_id: number | null; level: Level }[];
}

export interface DocRow {
  id: number;
  title: string;
  status: DocStatus;
  confidentiality: string;
  updated_at: string;
  created_at: string;
  checked_out_at: string | null;
  checkedOutBy: string | null;
  legal_hold: boolean;
  permission_mode: 'inherit' | 'unique';
  type: string;
  department: string;
  library: string;
  partner: string | null;
  version: string;
  file_name: string | null;
  modifiedBy: string | null;
}

export interface VersionInfo {
  id: number;
  major: number;
  minor: number;
  label: string;
  file_name: string;
  sha256: string;
  comment: string;
  metadata: Record<string, unknown>;
  created_at: string;
  modifiedBy: string;
  size: number;
  mime: string;
  draft: boolean;
  current: boolean;
  published: boolean;
}

export interface ApprovalStep {
  id: number;
  seq: number;
  name: string;
  reason: string;
  status: '待機' | '承認待ち' | '承認' | '却下' | 'スキップ';
  comment: string;
  decided_at: string | null;
  approver_id: number;
  approver: string;
  approverTitle: string;
  approverDept: string;
}

export interface Approval {
  id: number;
  status: '進行中' | '承認' | '却下' | '取消';
  requested_at: string;
  decided_at: string | null;
  note: string;
  requester: string;
  requested_by: number;
  version: string;
  steps: ApprovalStep[];
}

export interface AuditEvent {
  id: string;
  at: string;
  action: string;
  detail: Record<string, unknown>;
  actor: string | null;
}

export interface DocDetail {
  id: number;
  title: string;
  description: string;
  status: DocStatus;
  confidentiality: '公開' | '社内' | '機密';
  tags: string[];
  type: string;
  typeCode: string;
  type_id: number;
  requires_approval: boolean;
  is_contract: boolean;
  department: string;
  library: string;
  libraryId: number;
  createdBy: string;
  created_at: string;
  updated_at: string;
  partner: string | null;
  partnerId: number | null;
  checked_out_by: number | null;
  checkedOutBy: string | null;
  checked_out_at: string | null;
  legal_hold: boolean;
  deleted_at: string | null;
  current_version_id: number;
  published_version_id: number | null;
  level: Level;
  contract: { id: number; number: string; title: string; status: ContractStatus; start_date: string; end_date: string | null; amount: number | null; auto_renew: boolean; notice_days: number | null } | null;
  versions: VersionInfo[];
  permissions: { mode: 'inherit' | 'unique'; grants: { principal: string; level: Level; name: string; levelLabel: string }[]; own: number; me: Level | null; approvers?: string[] };
  approvals: Approval[];
  retention: { label: string; describe: string; state: 'retained' | 'held' | 'due'; until?: string | null; action?: string };
  events: AuditEvent[];
}

export interface ContractRow {
  id: number;
  number: string;
  title: string;
  status: ContractStatus;
  start_date: string;
  end_date: string | null;
  amount: number | null;
  auto_renew: boolean;
  renewal_months: number | null;
  notice_days: number | null;
  partner: string;
  partnerId: number;
  department: string;
  owner: string;
  type: string;
  urgency: Urgency;
  noticeBy: string | null;
}
