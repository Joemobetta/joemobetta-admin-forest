-- ============================================================================
-- Joegetta MoBetta LLC — member profiles (profile photos, including GIFs)
-- Prefix: team_*   Bucket: team-chat (avatars live in <uid>/avatar/)
-- Idempotent: safe to run more than once.
-- Never touches jm_* tables or the jm-admin-chat bucket.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Profile photo column
-- ----------------------------------------------------------------------------
alter table public.team_members
  add column if not exists avatar_path text;

-- ----------------------------------------------------------------------------
-- 2. RPCs: return avatar_path where member info is already returned
-- ----------------------------------------------------------------------------
drop function if exists public.team_me();
create function public.team_me()
returns table (
  id uuid, email text, display_name text, role text,
  is_active boolean, created_at timestamptz, avatar_path text
)
language sql
stable
security definer
set search_path = public
as $$
  select m.id, m.email, m.display_name, m.role, m.is_active, m.created_at, m.avatar_path
  from public.team_members m
  where m.id = auth.uid();
$$;

drop function if exists public.team_list_members();
create function public.team_list_members()
returns table (
  id uuid, email text, display_name text, role text,
  is_active boolean, created_at timestamptz, avatar_path text
)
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
    select m.id, m.email, m.display_name, m.role, m.is_active, m.created_at, m.avatar_path
    from public.team_members m
    order by
      case m.role when 'owner' then 0 when 'admin' then 1 else 2 end,
      m.created_at;
end;
$$;

-- Active members can see the name, role and photo of every active member.
create or replace function public.team_profiles()
returns table (id uuid, display_name text, role text, avatar_path text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.team_is_member() then
    raise exception 'Only active team members can view profiles' using errcode = '42501';
  end if;
  return query
    select m.id, m.display_name, m.role, m.avatar_path
    from public.team_members m
    where m.is_active;
end;
$$;

-- Set or clear your own profile photo. The file must already be uploaded to
-- your own avatar folder in the team-chat bucket.
create or replace function public.team_set_avatar(p_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_path text := nullif(btrim(coalesce(p_path, '')), '');
begin
  if not public.team_is_member() then
    raise exception 'Only active team members can change their profile photo' using errcode = '42501';
  end if;
  if v_path is not null then
    if split_part(v_path, '/', 1) <> v_uid::text or split_part(v_path, '/', 2) <> 'avatar' then
      raise exception 'Profile photo path must be in your own avatar folder' using errcode = '42501';
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'team-chat' and o.name = v_path
    ) then
      raise exception 'Uploaded profile photo not found';
    end if;
  end if;
  update public.team_members
    set avatar_path = v_path, updated_at = now()
    where id = v_uid;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Grants — signed-in users only
-- ----------------------------------------------------------------------------
revoke all on function public.team_me() from public, anon;
revoke all on function public.team_list_members() from public, anon;
revoke all on function public.team_profiles() from public, anon;
revoke all on function public.team_set_avatar(text) from public, anon;

grant execute on function public.team_me() to authenticated;
grant execute on function public.team_list_members() to authenticated;
grant execute on function public.team_profiles() to authenticated;
grant execute on function public.team_set_avatar(text) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Storage: members can delete files in their own folder (old avatars)
-- ----------------------------------------------------------------------------
drop policy if exists team_chat_delete on storage.objects;
create policy team_chat_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'team-chat'
    and public.team_is_member()
    and (storage.foldername(name))[1] = auth.uid()::text
  );
