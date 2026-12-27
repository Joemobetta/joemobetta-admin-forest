-- ============================================================================
-- Joegetta MoBetta LLC — guest login and isolated Guest Feed
-- Prefix: team_*   Bucket: team-chat
-- Idempotent: safe to run more than once.
-- Never touches jm_* tables or the jm-admin-chat bucket.
--
-- What this adds:
--   1. role 'guest' in team_members (display name "Guest")
--   2. a single root thread "Guest Feed" flagged with team_threads.is_guest
--   3. server-side isolation: a guest session can only see and post in the
--      Guest Feed; it cannot see other threads, other messages, other members
--      or other files, even when it calls the API directly.
--   4. admins (owner/admin) can read the Guest Feed and reply in it.
--   5. chunked attachments: a file bigger than one storage upload is stored as
--      several parts and reassembled in the browser on download.
--   6. team-chat bucket file size limit raised to 50 MB (the Free plan cap).
--   7. the fixed guest login guest@guest.com / password11.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Schema changes
-- ----------------------------------------------------------------------------
alter table public.team_members drop constraint if exists team_members_role_check;
alter table public.team_members
  add constraint team_members_role_check
  check (role in ('owner', 'admin', 'team_leader', 'agent', 'guest'));

alter table public.team_threads
  add column if not exists is_guest boolean not null default false;

create unique index if not exists team_threads_single_guest_idx
  on public.team_threads ((is_guest)) where is_guest;

alter table public.team_attachments
  add column if not exists chunk_count integer not null default 1;
alter table public.team_attachments drop constraint if exists team_attachments_chunk_count_check;
alter table public.team_attachments
  add constraint team_attachments_chunk_count_check
  check (chunk_count between 1 and 500);

-- ----------------------------------------------------------------------------
-- 2. Role helpers
-- team_is_member() = active STAFF member (guest is not staff).
-- team_is_guest()  = active guest member.
-- team_is_admin(), team_is_leader(), team_is_owner() already list roles and
-- never include 'guest'.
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
    where m.id = auth.uid() and m.is_active and m.role <> 'guest'
  );
$$;

create or replace function public.team_is_guest()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_members m
    where m.id = auth.uid() and m.is_active and m.role = 'guest'
  );
$$;

-- Can the current session read this chat feed?
--   guest                    -> only the Guest Feed
--   owner / admin            -> every feed, including the Guest Feed
--   team_leader / agent      -> every staff feed, not the Guest Feed
create or replace function public.team_can_read_thread(p_thread_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.team_threads t
    join public.team_members m on m.id = auth.uid()
    where t.id = p_thread_id
      and m.is_active
      and (
        (m.role = 'guest' and t.is_guest)
        or (m.role <> 'guest' and (not t.is_guest or m.role in ('owner', 'admin')))
      )
  );
$$;

create or replace function public.team_can_read_message(p_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.team_messages m
    where m.id = p_message_id and public.team_can_read_thread(m.thread_id)
  );
$$;

-- Can the current session read this storage object in the team-chat bucket?
--   staff -> every file (same as before)
--   guest -> files in the guest's own folder, plus files attached to messages
--            in the Guest Feed (so the guest can open admin replies)
create or replace function public.team_can_read_object(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_base text;
begin
  if public.team_is_member() then
    return true;
  end if;
  if not public.team_is_guest() or p_name is null then
    return false;
  end if;
  if split_part(p_name, '/', 1) = auth.uid()::text then
    return true;
  end if;
  select regexp_replace(a.storage_path, '[0-9]{6}\.part$', '')
    into v_base
    from public.team_attachments a
    join public.team_messages msg on msg.id = a.message_id
    join public.team_threads t on t.id = msg.thread_id
    where t.is_guest
      and a.storage_path = p_name
    limit 1;
  if v_base is not null then
    return true;
  end if;
  return exists (
    select 1
    from public.team_attachments a
    join public.team_messages msg on msg.id = a.message_id
    join public.team_threads t on t.id = msg.thread_id
    where t.is_guest
      and a.chunk_count > 1
      and a.storage_path ~ '[0-9]{6}\.part$'
      and right(p_name, 5) = '.part'
      and length(p_name) = length(regexp_replace(a.storage_path, '[0-9]{6}\.part$', '')) + 11
      and left(p_name, length(regexp_replace(a.storage_path, '[0-9]{6}\.part$', ''))) = regexp_replace(a.storage_path, '[0-9]{6}\.part$', '')
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. RPCs
-- ----------------------------------------------------------------------------

-- Profiles: guests see only their own row ("Guest"). Staff see every active
-- member, same as before.
create or replace function public.team_profiles()
returns table (id uuid, display_name text, role text, avatar_path text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.team_is_guest() then
    return query
      select m.id, m.display_name, m.role, m.avatar_path
      from public.team_members m
      where m.id = auth.uid();
    return;
  end if;
  if not public.team_is_member() then
    raise exception 'Only active team members can view profiles' using errcode = '42501';
  end if;
  return query
    select m.id, m.display_name, m.role, m.avatar_path
    from public.team_members m
    where m.is_active;
end;
$$;

-- Chat tree: the Guest Feed cannot get subroots and its name is reserved.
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
  if lower(v_title) = 'guest feed' then
    raise exception 'That name is kept for the guest feed';
  end if;
  if p_parent_id is not null then
    select * into v_parent from public.team_threads where id = p_parent_id;
    if v_parent.id is null then
      raise exception 'Parent chat feed not found';
    end if;
    if v_parent.parent_id is not null then
      raise exception 'A subroot must branch from a root chat feed';
    end if;
    if v_parent.is_guest then
      raise exception 'You cannot add a subroot under the Guest Feed';
    end if;
  end if;
  insert into public.team_threads (title, parent_id, created_by)
  values (v_title, p_parent_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Post a message into a chat feed with optional attachments.
--   guest              -> only the Guest Feed
--   owner / admin      -> every feed, including the Guest Feed
--   team_leader / agent-> staff feeds only
-- p_attachments item: {path, name, mime, size, parts}
--   parts = 1 (or missing): one file already in storage
--   parts > 1: path is part 000001 under <uid>/chunks/<id>/; every part
--             000001..parts must exist and is reassembled in the browser.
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
  v_role text;
  v_thread public.team_threads;
  v_id uuid;
  v_body text := coalesce(p_body, '');
  v_att jsonb := coalesce(p_attachments, '[]'::jsonb);
  v_item jsonb;
  v_path text;
  v_name text;
  v_base text;
  v_parts int;
  v_i int;
begin
  select m.role into v_role
    from public.team_members m
    where m.id = v_uid and m.is_active;
  if v_role is null then
    raise exception 'Only active team members can post' using errcode = '42501';
  end if;
  if p_thread_id is null then
    raise exception 'Chat feed not found';
  end if;
  select * into v_thread from public.team_threads t where t.id = p_thread_id;
  if v_thread.id is null then
    raise exception 'Chat feed not found';
  end if;
  if v_role = 'guest' then
    if not v_thread.is_guest then
      raise exception 'Guests can only post in the Guest Feed' using errcode = '42501';
    end if;
  elsif v_thread.is_guest and not public.team_is_admin() then
    raise exception 'Only admins can post in the Guest Feed' using errcode = '42501';
  end if;

  if jsonb_typeof(v_att) <> 'array' then
    raise exception 'Attachments must be a list';
  end if;
  if jsonb_array_length(v_att) > 60 then
    raise exception 'Too many attachments in one message (max 60)';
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

    if coalesce(v_item ->> 'parts', '') <> '' and (v_item ->> 'parts') !~ '^[0-9]{1,4}$' then
      raise exception 'Invalid number of file parts';
    end if;
    v_parts := coalesce(nullif(v_item ->> 'parts', '')::int, 1);
    if v_parts < 1 or v_parts > 500 then
      raise exception 'Invalid number of file parts';
    end if;

    if v_parts = 1 then
      if not exists (
        select 1 from storage.objects o
        where o.bucket_id = 'team-chat' and o.name = v_path
      ) then
        raise exception 'Uploaded file not found: %', v_name;
      end if;
    else
      if split_part(v_path, '/', 2) <> 'chunks' then
        raise exception 'Invalid chunk path';
      end if;
      v_base := regexp_replace(v_path, '[0-9]{6}\.part$', '');
      if v_base = v_path or v_base = '' then
        raise exception 'Invalid chunk path';
      end if;
      for v_i in 1..v_parts loop
        if not exists (
          select 1 from storage.objects o
          where o.bucket_id = 'team-chat'
            and o.name = v_base || lpad(v_i::text, 6, '0') || '.part'
        ) then
          raise exception 'Uploaded file part % not found: %', v_i, v_name;
        end if;
      end loop;
    end if;

    insert into public.team_attachments
      (message_id, uploader_id, file_name, mime_type, size_bytes, storage_path, chunk_count)
    values (
      v_id, v_uid, left(v_name, 200),
      coalesce(nullif(v_item ->> 'mime', ''), 'application/octet-stream'),
      greatest(coalesce((v_item ->> 'size')::bigint, 0), 0),
      v_path, v_parts
    );
  end loop;

  return v_id;
end;
$$;

-- Member management: the guest account is protected (like the owner).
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
  if m.role = 'guest' or lower(m.email) = 'guest@guest.com' then
    raise exception 'The guest account is protected';
  end if;
  if m.id = auth.uid() then
    raise exception 'You cannot change your own role';
  end if;
  update public.team_members
    set role = v_role, updated_at = now()
    where id = p_member_id;
end;
$$;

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
  if m.role = 'guest' or lower(m.email) = 'guest@guest.com' then
    raise exception 'The guest account is protected';
  end if;
  if m.id = auth.uid() then
    raise exception 'You cannot disable your own account';
  end if;
  update public.team_members
    set is_active = coalesce(p_is_active, false), updated_at = now()
    where id = p_member_id;
end;
$$;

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
  if m.role = 'guest' or lower(m.email) = 'guest@guest.com' then
    raise exception 'The guest account is protected';
  end if;
  if m.id = auth.uid() then
    raise exception 'You cannot remove your own account';
  end if;
  delete from public.team_members where id = p_member_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Row Level Security
-- ----------------------------------------------------------------------------
drop policy if exists team_threads_select on public.team_threads;
create policy team_threads_select on public.team_threads
  for select to authenticated
  using (public.team_can_read_thread(id));

drop policy if exists team_messages_select on public.team_messages;
create policy team_messages_select on public.team_messages
  for select to authenticated
  using (public.team_can_read_thread(thread_id));

drop policy if exists team_messages_insert on public.team_messages;
create policy team_messages_insert on public.team_messages
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and public.team_is_member()
    and public.team_can_read_thread(thread_id)
  );

drop policy if exists team_attachments_select on public.team_attachments;
create policy team_attachments_select on public.team_attachments
  for select to authenticated
  using (public.team_can_read_message(message_id));

drop policy if exists team_attachments_insert on public.team_attachments;
create policy team_attachments_insert on public.team_attachments
  for insert to authenticated
  with check (
    uploader_id = auth.uid()
    and public.team_is_member()
    and exists (
      select 1 from public.team_messages m
      where m.id = message_id
        and m.author_id = auth.uid()
        and public.team_can_read_thread(m.thread_id)
    )
  );

-- Storage policies for bucket team-chat
drop policy if exists team_chat_read on storage.objects;
create policy team_chat_read on storage.objects
  for select to authenticated
  using (bucket_id = 'team-chat' and public.team_can_read_object(name));

drop policy if exists team_chat_upload on storage.objects;
create policy team_chat_upload on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'team-chat'
    and (public.team_is_member() or public.team_is_guest())
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists team_chat_delete on storage.objects;
create policy team_chat_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'team-chat'
    and (public.team_is_member() or public.team_is_guest())
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ----------------------------------------------------------------------------
-- 5. Function grants — signed-in users only
-- ----------------------------------------------------------------------------
revoke all on function public.team_is_member() from public, anon;
revoke all on function public.team_is_guest() from public, anon;
revoke all on function public.team_is_admin() from public, anon;
revoke all on function public.team_is_owner() from public, anon;
revoke all on function public.team_is_leader() from public, anon;
revoke all on function public.team_can_read_thread(uuid) from public, anon;
revoke all on function public.team_can_read_message(uuid) from public, anon;
revoke all on function public.team_can_read_object(text) from public, anon;
revoke all on function public.team_profiles() from public, anon;
revoke all on function public.team_create_thread(text, uuid) from public, anon;
revoke all on function public.team_post_message(uuid, text, jsonb) from public, anon;
revoke all on function public.team_set_member_role(uuid, text) from public, anon;
revoke all on function public.team_set_member_active(uuid, boolean) from public, anon;
revoke all on function public.team_remove_member(uuid) from public, anon;

grant execute on function public.team_is_member() to authenticated;
grant execute on function public.team_is_guest() to authenticated;
grant execute on function public.team_is_admin() to authenticated;
grant execute on function public.team_is_owner() to authenticated;
grant execute on function public.team_is_leader() to authenticated;
grant execute on function public.team_can_read_thread(uuid) to authenticated;
grant execute on function public.team_can_read_message(uuid) to authenticated;
grant execute on function public.team_can_read_object(text) to authenticated;
grant execute on function public.team_profiles() to authenticated;
grant execute on function public.team_create_thread(text, uuid) to authenticated;
grant execute on function public.team_post_message(uuid, text, jsonb) to authenticated;
grant execute on function public.team_set_member_role(uuid, text) to authenticated;
grant execute on function public.team_set_member_active(uuid, boolean) to authenticated;
grant execute on function public.team_remove_member(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Raise the team-chat bucket limit to 50 MB (Free plan maximum)
-- ----------------------------------------------------------------------------
update storage.buckets
  set file_size_limit = 52428800
  where id = 'team-chat';

-- ----------------------------------------------------------------------------
-- 7. Fixed guest login + Guest Feed root thread (created once)
-- ----------------------------------------------------------------------------
do $$
declare
  v_uid uuid;
  v_thread uuid;
begin
  select id into v_uid from auth.users where lower(email) = 'guest@guest.com';
  if v_uid is null then
    v_uid := 'a0e0e0e0-0000-4000-8000-000000000001'::uuid;
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, is_super_admin, is_sso_user, is_anonymous,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      email_change_token_current, phone_change, phone_change_token,
      reauthentication_token, created_at, updated_at
    )
    values (
      '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
      'guest@guest.com', extensions.crypt('password11', extensions.gen_salt('bf')), now(),
      jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
      jsonb_build_object('display_name', 'Guest', 'team_chat', true, 'is_guest', true),
      false, false, false,
      '', '', '', '', '', '', '', '', now(), now()
    );
    insert into auth.identities (
      id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    )
    values (
      gen_random_uuid(), v_uid::text, v_uid,
      jsonb_build_object('sub', v_uid::text, 'email', 'guest@guest.com', 'email_verified', true, 'phone_verified', false, 'display_name', 'Guest'),
      'email', now(), now(), now()
    );
  end if;

  insert into public.team_members (id, email, display_name, role, is_active)
  values (v_uid, 'guest@guest.com', 'Guest', 'guest', true)
  on conflict (id) do update
    set email = excluded.email,
        display_name = 'Guest',
        role = 'guest',
        is_active = true,
        updated_at = now();

  select id into v_thread from public.team_threads where is_guest and parent_id is null limit 1;
  if v_thread is null then
    insert into public.team_threads (title, parent_id, is_guest)
    values ('Guest Feed', null, true)
    returning id into v_thread;
  else
    update public.team_threads
      set title = 'Guest Feed', parent_id = null
      where id = v_thread;
  end if;
end;
$$;
