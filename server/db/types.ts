import type { ColumnType, Generated, Insertable, Selectable } from 'kysely';

type Created = ColumnType<Date, Date | string | undefined, never>;
type Stamp = ColumnType<Date, Date | string | undefined, Date | string>;
type Day = ColumnType<string, string, string>; // dates travel as YYYY-MM-DD (see db.ts)
type Json<T> = ColumnType<T, string, string>;

export type Role = 'admin' | 'legal' | 'manager' | 'member' | 'auditor';
export type Level = 'read' | 'edit' | 'manage';
export type Confidentiality = '公開' | '社内' | '機密';
export type DocStatus = '下書き' | '承認待ち' | '承認済' | '差戻し';
export type ContractStatus = '下書き' | '承認待ち' | '有効' | '満了' | '解約';

export interface DocMetadata {
  title: string;
  type: string;
  department: string;
  partner: string | null;
  contract: string | null;
  confidentiality: Confidentiality;
  tags: string[];
  description: string;
  status: DocStatus;
  [key: string]: unknown;
}

export interface DB {
  departments: { id: Generated<number>; code: string; name: string };
  users: {
    id: Generated<number>;
    email: string;
    name: string;
    kana: Generated<string>;
    department_id: number;
    title: Generated<string>;
    role: Role;
    manager_id: number | null;
    password_hash: string;
    active: Generated<boolean>;
    created_at: Created;
  };
  sessions: { token: string; user_id: number; created_at: Created; expires_at: Date | string };
  retention_labels: {
    id: Generated<number>;
    code: string;
    name: string;
    basis: 'created' | 'contract_end';
    years: number;
    action: 'review' | 'delete';
  };
  document_types: {
    id: Generated<number>;
    code: string;
    name: string;
    retention_label_id: number;
    requires_approval: Generated<boolean>;
    is_contract: Generated<boolean>;
    sort: Generated<number>;
  };
  libraries: { id: Generated<number>; code: string; name: string; description: Generated<string>; department_id: number | null };
  library_permissions: { library_id: number; principal: string; level: Level };
  partners: { id: Generated<number>; name: string; kana: Generated<string>; industry: Generated<string>; address: Generated<string>; created_at: Created };
  contracts: {
    id: Generated<number>;
    number: string;
    title: string;
    partner_id: number;
    department_id: number;
    owner_id: number;
    type_id: number;
    start_date: Day;
    end_date: Day | null;
    amount: ColumnType<number | null, number | null, number | null>;
    auto_renew: Generated<boolean>;
    renewal_months: number | null;
    notice_days: number | null;
    status: ContractStatus;
    signed_on: Day | null;
    notes: Generated<string>;
    created_by: number;
    created_at: Created;
    updated_at: Stamp;
  };
  documents: {
    id: Generated<number>;
    library_id: number;
    type_id: number;
    contract_id: number | null;
    partner_id: number | null;
    department_id: number;
    title: string;
    description: Generated<string>;
    confidentiality: Generated<Confidentiality>;
    tags: ColumnType<string[], string[] | undefined, string[]>;
    permission_mode: Generated<'inherit' | 'unique'>;
    status: Generated<DocStatus>;
    current_version_id: number | null;
    published_version_id: number | null;
    checked_out_by: number | null;
    checked_out_at: Date | string | null;
    legal_hold: Generated<boolean>;
    deleted_at: Date | string | null;
    deleted_by: number | null;
    created_by: number;
    created_at: Created;
    updated_at: Stamp;
  };
  document_permissions: { document_id: number; principal: string; level: Level };
  blobs: { sha256: string; size: ColumnType<number, number, number>; mime: string; created_at: Created };
  versions: {
    id: Generated<number>;
    document_id: number;
    major: number;
    minor: number;
    file_name: string;
    sha256: string;
    text_content: Generated<string>;
    comment: Generated<string>;
    metadata: Json<DocMetadata>;
    created_by: number;
    created_at: Created;
  };
  approvals: {
    id: Generated<number>;
    document_id: number;
    version_id: number;
    status: '進行中' | '承認' | '却下' | '取消';
    requested_by: number;
    requested_at: Created;
    decided_at: Date | string | null;
    note: Generated<string>;
  };
  approval_steps: {
    id: Generated<number>;
    approval_id: number;
    seq: number;
    name: string;
    approver_id: number;
    reason: Generated<string>;
    status: '待機' | '承認待ち' | '承認' | '却下' | 'スキップ';
    comment: Generated<string>;
    decided_at: Date | string | null;
  };
  alerts_sent: { contract_id: number; kind: 'end' | 'notice'; threshold: number; target_date: Day; sent_at: Created };
  notifications: {
    id: Generated<number>;
    user_id: number;
    title: string;
    body: Generated<string>;
    link: Generated<string>;
    created_at: Created;
    read_at: Date | string | null;
  };
  audit_events: {
    id: Generated<string>;
    at: Created;
    actor_id: number | null;
    action: string;
    object_type: string;
    object_id: number | null;
    object_label: Generated<string>;
    detail: Json<Record<string, unknown>>;
    prev_hash: string;
    hash: string;
  };
  flow_runs: {
    id: Generated<number>;
    flow: string;
    trigger: 'スケジュール' | '手動' | 'イベント';
    status: '実行中' | '成功' | '一部失敗' | '失敗';
    summary: Generated<string>;
    started_by: number | null;
    started_at: Created;
    finished_at: Date | string | null;
  };
  flow_steps: { id: Generated<number>; run_id: number; seq: number; name: string; status: '成功' | '失敗' | 'スキップ'; detail: Generated<string>; ms: Generated<number> };
  settings: { key: string; value: Json<unknown> };
}

export type UserRow = Selectable<DB['users']>;
export type DocumentRow = Selectable<DB['documents']>;
export type ContractRow = Selectable<DB['contracts']>;
export type VersionRow = Selectable<DB['versions']>;
export type NewAudit = Insertable<DB['audit_events']>;
