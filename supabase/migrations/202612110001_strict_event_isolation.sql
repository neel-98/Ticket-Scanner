begin;

-- Strict event isolation: an event is visible only to its creator and the staff they invited.
-- Removes the legacy "organiser" administrator role, which could see and manage every event.
-- staff_profiles keeps a single job: setting active = false disables an account everywhere.

create or replace function private.can_manage(p_event_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_active_user()
    and exists(select 1 from public.events e where e.id = p_event_id and e.created_by = auth.uid());
$$;

-- Each account may read only its own profile row.
drop policy profile_read on public.staff_profiles;
create policy profile_read on public.staff_profiles for select to authenticated using (user_id = auth.uid());

drop function private.is_organiser();
alter table public.staff_profiles drop column role;
comment on table public.staff_profiles is 'Optional per-account switch. A row with active = false disables that account; no row means active.';

commit;
