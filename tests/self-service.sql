-- Run as the database owner against a disposable database with all migrations applied.
-- Covers self-service accounts (no staff_profiles row), per-event permissions and
-- email invitations. Fixtures and mutations are rolled back at the end.
\set ON_ERROR_STOP on
begin;

create function pg_temp.assert_true(value boolean, description text) returns void language plpgsql as $$
begin
  if value is distinct from true then raise exception 'Assertion failed: %', description; end if;
end;
$$;
create function pg_temp.expect_error(statement text, expected_message text) returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if position(expected_message in sqlerrm) > 0 then return; end if;
    raise;
  end;
  raise exception 'Expected an error containing: %', expected_message;
end;
$$;

-- Alice and Bob have confirmed their addresses; Carol has not.
insert into auth.users(id, email, email_confirmed_at) values
  ('20000000-0000-0000-0000-000000000001', 'alice@example.com', now()),
  ('20000000-0000-0000-0000-000000000002', 'Bob@Example.com', now()),
  ('20000000-0000-0000-0000-000000000003', 'carol@example.com', null);

do $$
declare
  v_alice uuid := '20000000-0000-0000-0000-000000000001';
  v_bob uuid := '20000000-0000-0000-0000-000000000002';
  v_carol uuid := '20000000-0000-0000-0000-000000000003';
  v_event uuid; v_bob_event uuid; v_invite uuid; v_carol_invite uuid; v_guest uuid; v_outcome jsonb; v_fn text;
begin
  -- Anyone signed in can create an event and becomes its organiser.
  perform set_config('request.jwt.claim.sub', v_alice::text, true);
  set local role authenticated;
  v_event := public.import_event('Alice''s gala', current_date, 'UTC', null,
    '[{"name":"Guest One","ticket_code":"T1"},{"name":"Guest Two","ticket_code":"T2"}]', gen_random_uuid());
  perform pg_temp.assert_true((select count(*) = 1 and bool_and(e.can_manage) from public.list_events() e), 'creator manages own event');
  select a.id into v_guest from public.attendees a where a.event_id = v_event and a.ticket_code = 'T1';

  -- Other accounts cannot see or touch it.
  perform set_config('request.jwt.claim.sub', v_bob::text, true);
  perform pg_temp.assert_true((select count(*) = 0 from public.list_events()), 'events are private to their team');
  perform pg_temp.assert_true((select count(*) = 0 from public.attendees), 'guests are private to the event team');
  perform pg_temp.expect_error(format('select public.check_in_ticket(%L, %L, %L, %L)', v_event, 'T1', gen_random_uuid(), 'manual'), 'Event access denied');
  perform pg_temp.expect_error(format('select public.invite_event_staff(%L, %L)', v_event, 'bob@example.com'), 'Only the event organiser');
  perform pg_temp.expect_error(format('select * from public.list_event_team(%L)', v_event), 'Only the event organiser');
  perform pg_temp.expect_error(format('select public.remove_event_staff(%L, %L)', v_event, v_alice), 'Only the event organiser');
  perform pg_temp.expect_error(format('select public.undo_check_in(%L, 0, %L)', v_guest, gen_random_uuid()), 'Organiser access required');
  perform pg_temp.expect_error(format('select public.delete_event(%L)', v_event), 'only its creator');

  -- The organiser invites by email. Addresses are normalised and invitations are idempotent.
  perform set_config('request.jwt.claim.sub', v_alice::text, true);
  v_invite := public.invite_event_staff(v_event, '  BOB@example.com ');
  perform pg_temp.assert_true(public.invite_event_staff(v_event, 'bob@example.com') = v_invite, 'repeat invitation is reused');
  v_carol_invite := public.invite_event_staff(v_event, 'carol@example.com');
  perform pg_temp.expect_error(format('select public.invite_event_staff(%L, %L)', v_event, 'not-an-email'), 'valid email');
  perform pg_temp.expect_error(format('select public.invite_event_staff(%L, %L)', v_event, 'Alice@example.com'), 'already has full access');
  perform pg_temp.assert_true((select count(*) = 2 and count(*) filter (where t.kind = 'invite') = 2 from public.list_event_team(v_event) t), 'organiser sees open invitations');
  perform pg_temp.assert_true((select count(*) = 0 from public.list_my_invites()), 'organiser has no invitations of their own');

  -- An unconfirmed address proves nothing: Carol sees and accepts nothing.
  perform set_config('request.jwt.claim.sub', v_carol::text, true);
  perform pg_temp.assert_true((select count(*) = 0 from public.list_my_invites()), 'unconfirmed email sees no invitations');
  perform pg_temp.expect_error(format('select public.accept_event_invite(%L)', v_carol_invite), 'Invitation not found');

  -- Bob sees only his own invitation, and cannot take Carol's.
  perform set_config('request.jwt.claim.sub', v_bob::text, true);
  perform pg_temp.assert_true((select count(*) = 1 and bool_and(i.id = v_invite and i.event_name = 'Alice''s gala' and i.invited_by_email = 'alice@example.com')
    from public.list_my_invites() i), 'invitee sees their invitation');
  perform pg_temp.expect_error(format('select public.accept_event_invite(%L)', v_carol_invite), 'Invitation not found');
  perform pg_temp.expect_error(format('select public.decline_event_invite(%L)', v_carol_invite), 'Invitation not found');
  perform pg_temp.expect_error(format('select public.revoke_event_invite(%L)', v_carol_invite), 'Invitation not found');
  perform pg_temp.assert_true(public.accept_event_invite(v_invite) = v_event, 'invitee accepts');
  perform pg_temp.expect_error(format('select public.accept_event_invite(%L)', v_invite), 'Invitation not found');
  perform pg_temp.assert_true((select count(*) = 0 from public.list_my_invites()), 'accepted invitation leaves the inbox');

  -- Check-in staff can view and check in, and nothing more.
  perform pg_temp.assert_true((select count(*) = 1 and not bool_or(e.can_manage) from public.list_events() e), 'staff see the event without manage rights');
  perform pg_temp.assert_true((select count(*) = 2 from public.attendees), 'staff see the guest list');
  v_outcome := public.check_in_ticket(v_event, 'T1', gen_random_uuid(), 'qr');
  perform pg_temp.assert_true(v_outcome->>'status' = 'checked_in', 'staff can check in');
  perform pg_temp.expect_error(format('select public.check_in_ticket(%L, %L, %L, %L, %L)', v_event, 'T2', gen_random_uuid(), 'manual', now() - interval '1 hour'), 'Only the event organiser');
  perform pg_temp.expect_error(format('select public.undo_check_in(%L, 1, %L)', v_guest, gen_random_uuid()), 'Organiser access required');
  perform pg_temp.expect_error(format('select public.invite_event_staff(%L, %L)', v_event, 'friend@example.com'), 'Only the event organiser');
  perform pg_temp.expect_error(format('select * from public.list_event_team(%L)', v_event), 'Only the event organiser');
  perform pg_temp.expect_error(format('select public.archive_event(%L)', v_event), 'only its creator');
  perform pg_temp.assert_true((select count(*) = 0 from public.attendance_actions), 'staff cannot read the audit log');

  -- Bob's own event is his to manage, and invisible to Alice.
  v_bob_event := public.import_event('Bob''s meetup', current_date, 'UTC', null, '[{"name":"Guest","ticket_code":"T1"}]', gen_random_uuid());
  perform pg_temp.assert_true((select count(*) filter (where e.can_manage) = 1 and count(*) = 2 from public.list_events() e), 'a user can be staff on one event and organiser of another');
  perform public.invite_event_staff(v_bob_event, 'alice@example.com');

  perform set_config('request.jwt.claim.sub', v_alice::text, true);
  perform pg_temp.assert_true((select count(*) = 1 from public.list_events()), 'invitation alone grants no access');
  perform public.decline_event_invite((select i.id from public.list_my_invites() i));
  perform pg_temp.assert_true((select count(*) = 0 from public.list_my_invites()), 'declined invitation is removed');

  -- The organiser manages the team and attendance.
  perform pg_temp.assert_true((select count(*) filter (where t.kind = 'staff' and t.id = v_bob and t.email = 'Bob@Example.com') = 1
    and count(*) filter (where t.kind = 'invite' and t.email = 'carol@example.com') = 1 and count(*) = 2
    from public.list_event_team(v_event) t), 'team lists staff and open invitations');
  perform pg_temp.expect_error(format('select public.invite_event_staff(%L, %L)', v_event, 'bob@example.com'), 'already on this event');
  perform pg_temp.assert_true((select count(*) = 1 from public.attendance_actions), 'organiser reads the audit log');
  perform public.undo_check_in(v_guest, 1, gen_random_uuid());
  v_outcome := public.check_in_ticket(v_event, 'T1', gen_random_uuid(), 'manual', now() - interval '1 hour');
  perform pg_temp.assert_true(v_outcome->>'status' = 'checked_in', 'organiser reconciles a past admission');
  perform public.revoke_event_invite(v_carol_invite);
  perform public.remove_event_staff(v_event, v_bob);
  perform pg_temp.assert_true((select count(*) = 0 from public.list_event_team(v_event)), 'team emptied');

  perform set_config('request.jwt.claim.sub', v_bob::text, true);
  perform pg_temp.assert_true((select count(*) = 1 and bool_and(e.id = v_bob_event) from public.list_events() e), 'removed staff lose access');
  perform pg_temp.expect_error(format('select public.check_in_ticket(%L, %L, %L, %L)', v_event, 'T2', gen_random_uuid(), 'qr'), 'Event access denied');

  -- A removed person can be invited again; deleting the event clears its invitations.
  perform set_config('request.jwt.claim.sub', v_alice::text, true);
  perform public.invite_event_staff(v_event, 'bob@example.com');
  perform public.delete_event(v_event);
  reset role;
  perform pg_temp.assert_true(not exists(select 1 from public.event_invites i where i.event_id = v_event), 'invitations removed with the event');

  -- No profile setting grants access to other people's events: there is no administrator role.
  insert into public.staff_profiles(user_id, active) values(v_alice, true);
  perform set_config('request.jwt.claim.sub', v_alice::text, true);
  set local role authenticated;
  perform pg_temp.assert_true(not exists(select 1 from public.list_events() e where e.id = v_bob_event), 'a profile row grants no extra access');
  perform pg_temp.assert_true((select count(*) = 1 from public.staff_profiles), 'accounts read only their own profile');
  reset role;

  -- An account can still be disabled.
  insert into public.staff_profiles(user_id, active) values(v_bob, false);
  perform set_config('request.jwt.claim.sub', v_bob::text, true);
  set local role authenticated;
  perform pg_temp.assert_true((select count(*) = 0 from public.list_events()), 'disabled account sees nothing');
  perform pg_temp.expect_error(format('select public.import_event(%L, current_date, %L, null, %L, %L)', 'Nope', 'UTC', '[{"name":"G","ticket_code":"T"}]', gen_random_uuid()), 'active account');
  perform pg_temp.expect_error(format('select public.delete_event(%L)', v_bob_event), 'Active account required');
  reset role;

  -- Invitations are reachable only through the functions, and never anonymously.
  perform pg_temp.assert_true(not has_table_privilege('authenticated', 'public.event_invites', 'select')
    and not has_table_privilege('anon', 'public.event_invites', 'select'), 'no direct access to invitations');
  foreach v_fn in array array['invite_event_staff(uuid,text)', 'revoke_event_invite(uuid)', 'remove_event_staff(uuid,uuid)',
    'list_event_team(uuid)', 'list_my_invites()', 'accept_event_invite(uuid)', 'decline_event_invite(uuid)', 'list_events()'] loop
    perform pg_temp.assert_true(not has_function_privilege('anon', 'public.' || v_fn, 'execute'), 'anonymous execution denied: ' || v_fn);
    perform pg_temp.assert_true(has_function_privilege('authenticated', 'public.' || v_fn, 'execute'), 'signed-in execution allowed: ' || v_fn);
  end loop;
  raise notice 'Self-service accounts and invitation database checks passed';
end;
$$;

rollback;
