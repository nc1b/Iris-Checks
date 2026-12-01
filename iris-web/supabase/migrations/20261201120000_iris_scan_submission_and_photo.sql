-- Saving a scan is safe to retry: each finished scan carries a submission id from the phone, and sending the same
-- one again (for example after the phone lost the server's reply) returns the scan already saved instead of a copy.
alter table iris.scans add column if not exists submission_id uuid;
create unique index if not exists scans_user_submission_idx on iris.scans (clerk_user_id, submission_id) where submission_id is not null;

create or replace function public.iris_add_scan(p_secret text, p_user text, p_scan jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_out iris.scans;
  sub uuid := nullif(p_scan ->> 'submission_id', '')::uuid;
begin
  perform iris.assert_server(p_secret);
  perform iris.valid_user(p_user);

  if sub is not null then
    select * into row_out from iris.scans where clerk_user_id = p_user and submission_id = sub;
    if found then
      return to_jsonb(row_out) - 'clerk_user_id' - 'submission_id';
    end if;
  end if;

  insert into iris.profiles (clerk_user_id) values (p_user) on conflict do nothing;

  if (select count(*) from iris.scans where clerk_user_id = p_user and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'too many scans, try again later' using errcode = '54000';
  end if;

  insert into iris.scans (clerk_user_id, source, diabetes_status, glaucoma_status, cataract_status, metrics, note, submission_id)
  values (
    p_user,
    coalesce(p_scan ->> 'source', 'demo'),
    p_scan ->> 'diabetes_status',
    p_scan ->> 'glaucoma_status',
    p_scan ->> 'cataract_status',
    coalesce(p_scan -> 'metrics', '{}'::jsonb),
    nullif(left(p_scan ->> 'note', 500), ''),
    sub
  )
  on conflict (clerk_user_id, submission_id) where submission_id is not null do nothing
  returning * into row_out;

  if row_out.id is null then
    select * into row_out from iris.scans where clerk_user_id = p_user and submission_id = sub;
  end if;

  return to_jsonb(row_out) - 'clerk_user_id' - 'submission_id';
end;
$$;

-- A photo match that finishes after the scan was saved is added to that same scan: the server sends the merged
-- measurements and the ratings it recomputed from them.
create or replace function public.iris_update_scan(p_secret text, p_user text, p_scan_id uuid, p_scan jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_out iris.scans;
begin
  perform iris.assert_server(p_secret);
  perform iris.valid_user(p_user);

  update iris.scans
  set metrics = coalesce(p_scan -> 'metrics', metrics),
      diabetes_status = coalesce(p_scan ->> 'diabetes_status', diabetes_status),
      glaucoma_status = coalesce(p_scan ->> 'glaucoma_status', glaucoma_status),
      cataract_status = coalesce(p_scan ->> 'cataract_status', cataract_status)
  where id = p_scan_id and clerk_user_id = p_user
  returning * into row_out;

  if row_out.id is null then
    return null;
  end if;
  return to_jsonb(row_out) - 'clerk_user_id' - 'submission_id';
end;
$$;

revoke all on function public.iris_update_scan(text, text, uuid, jsonb) from public, authenticated;
grant execute on function public.iris_update_scan(text, text, uuid, jsonb) to anon;
