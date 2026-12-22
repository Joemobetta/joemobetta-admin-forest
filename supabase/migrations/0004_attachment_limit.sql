-- Joegetta MoBetta team chat — allow more attachments in one message.
-- Prefix: team_*   Bucket: team-chat
--
-- Albums often hold more than 20 photos. This raises the per-message attachment
-- limit from 20 to 60. Size limit (25 MB per file), the storage bucket, and all
-- "who can post / who can read" rules stay the same. Safe to run again.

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

revoke all on function public.team_post_message(uuid, text, jsonb) from public, anon;
grant execute on function public.team_post_message(uuid, text, jsonb) to authenticated;
