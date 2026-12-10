begin;

-- Self-service accounts: anyone who signs up can create and manage their own events,
-- and invite check-in staff by email. Permissions move from global roles to per-event:
--   * event creator ............ manages the event (guests, undo, exports, staff, lifecycle)
--   * invited check-in staff ... can view the event and check tickets in
-- Existing staff_profiles rows keep working: an active 'organiser' profile remains an
-- administrator for every event, and active = false still blocks an account entirely.
-- A staff_profiles row is no longer required to use the app.

-- Check-in staff no longer need a staff_profiles row.
alter table public.event_staff drop constraint event_staff_user_id_fkey;
alter table public.event_staff add constraint event_staff_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete cascade;

create table public.event_invites (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and length(email) between 3 and 320),
  invited_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null
);
-- One open invitation per address and event. Accepted rows are kept as history.
create unique index event_invites_pending_idx on public.event_invites(event_id, email) where accepted_at is null;
create index event_invites_email_idx on public.event_invites(email) where accepted_at is null;
alter table public.event_invites enable row level security;
-- No direct table access: invitations are only reachable through the functions below.
revoke all on public.event_invites from public, anon, authenticated;

create function private.is_active_user() returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and not exists(select 1 from public.staff_profiles where user_id = auth.uid() and not active);
$$;
create function private.can_manage(p_event_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_active_user() and (private.is_organiser()
    or exists(select 1 from public.events e where e.id = p_event_id and e.created_by = auth.uid()));
$$;
create or replace function private.can_access(p_event_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_active_user() and (private.can_manage(p_event_id)
    or exists(select 1 from public.event_staff s where s.event_id = p_event_id and s.user_id = auth.uid()));
$$;
-- The signed-in user's own address, only once they have proved they control it.
create function private.confirmed_email() returns text language sql stable security definer set search_path = '' as $$
  select lower(btrim(u.email)) from auth.users u
  where u.id = auth.uid() and u.email is not null and u.email_confirmed_at is not null;
$$;

drop policy assignment_read on public.event_staff;
create policy assignment_read on public.event_staff for select to authenticated
  using (private.can_manage(event_id) or (user_id = auth.uid() and private.can_access(event_id)));
drop policy audit_read on public.attendance_actions;
create policy audit_read on public.attendance_actions for select to authenticated using (private.can_manage(event_id));

drop function public.list_events();
create function public.list_events() returns table (
  id uuid, name text, event_date date, timezone text, venue text, archived_at timestamptz,
  created_at timestamptz, created_by uuid, can_manage boolean, attendee_count bigint, checked_in_count bigint
) language sql stable security invoker set search_path = '' as $$
  select e.id, e.name, e.event_date, e.timezone, e.venue, e.archived_at, e.created_at, e.created_by,
    private.can_manage(e.id), count(a.id), count(a.checked_in_at)
  from public.events e left join public.attendees a on a.event_id = e.id
  group by e.id order by e.event_date desc, e.created_at desc;
$$;

-- Any active signed-in user can create an event; they become its owner.
create or replace function public.import_event(p_name text, p_event_date date, p_timezone text, p_venue text, p_attendees jsonb, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_payload jsonb; v_prior private.rpc_requests;
begin
  if not private.is_active_user() then raise exception 'Sign in with an active account to create events'; end if;
  if p_request_id is null then raise exception 'Request ID required'; end if;
  v_payload := jsonb_build_object('op', 'import', 'name', p_name, 'date', p_event_date, 'timezone', p_timezone, 'venue', p_venue, 'attendees', p_attendees);
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_request_id::text, 0));
  select * into v_prior from private.rpc_requests where user_id = auth.uid() and request_id = p_request_id;
  if found then
    if v_prior.payload <> v_payload then raise exception 'Request ID reused with different data'; end if;
    return (v_prior.result->>'id')::uuid;
  end if;
  if not exists(select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then raise exception 'Invalid IANA timezone'; end if;
  if jsonb_typeof(p_attendees) is distinct from 'array' then raise exception 'Attendee array required'; end if;
  if jsonb_array_length(p_attendees) not between 1 and 5000 then raise exception 'Import must contain 1–5,000 attendees'; end if;
  if exists(select 1 from jsonb_array_elements(p_attendees) a where
    jsonb_typeof(a->'ticket_code') is distinct from 'string' or jsonb_typeof(a->'name') is distinct from 'string'
    or (a->'email' is not null and jsonb_typeof(a->'email') not in ('string', 'null'))
    or (a->>'ticket_code') ~ '^\s|\s$') then raise exception 'Invalid attendee fields or surrounding ticket whitespace'; end if;
  insert into public.events(name, event_date, timezone, venue, created_by, import_request_id)
    values(p_name, p_event_date, p_timezone, p_venue, auth.uid(), p_request_id) returning id into v_id;
  insert into public.attendees(event_id, ticket_code, name, email)
    select v_id, a->>'ticket_code', a->>'name', nullif(a->>'email', '') from jsonb_array_elements(p_attendees) a;
  insert into private.rpc_requests values(auth.uid(), p_request_id, v_payload, jsonb_build_object('id', v_id));
  return v_id;
end;
$$;

create or replace function public.check_in_ticket(p_event_id uuid, p_ticket_code text, p_request_id uuid, p_method text, p_admission_time timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_att public.attendees; v_before jsonb; v_result jsonb; v_payload jsonb; v_prior private.rpc_requests; v_archived timestamptz;
begin
  if not private.can_access(p_event_id) then raise exception 'Event access denied'; end if;
  if p_request_id is null or p_method is null or p_method not in ('qr', 'manual') then raise exception 'Invalid check-in request'; end if;
  if p_admission_time is not null and (not private.can_manage(p_event_id) or p_method <> 'manual' or not isfinite(p_admission_time) or p_admission_time > now()) then
    raise exception 'Only the event organiser can reconcile past manual admissions'; end if;
  v_payload := jsonb_build_object('op', 'checkin', 'event', p_event_id, 'code', p_ticket_code, 'method', p_method, 'time', p_admission_time);
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_request_id::text, 0));
  select * into v_prior from private.rpc_requests where user_id = auth.uid() and request_id = p_request_id;
  if found then
    if v_prior.payload <> v_payload then raise exception 'Request ID reused with different data'; end if;
    return v_prior.result;
  end if;
  select archived_at into v_archived from public.events where id = p_event_id for share;
  if not found then raise exception 'Event not found'; end if;
  if v_archived is not null then raise exception 'Archived events are read-only'; end if;
  select * into v_att from public.attendees where event_id = p_event_id and ticket_code = p_ticket_code collate "C" for update;
  if not found then
    v_result := jsonb_build_object('status', 'not_found');
  elsif v_att.checked_in_at is not null then
    v_result := jsonb_build_object('status', 'already_checked_in', 'name', v_att.name, 'checked_in_at', v_att.checked_in_at);
  else
    v_before := to_jsonb(v_att);
    update public.attendees set checked_in_at = coalesce(p_admission_time, now()), checked_in_by = auth.uid(),
      checkin_method = p_method, version = version + 1 where id = v_att.id returning * into v_att;
    insert into public.attendance_actions(attendee_id, event_id, action, staff_user, method, effective_admission_time, previous_state, new_state, request_id)
      values(v_att.id, p_event_id, 'check-in', auth.uid(), p_method, v_att.checked_in_at, v_before, to_jsonb(v_att), p_request_id);
    v_result := jsonb_build_object('status', 'checked_in', 'name', v_att.name, 'checked_in_at', v_att.checked_in_at);
  end if;
  insert into private.rpc_requests values(auth.uid(), p_request_id, v_payload, v_result);
  return v_result;
end;
$$;

create or replace function public.undo_check_in(p_attendee_id uuid, p_expected_version integer, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_att public.attendees; v_before jsonb; v_payload jsonb; v_prior private.rpc_requests; v_result jsonb; v_event uuid;
begin
  if p_request_id is null then raise exception 'Request ID required'; end if;
  select event_id into v_event from public.attendees where id = p_attendee_id;
  -- Same message whether the guest is missing or belongs to someone else's event.
  if v_event is null or not private.can_manage(v_event) then raise exception 'Organiser access required'; end if;
  v_payload := jsonb_build_object('op', 'undo', 'attendee', p_attendee_id, 'version', p_expected_version);
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_request_id::text, 0));
  select * into v_prior from private.rpc_requests where user_id = auth.uid() and request_id = p_request_id;
  if found then
    if v_prior.payload <> v_payload then raise exception 'Request ID reused with different data'; end if;
    return v_prior.result;
  end if;
  perform 1 from public.events where id = v_event and archived_at is null for share;
  if not found then raise exception 'Archived events are read-only'; end if;
  select * into v_att from public.attendees where id = p_attendee_id for update;
  if p_expected_version is distinct from v_att.version or v_att.checked_in_at is null then raise exception 'Attendance changed. Refresh before undoing.'; end if;
  v_before := to_jsonb(v_att);
  update public.attendees set checked_in_at = null, checked_in_by = null, checkin_method = null, version = version + 1
    where id = p_attendee_id returning * into v_att;
  insert into public.attendance_actions(attendee_id, event_id, action, staff_user, method, effective_admission_time, previous_state, new_state, request_id)
    values(v_att.id, v_att.event_id, 'undo', auth.uid(), v_before->>'checkin_method', (v_before->>'checked_in_at')::timestamptz, v_before, to_jsonb(v_att), p_request_id);
  v_result := jsonb_build_object('status', 'undone');
  insert into private.rpc_requests values(auth.uid(), p_request_id, v_payload, v_result);
  return v_result;
end;
$$;

-- Lifecycle stays creator-only, but no longer needs a global organiser profile.
create or replace function public.archive_event(p_event_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_active_user() then raise exception 'Active account required'; end if;
  update public.events set archived_at = coalesce(archived_at, now())
    where id = p_event_id and created_by = auth.uid();
  if not found then raise exception 'Event not found or only its creator can archive it'; end if;
end;
$$;
create or replace function public.unarchive_event(p_event_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_active_user() then raise exception 'Active account required'; end if;
  update public.events set archived_at = null where id = p_event_id and created_by = auth.uid();
  if not found then raise exception 'Event not found or only its creator can unarchive it'; end if;
end;
$$;
create or replace function public.delete_event(p_event_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_active_user() then raise exception 'Active account required'; end if;
  -- Serialize against check-ins, undo, staff changes, and archive changes.
  perform 1 from public.events where id = p_event_id and created_by = auth.uid() for update;
  if not found then raise exception 'Event not found or only its creator can delete it'; end if;

  -- Request caches also contain imported guest data and attendance results.
  delete from private.rpc_requests r where
    (r.payload->>'op' = 'import' and r.result->>'id' = p_event_id::text)
    or (r.payload->>'op' = 'checkin' and r.payload->>'event' = p_event_id::text)
    or (r.payload->>'op' = 'undo' and r.payload->>'attendee' in (
      select a.id::text from public.attendees a where a.event_id = p_event_id
    ));
  -- Audit references are intentionally restrictive; remove them before guests.
  delete from public.attendance_actions where event_id = p_event_id;
  -- Attendees, staff assignments and invitations are removed by their ON DELETE CASCADE FKs.
  delete from public.events where id = p_event_id;
end;
$$;

-- Staff are now added by email invitation instead of by user ID.
drop function public.assign_event_staff(uuid, uuid, boolean);

create function public.invite_event_staff(p_event_id uuid, p_email text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(btrim(coalesce(p_email, ''))); v_id uuid;
begin
  if not private.can_manage(p_event_id) then raise exception 'Only the event organiser can invite staff'; end if;
  perform 1 from public.events where id = p_event_id and archived_at is null for update;
  if not found then raise exception 'Event unavailable or archived'; end if;
  if length(v_email) > 320 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address'; end if;
  if exists(select 1 from public.events e join auth.users u on u.id = e.created_by
      where e.id = p_event_id and lower(btrim(u.email)) = v_email) then
    raise exception 'The event organiser already has full access'; end if;
  if exists(select 1 from public.event_staff s join auth.users u on u.id = s.user_id
      where s.event_id = p_event_id and lower(btrim(u.email)) = v_email) then
    raise exception 'That person is already on this event''s check-in staff'; end if;
  select id into v_id from public.event_invites where event_id = p_event_id and email = v_email and accepted_at is null;
  if found then return v_id; end if;
  if (select count(*) from public.event_invites where event_id = p_event_id and accepted_at is null) >= 100 then
    raise exception 'This event already has 100 open invitations. Revoke some before adding more.'; end if;
  insert into public.event_invites(event_id, email, invited_by) values(p_event_id, v_email, auth.uid()) returning id into v_id;
  return v_id;
end;
$$;

create function public.revoke_event_invite(p_invite_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.event_invites i where i.id = p_invite_id and i.accepted_at is null and private.can_manage(i.event_id);
  if not found then raise exception 'Invitation not found'; end if;
end;
$$;

create function public.remove_event_staff(p_event_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage(p_event_id) then raise exception 'Only the event organiser can remove staff'; end if;
  perform 1 from public.events where id = p_event_id and archived_at is null for share;
  if not found then raise exception 'Event unavailable or archived'; end if;
  delete from public.event_staff where event_id = p_event_id and user_id = p_user_id;
end;
$$;

-- Staff and open invitations for one event, with addresses, for its organiser.
create function public.list_event_team(p_event_id uuid) returns table (
  kind text, id uuid, email text, since timestamptz
) language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_manage(p_event_id) then raise exception 'Only the event organiser can view staff'; end if;
  return query
    select 'staff'::text, s.user_id, u.email::text, coalesce(
        (select max(i.accepted_at) from public.event_invites i where i.event_id = s.event_id and i.accepted_by = s.user_id), u.created_at)
      from public.event_staff s join auth.users u on u.id = s.user_id where s.event_id = p_event_id
    union all
    select 'invite'::text, i.id, i.email, i.created_at
      from public.event_invites i where i.event_id = p_event_id and i.accepted_at is null
    order by 1 desc, 3;
end;
$$;

-- Open invitations addressed to the signed-in user's confirmed email.
create function public.list_my_invites() returns table (
  id uuid, event_id uuid, event_name text, event_date date, venue text, invited_by_email text, created_at timestamptz
) language sql stable security definer set search_path = '' as $$
  select i.id, e.id, e.name, e.event_date, e.venue, u.email::text, i.created_at
  from public.event_invites i join public.events e on e.id = i.event_id
    left join auth.users u on u.id = i.invited_by
  where private.is_active_user() and i.accepted_at is null and i.email = private.confirmed_email()
  order by e.event_date, i.created_at;
$$;

create function public.accept_event_invite(p_invite_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_event uuid;
begin
  if not private.is_active_user() then raise exception 'Active account required'; end if;
  update public.event_invites set accepted_at = now(), accepted_by = auth.uid()
    where id = p_invite_id and accepted_at is null and email = private.confirmed_email()
    returning event_id into v_event;
  if not found then raise exception 'Invitation not found. It may have been revoked, or was sent to a different email address.'; end if;
  insert into public.event_staff(event_id, user_id) values(v_event, auth.uid()) on conflict do nothing;
  return v_event;
end;
$$;

create function public.decline_event_invite(p_invite_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.event_invites where id = p_invite_id and accepted_at is null and email = private.confirmed_email();
  if not found then raise exception 'Invitation not found'; end if;
end;
$$;

revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_organiser(), private.can_access(uuid), private.can_manage(uuid), private.is_active_user() to authenticated;
revoke execute on function public.list_events(), public.invite_event_staff(uuid,text), public.revoke_event_invite(uuid),
  public.remove_event_staff(uuid,uuid), public.list_event_team(uuid), public.list_my_invites(),
  public.accept_event_invite(uuid), public.decline_event_invite(uuid) from public, anon, authenticated;
grant execute on function public.list_events(), public.invite_event_staff(uuid,text), public.revoke_event_invite(uuid),
  public.remove_event_staff(uuid,uuid), public.list_event_team(uuid), public.list_my_invites(),
  public.accept_event_invite(uuid), public.decline_event_invite(uuid) to authenticated;

commit;
