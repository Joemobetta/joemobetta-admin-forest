-- ============================================================================
-- Joegetta MoBetta LLC — chat tree, Team Leader role, workspace tools
-- Prefix: team_*   Idempotent: safe to run more than once.
-- Never touches jm_* tables or the jm-admin-chat bucket.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. New role: team_leader (chat tree editing + workspace)
-- ----------------------------------------------------------------------------
alter table public.team_members drop constraint if exists team_members_role_check;
alter table public.team_members
  add constraint team_members_role_check
  check (role in ('owner', 'admin', 'team_leader', 'agent'));

create or replace function public.team_is_leader()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members m
    where m.id = auth.uid() and m.is_active
      and m.role in ('owner', 'admin', 'team_leader')
  );
$$;

-- Admin console: create an agent, team leader or admin login.
create or replace function public.team_create_member(
  p_email text,
  p_password text,
  p_display_name text,
  p_role text default 'agent'
)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := btrim(coalesce(p_display_name, ''));
  v_role text := coalesce(nullif(btrim(p_role), ''), 'agent');
  v_uid uuid := gen_random_uuid();
begin
  if not public.team_is_admin() then
    raise exception 'Only admins can create accounts' using errcode = '42501';
  end if;
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'Enter a valid email address';
  end if;
  if p_password is null or char_length(p_password) < 8 then
    raise exception 'Password must be at least 8 characters';
  end if;
  if char_length(p_password) > 72 then
    raise exception 'Password must be 72 characters or less';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 80 then
    raise exception 'Enter a display name (80 characters or less)';
  end if;
  if v_role not in ('agent', 'team_leader', 'admin') then
    raise exception 'Role must be agent, team leader or admin';
  end if;
  if v_email = 'joseph@joemobetta.com' then
    raise exception 'The owner account is protected and already exists';
  end if;
  if exists (select 1 from auth.users u where lower(u.email) = v_email) then
    raise exception 'An account with this email already exists';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, is_super_admin, is_sso_user, is_anonymous,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token,
    created_at, updated_at
  )
  values (
    '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
    v_email, extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
    jsonb_build_object('display_name', v_name, 'team_chat', true),
    false, false, false,
    '', '', '', '', '', '', '', '', now(), now()
  );

  insert into auth.identities (
    id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  )
  values (
    gen_random_uuid(), v_uid::text, v_uid,
    jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true, 'phone_verified', false, 'display_name', v_name),
    'email', now(), now(), now()
  );

  insert into public.team_members (id, email, display_name, role, is_active, created_by)
  values (v_uid, v_email, v_name, v_role, true, auth.uid());

  return v_uid;
end;
$$;

-- Admin console: change a member role (agent / team_leader / admin).
create or replace function public.team_set_member_role(p_member_id uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.team_members;
  v_role text := btrim(coalesce(p_role, ''));
begin
  if not public.team_is_admin() then
    raise exception 'Only admins can change roles' using errcode = '42501';
  end if;
  if v_role not in ('admin', 'team_leader', 'agent') then
    raise exception 'Role must be agent, team leader or admin';
  end if;
  select * into m from public.team_members where id = p_member_id;
  if m.id is null then
    raise exception 'Member not found';
  end if;
  if m.role = 'owner' or lower(m.email) = 'joseph@joemobetta.com' then
    raise exception 'The owner account is protected';
  end if;
  if m.id = auth.uid() then
    raise exception 'You cannot change your own role';
  end if;
  update public.team_members
    set role = v_role, updated_at = now()
    where id = p_member_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Chat tree: roots (chat feeds) and subroots (branches)
-- ----------------------------------------------------------------------------
create table if not exists public.team_threads (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 80),
  parent_id uuid references public.team_threads(id) on delete cascade,
  created_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists team_threads_parent_idx on public.team_threads (parent_id, created_at);

alter table public.team_messages
  add column if not exists thread_id uuid references public.team_threads(id) on delete cascade;

-- Put all existing messages into the first root feed.
do $$
declare
  v_root uuid;
begin
  select id into v_root from public.team_threads where parent_id is null order by created_at limit 1;
  if v_root is null then
    insert into public.team_threads (title) values ('Team chat') returning id into v_root;
  end if;
  update public.team_messages set thread_id = v_root where thread_id is null;
end;
$$;

alter table public.team_messages alter column thread_id set not null;
create index if not exists team_messages_thread_idx on public.team_messages (thread_id, created_at, id);

-- Create a root chat feed (p_parent_id null) or a subroot under a root feed.
create or replace function public.team_create_thread(p_title text, p_parent_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_title text := btrim(coalesce(p_title, ''));
  v_parent public.team_threads;
  v_id uuid;
begin
  if not public.team_is_leader() then
    raise exception 'Only Team Leaders and Admins can change the chat tree' using errcode = '42501';
  end if;
  if char_length(v_title) < 1 or char_length(v_title) > 80 then
    raise exception 'Enter a name for the chat feed (1 to 80 characters)';
  end if;
  if p_parent_id is not null then
    select * into v_parent from public.team_threads where id = p_parent_id;
    if v_parent.id is null then
      raise exception 'Parent chat feed not found';
    end if;
    if v_parent.parent_id is not null then
      raise exception 'A subroot must branch from a root chat feed';
    end if;
  end if;
  insert into public.team_threads (title, parent_id, created_by)
  values (v_title, p_parent_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Post a message into a chat feed (root or subroot) with optional attachments.
drop function if exists public.team_post_message(text, jsonb);
create or replace function public.team_post_message(
  p_thread_id uuid,
  p_body text,
  p_attachments jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_body text := coalesce(p_body, '');
  v_att jsonb := coalesce(p_attachments, '[]'::jsonb);
  v_item jsonb;
  v_path text;
  v_name text;
begin
  if not public.team_is_member() then
    raise exception 'Only active team members can post' using errcode = '42501';
  end if;
  if p_thread_id is null or not exists (select 1 from public.team_threads t where t.id = p_thread_id) then
    raise exception 'Chat feed not found';
  end if;
  if jsonb_typeof(v_att) <> 'array' then
    raise exception 'Attachments must be a list';
  end if;
  if jsonb_array_length(v_att) > 20 then
    raise exception 'Too many attachments in one message (max 20)';
  end if;
  if char_length(v_body) > 200000 then
    raise exception 'Message is too long (max 200,000 characters)';
  end if;
  if char_length(btrim(v_body)) = 0 and jsonb_array_length(v_att) = 0 then
    raise exception 'Write a message or attach a file';
  end if;

  insert into public.team_messages (author_id, body, thread_id)
  values (v_uid, v_body, p_thread_id)
  returning id into v_id;

  for v_item in select * from jsonb_array_elements(v_att) loop
    v_path := v_item ->> 'path';
    v_name := v_item ->> 'name';
    if coalesce(v_path, '') = '' or coalesce(v_name, '') = '' then
      raise exception 'Invalid attachment';
    end if;
    if split_part(v_path, '/', 1) <> v_uid::text then
      raise exception 'Attachment path must be in your own folder' using errcode = '42501';
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'team-chat' and o.name = v_path
    ) then
      raise exception 'Uploaded file not found: %', v_name;
    end if;
    insert into public.team_attachments
      (message_id, uploader_id, file_name, mime_type, size_bytes, storage_path)
    values (
      v_id, v_uid, left(v_name, 200),
      coalesce(nullif(v_item ->> 'mime', ''), 'application/octet-stream'),
      greatest(coalesce((v_item ->> 'size')::bigint, 0), 0),
      v_path
    );
  end loop;

  return v_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Workspace tables: customers, estimates/invoices, expenses, mileage
-- ----------------------------------------------------------------------------
create table if not exists public.team_customers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  company text not null default '',
  email text not null default '',
  phone text not null default '',
  address text not null default '',
  city text not null default '',
  state text not null default '',
  zip text not null default '',
  notes text not null default '',
  created_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.team_documents (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('estimate', 'invoice')),
  number text not null default '',
  status text not null default 'draft',
  customer_id uuid references public.team_customers(id) on delete set null,
  customer_name text not null default '',
  customer_company text not null default '',
  customer_email text not null default '',
  customer_phone text not null default '',
  customer_address text not null default '',
  issue_date date,
  due_date date,
  currency text not null default 'USD',
  items jsonb not null default '[]'::jsonb,
  discount numeric(12, 2) not null default 0,
  tax_label text not null default 'Tax',
  tax_rate numeric(7, 3) not null default 0,
  shipping numeric(12, 2) not null default 0,
  amount_paid numeric(12, 2) not null default 0,
  notes text not null default '',
  terms text not null default '',
  payment_info text not null default '',
  business jsonb not null default '{}'::jsonb,
  created_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists team_documents_kind_idx on public.team_documents (kind, created_at desc);

create table if not exists public.team_expenses (
  id uuid primary key default gen_random_uuid(),
  expense_date date not null default current_date,
  vendor text not null default '',
  category text not null default '',
  amount numeric(12, 2) not null default 0,
  tax numeric(12, 2) not null default 0,
  payment_method text not null default '',
  description text not null default '',
  receipt_path text not null default '',
  receipt_name text not null default '',
  receipt_mime text not null default '',
  raw_text text not null default '',
  scan_status text not null default 'manual',
  created_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.team_mileage (
  id uuid primary key default gen_random_uuid(),
  trip_date date not null default current_date,
  vehicle text not null default '',
  start_location text not null default '',
  end_location text not null default '',
  purpose text not null default '',
  odometer_start numeric(12, 1),
  odometer_end numeric(12, 1),
  miles numeric(10, 1) not null default 0,
  rate numeric(8, 3) not null default 0.67,
  notes text not null default '',
  created_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists team_expenses_date_idx on public.team_expenses (expense_date desc, created_at desc);
create index if not exists team_mileage_date_idx on public.team_mileage (trip_date desc, created_at desc);

-- ----------------------------------------------------------------------------
-- 4. Grants + RLS
-- ----------------------------------------------------------------------------
revoke all on function public.team_is_leader() from public, anon;
grant execute on function public.team_is_leader() to authenticated;
revoke all on function public.team_create_member(text, text, text, text) from public, anon;
grant execute on function public.team_create_member(text, text, text, text) to authenticated;
revoke all on function public.team_set_member_role(uuid, text) from public, anon;
grant execute on function public.team_set_member_role(uuid, text) to authenticated;
revoke all on function public.team_create_thread(text, uuid) from public, anon;
grant execute on function public.team_create_thread(text, uuid) to authenticated;
revoke all on function public.team_post_message(uuid, text, jsonb) from public, anon;
grant execute on function public.team_post_message(uuid, text, jsonb) to authenticated;

alter table public.team_threads enable row level security;
alter table public.team_customers enable row level security;
alter table public.team_documents enable row level security;
alter table public.team_expenses enable row level security;
alter table public.team_mileage enable row level security;

revoke all on table public.team_threads from anon;
revoke all on table public.team_customers from anon;
revoke all on table public.team_documents from anon;
revoke all on table public.team_expenses from anon;
revoke all on table public.team_mileage from anon;

grant select on table public.team_threads to authenticated;
grant select, insert, update, delete on table public.team_customers to authenticated;
grant select, insert, update, delete on table public.team_documents to authenticated;
grant select, insert, update, delete on table public.team_expenses to authenticated;
grant select, insert, update, delete on table public.team_mileage to authenticated;

drop policy if exists team_threads_select on public.team_threads;
create policy team_threads_select on public.team_threads
  for select to authenticated
  using (public.team_is_member());
-- Thread writes go only through team_create_thread().

drop policy if exists team_customers_all on public.team_customers;
create policy team_customers_all on public.team_customers
  for all to authenticated
  using (public.team_is_member())
  with check (public.team_is_member());

drop policy if exists team_documents_all on public.team_documents;
create policy team_documents_all on public.team_documents
  for all to authenticated
  using (public.team_is_member())
  with check (public.team_is_member());

drop policy if exists team_expenses_all on public.team_expenses;
create policy team_expenses_all on public.team_expenses
  for all to authenticated
  using (public.team_is_member())
  with check (public.team_is_member());

drop policy if exists team_mileage_all on public.team_mileage;
create policy team_mileage_all on public.team_mileage
  for all to authenticated
  using (public.team_is_member())
  with check (public.team_is_member());
