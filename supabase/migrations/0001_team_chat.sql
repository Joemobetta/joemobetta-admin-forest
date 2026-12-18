-- ============================================================================
-- Joegetta MoBetta LLC — private team chat (forest admin site)
-- Prefix: team_*   Bucket: team-chat
-- Safe to run next to the older jm_* chat: this file never touches
-- public.jm_accounts, public.jm_messages, public.jm_attachments, bucket
-- jm-admin-chat, or the existing handle_new_user trigger.
-- Idempotent: safe to run more than once.
-- Status: already applied to project snkmrmjqdkwkqkexhuvf on 2026-12-18.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tables
-- ----------------------------------------------------------------------------
create table if not exists public.team_members (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 80),
  role text not null default 'agent' check (role in ('owner', 'admin', 'agent')),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists team_members_email_lower_idx
  on public.team_members (lower(email));

create table if not exists public.team_messages (
  id uuid primary key default gen_random_uuid(),
  author_id uuid references public.team_members(id) on delete set null,
  author_name text not null default '',
  author_role text not null default 'agent',
  body text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists team_messages_created_at_idx
  on public.team_messages (created_at, id);

create table if not exists public.team_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.team_messages(id) on delete cascade,
  uploader_id uuid references public.team_members(id) on delete set null,
  file_name text not null,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  storage_path text not null unique,
  created_at timestamptz not null default now()
);

create index if not exists team_attachments_message_id_idx
  on public.team_attachments (message_id);

-- ----------------------------------------------------------------------------
-- 2. Message author snapshot (name + role at write time)
-- ----------------------------------------------------------------------------
create or replace function public.team_messages_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.team_members;
begin
  select * into m from public.team_members where id = new.author_id;
  if m.id is null or not m.is_active then
    raise exception 'Only active team members can post' using errcode = '42501';
  end if;
  new.author_name := m.display_name;
  new.author_role := m.role;
  new.created_at := now();
  return new;
end;
$$;

drop trigger if exists team_messages_before_insert_trg on public.team_messages;
create trigger team_messages_before_insert_trg
  before insert on public.team_messages
  for each row execute function public.team_messages_before_insert();

-- ----------------------------------------------------------------------------
-- 3. Membership helpers (used by RLS policies and RPCs)
-- ----------------------------------------------------------------------------
create or replace function public.team_is_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members m
    where m.id = auth.uid() and m.is_active
  );
$$;

create or replace function public.team_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members m
    where m.id = auth.uid() and m.is_active and m.role in ('owner', 'admin')
  );
$$;

create or replace function public.team_is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members m
    where m.id = auth.uid() and m.is_active and m.role = 'owner'
      and lower(m.email) = 'joseph@joemobetta.com'
  );
$$;

-- ----------------------------------------------------------------------------
-- 4. RPCs (SECURITY DEFINER — no service key ever reaches the browser)
-- ----------------------------------------------------------------------------

-- Who am I? Returns no rows for non-members / removed members.
create or replace function public.team_me()
returns table (id uuid, email text, display_name text, role text, is_active boolean, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select m.id, m.email, m.display_name, m.role, m.is_active, m.created_at
  from public.team_members m
  where m.id = auth.uid();
$$;

-- Admin console: list every member (including disabled).
create or replace function public.team_list_members()
returns table (id uuid, email text, display_name text, role text, is_active boolean, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.team_is_admin() then
    raise exception 'Only admins can view members' using errcode = '42501';
  end if;
  return query
    select m.id, m.email, m.display_name, m.role, m.is_active, m.created_at
    from public.team_members m
    order by
      case m.role when 'owner' then 0 when 'admin' then 1 else 2 end,
      m.created_at;
end;
$$;

-- Admin console: create an agent or admin login (email + password).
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
  if v_role not in ('agent', 'admin') then
    raise exception 'Role must be agent or admin';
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
    email_change_token_current, phone_change, phone_change_token,
    reauthentication_token, created_at, updated_at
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

-- Admin console: change a member role (agent <-> admin). Owner is protected.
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
  if v_role not in ('admin', 'agent') then
    raise exception 'Role must be agent or admin';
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

-- Admin console: enable or disable a member. Owner is protected.
create or replace function public.team_set_member_active(p_member_id uuid, p_is_active boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.team_members;
begin
  if not public.team_is_admin() then
    raise exception 'Only admins can enable or disable members' using errcode = '42501';
  end if;
  select * into m from public.team_members where id = p_member_id;
  if m.id is null then
    raise exception 'Member not found';
  end if;
  if m.role = 'owner' or lower(m.email) = 'joseph@joemobetta.com' then
    raise exception 'The owner account is protected';
  end if;
  if m.id = auth.uid() then
    raise exception 'You cannot disable your own account';
  end if;
  update public.team_members
    set is_active = coalesce(p_is_active, false), updated_at = now()
    where id = p_member_id;
end;
$$;

-- Admin console: remove a member from the team chat. Owner is protected.
-- The login row stays in auth.users so old history is never broken; the
-- person loses access at once because they are no longer in team_members.
create or replace function public.team_remove_member(p_member_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.team_members;
begin
  if not public.team_is_admin() then
    raise exception 'Only admins can remove members' using errcode = '42501';
  end if;
  select * into m from public.team_members where id = p_member_id;
  if m.id is null then
    raise exception 'Member not found';
  end if;
  if m.role = 'owner' or lower(m.email) = 'joseph@joemobetta.com' then
    raise exception 'The owner account is protected';
  end if;
  if m.id = auth.uid() then
    raise exception 'You cannot remove your own account';
  end if;
  delete from public.team_members where id = p_member_id;
end;
$$;

-- Post a message with optional attachments in one transaction.
-- p_attachments: json array of {path, name, mime, size}
create or replace function public.team_post_message(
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

  insert into public.team_messages (author_id, body)
  values (v_uid, v_body)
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
-- 5. Function grants — signed-in users only
-- ----------------------------------------------------------------------------
revoke all on function public.team_is_member() from public, anon;
revoke all on function public.team_is_admin() from public, anon;
revoke all on function public.team_is_owner() from public, anon;
revoke all on function public.team_me() from public, anon;
revoke all on function public.team_list_members() from public, anon;
revoke all on function public.team_create_member(text, text, text, text) from public, anon;
revoke all on function public.team_set_member_role(uuid, text) from public, anon;
revoke all on function public.team_set_member_active(uuid, boolean) from public, anon;
revoke all on function public.team_remove_member(uuid) from public, anon;
revoke all on function public.team_post_message(text, jsonb) from public, anon;
revoke all on function public.team_messages_before_insert() from public, anon;

grant execute on function public.team_is_member() to authenticated;
grant execute on function public.team_is_admin() to authenticated;
grant execute on function public.team_is_owner() to authenticated;
grant execute on function public.team_me() to authenticated;
grant execute on function public.team_list_members() to authenticated;
grant execute on function public.team_create_member(text, text, text, text) to authenticated;
grant execute on function public.team_set_member_role(uuid, text) to authenticated;
grant execute on function public.team_set_member_active(uuid, boolean) to authenticated;
grant execute on function public.team_remove_member(uuid) to authenticated;
grant execute on function public.team_post_message(text, jsonb) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Row Level Security on tables
-- ----------------------------------------------------------------------------
alter table public.team_members enable row level security;
alter table public.team_messages enable row level security;
alter table public.team_attachments enable row level security;

revoke all on table public.team_members from anon;
revoke all on table public.team_messages from anon;
revoke all on table public.team_attachments from anon;

grant select, insert, update, delete on table public.team_members to authenticated;
grant select, insert, update, delete on table public.team_messages to authenticated;
grant select, insert, update, delete on table public.team_attachments to authenticated;

-- team_members: see your own row, or all rows if you are an admin.
drop policy if exists team_members_select on public.team_members;
create policy team_members_select on public.team_members
  for select to authenticated
  using (id = auth.uid() or public.team_is_admin());
-- Writes go only through the SECURITY DEFINER functions above.

-- team_messages: active members read all; you can only insert as yourself.
drop policy if exists team_messages_select on public.team_messages;
create policy team_messages_select on public.team_messages
  for select to authenticated
  using (public.team_is_member());

drop policy if exists team_messages_insert on public.team_messages;
create policy team_messages_insert on public.team_messages
  for insert to authenticated
  with check (author_id = auth.uid() and public.team_is_member());

-- team_attachments: active members read all; insert only on your own message.
drop policy if exists team_attachments_select on public.team_attachments;
create policy team_attachments_select on public.team_attachments
  for select to authenticated
  using (public.team_is_member());

drop policy if exists team_attachments_insert on public.team_attachments;
create policy team_attachments_insert on public.team_attachments
  for insert to authenticated
  with check (
    uploader_id = auth.uid()
    and public.team_is_member()
    and exists (
      select 1 from public.team_messages m
      where m.id = message_id and m.author_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 7. Private storage bucket "team-chat" (25 MB per file) + policies
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('team-chat', 'team-chat', false, 26214400)
on conflict (id) do nothing;

update storage.buckets
  set public = false, file_size_limit = 26214400
  where id = 'team-chat';

drop policy if exists team_chat_read on storage.objects;
create policy team_chat_read on storage.objects
  for select to authenticated
  using (bucket_id = 'team-chat' and public.team_is_member());

drop policy if exists team_chat_upload on storage.objects;
create policy team_chat_upload on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'team-chat'
    and public.team_is_member()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ----------------------------------------------------------------------------
-- 8. Bootstrap the owner row for Joseph (auth user already exists)
-- ----------------------------------------------------------------------------
insert into public.team_members (id, email, display_name, role, is_active)
select u.id, lower(u.email), 'Joseph Goree', 'owner', true
from auth.users u
where lower(u.email) = 'joseph@joemobetta.com'
on conflict (id) do nothing;

update public.team_members
  set role = 'owner', is_active = true
  where lower(email) = 'joseph@joemobetta.com';

-- Make sure the owner row points at the real auth user if it was pre-seeded
-- under a different id.
delete from public.team_members tm
  where lower(tm.email) = 'joseph@joemobetta.com'
    and not exists (select 1 from auth.users u where u.id = tm.id);

-- ----------------------------------------------------------------------------
-- 9. Live updates: add team_messages to the Realtime publication (optional).
-- The app polls every few seconds, so this block is safe to skip on error.
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public' and tablename = 'team_messages'
     ) then
    alter publication supabase_realtime add table public.team_messages;
  end if;
except when others then
  raise notice 'Realtime publication not changed: %', sqlerrm;
end;
$$;
