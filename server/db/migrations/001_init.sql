-- Fumibako schema. Every change to a document or a contract is also written to audit_events.

create table departments (
  id serial primary key,
  code text not null unique,
  name text not null
);

create table users (
  id serial primary key,
  email text not null unique,
  name text not null,
  kana text not null default '',
  department_id int not null references departments(id),
  title text not null default '',
  -- admin: system settings; legal: contracts and approval; manager: own department; member; auditor: read-only + audit
  role text not null check (role in ('admin', 'legal', 'manager', 'member', 'auditor')),
  manager_id int references users(id),
  password_hash text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table sessions (
  token text primary key,
  user_id int not null references users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index on sessions (user_id);

create table retention_labels (
  id serial primary key,
  code text not null unique,
  name text not null,
  -- the retention period starts at the document's creation or at the end of its contract
  basis text not null check (basis in ('created', 'contract_end')),
  years int not null check (years > 0),
  action text not null check (action in ('review', 'delete'))
);

create table document_types (
  id serial primary key,
  code text not null unique,
  name text not null,
  retention_label_id int not null references retention_labels(id),
  requires_approval boolean not null default true,
  is_contract boolean not null default false,
  sort int not null default 0
);

create table libraries (
  id serial primary key,
  code text not null unique,
  name text not null,
  description text not null default '',
  department_id int references departments(id)
);

-- principals: 'all', 'user:<id>', 'dept:<id>', 'role:<role>'
create table library_permissions (
  library_id int not null references libraries(id) on delete cascade,
  principal text not null,
  level text not null check (level in ('read', 'edit', 'manage')),
  primary key (library_id, principal)
);

create table partners (
  id serial primary key,
  name text not null unique,
  kana text not null default '',
  industry text not null default '',
  address text not null default '',
  created_at timestamptz not null default now()
);

create table contracts (
  id serial primary key,
  number text not null unique,
  title text not null,
  partner_id int not null references partners(id),
  department_id int not null references departments(id),
  owner_id int not null references users(id),
  type_id int not null references document_types(id),
  start_date date not null,
  end_date date,
  amount bigint,
  auto_renew boolean not null default false,
  renewal_months int,
  notice_days int,
  status text not null check (status in ('下書き', '承認待ち', '有効', '満了', '解約')),
  signed_on date,
  notes text not null default '',
  created_by int not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);
create index on contracts (end_date);
create index on contracts (partner_id);

create table documents (
  id serial primary key,
  library_id int not null references libraries(id),
  type_id int not null references document_types(id),
  contract_id int references contracts(id),
  partner_id int references partners(id),
  department_id int not null references departments(id),
  title text not null,
  description text not null default '',
  confidentiality text not null default '社内' check (confidentiality in ('公開', '社内', '機密')),
  tags text[] not null default '{}',
  -- 'inherit': the library's permissions; 'unique': only document_permissions
  permission_mode text not null default 'inherit' check (permission_mode in ('inherit', 'unique')),
  status text not null default '下書き' check (status in ('下書き', '承認待ち', '承認済', '差戻し')),
  current_version_id int,
  published_version_id int,
  checked_out_by int references users(id),
  checked_out_at timestamptz,
  legal_hold boolean not null default false,
  deleted_at timestamptz,
  deleted_by int references users(id),
  created_by int not null references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on documents (library_id) where deleted_at is null;
create index on documents (contract_id);

create table document_permissions (
  document_id int not null references documents(id) on delete cascade,
  principal text not null,
  level text not null check (level in ('read', 'edit', 'manage')),
  primary key (document_id, principal)
);

create table blobs (
  sha256 text primary key,
  size bigint not null,
  mime text not null,
  created_at timestamptz not null default now()
);

create table versions (
  id serial primary key,
  document_id int not null references documents(id) on delete cascade,
  major int not null,
  minor int not null,
  file_name text not null,
  sha256 text not null references blobs(sha256),
  text_content text not null default '',
  comment text not null default '',
  -- the document's metadata as it was when this version was saved
  metadata jsonb not null,
  created_by int not null references users(id),
  created_at timestamptz not null default now(),
  unique (document_id, major, minor)
);
alter table documents add foreign key (current_version_id) references versions(id);
alter table documents add foreign key (published_version_id) references versions(id);

create table approvals (
  id serial primary key,
  document_id int not null references documents(id) on delete cascade,
  version_id int not null references versions(id),
  status text not null check (status in ('進行中', '承認', '却下', '取消')),
  requested_by int not null references users(id),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  note text not null default ''
);
create unique index one_open_approval on approvals (document_id) where status = '進行中';

create table approval_steps (
  id serial primary key,
  approval_id int not null references approvals(id) on delete cascade,
  seq int not null,
  name text not null,
  approver_id int not null references users(id),
  reason text not null default '',
  status text not null check (status in ('待機', '承認待ち', '承認', '却下', 'スキップ')),
  comment text not null default '',
  decided_at timestamptz,
  unique (approval_id, seq)
);

create table alerts_sent (
  contract_id int not null references contracts(id) on delete cascade,
  kind text not null check (kind in ('end', 'notice')),
  threshold int not null,
  -- the date being warned about; a renewal moves it, so the alerts start again
  target_date date not null,
  sent_at timestamptz not null default now(),
  primary key (contract_id, kind, threshold, target_date)
);

create table notifications (
  id serial primary key,
  user_id int not null references users(id),
  title text not null,
  body text not null default '',
  link text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index on notifications (user_id, read_at);

-- append-only; hash = sha256(prev_hash || canonical row), so any edit or deletion breaks the chain
create table audit_events (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor_id int references users(id),
  action text not null,
  object_type text not null,
  object_id int,
  object_label text not null default '',
  detail jsonb not null default '{}',
  prev_hash text not null,
  hash text not null unique
);
create index on audit_events (at);
create index on audit_events (object_type, object_id);
create index on audit_events (actor_id);

create table flow_runs (
  id serial primary key,
  flow text not null,
  trigger text not null check (trigger in ('スケジュール', '手動', 'イベント')),
  status text not null check (status in ('実行中', '成功', '一部失敗', '失敗')),
  summary text not null default '',
  started_by int references users(id),
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table flow_steps (
  id serial primary key,
  run_id int not null references flow_runs(id) on delete cascade,
  seq int not null,
  name text not null,
  status text not null check (status in ('成功', '失敗', 'スキップ')),
  detail text not null default '',
  ms int not null default 0
);

create table settings (
  key text primary key,
  value jsonb not null
);

-- the audit trail cannot be changed or removed, even by the application
create function audit_events_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'audit_events is append-only';
end $$;
create trigger audit_events_no_update before update or delete on audit_events
  for each row execute function audit_events_append_only();
create trigger audit_events_no_truncate before truncate on audit_events
  for each statement execute function audit_events_append_only();
