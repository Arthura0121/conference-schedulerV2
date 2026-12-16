-- Upgrade in place. A completed slot and its booking remain linked permanently.
begin;
set local lock_timeout = '5s';
-- Lock schedule changes before taking the bookings lock (the normal write order).
lock table public.slots in share row exclusive mode;
alter table public.bookings add column reservation_active boolean not null default true;
update public.bookings b set reservation_active = false
from public.slots s where s.id = b.slot_id and s.end_at <= clock_timestamp();
alter table public.bookings drop constraint bookings_student_key;
create unique index bookings_one_active_student on public.bookings(student) where reservation_active;
create index bookings_student_history_idx on public.bookings(student);

-- The marker is retired lazily. Read APIs always use the actual slot end.
-- The unique index is the final guard even if two writers pass an earlier check.
create function v5_booking_activity_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare target_start timestamptz; source_start timestamptz;
begin
 if tg_op <> 'INSERT' then
  if new.student is distinct from old.student then raise exception 'invalid_input'; end if;
  if new.slot_id = old.slot_id then return new; end if;
  select start_at into source_start from slots where id = old.slot_id;
  if source_start <= clock_timestamp() then raise exception 'booking_started'; end if;
 end if;
 select start_at into target_start from slots where id = new.slot_id for share;
 if not found or target_start <= clock_timestamp() then raise exception 'past'; end if;
 if tg_op = 'INSERT' then
  update bookings b set reservation_active = false from slots s
  where s.id = b.slot_id and b.student = new.student and b.reservation_active
    and s.end_at <= clock_timestamp();
  new.reservation_active := true;
 end if;
 return new;
end $$;
revoke all on function v5_booking_activity_guard() from public, anon, authenticated;
create trigger v5_booking_activity_guard before insert or update of slot_id, student on bookings
for each row execute function v5_booking_activity_guard();

-- With a booked slot locked, schedule edits cannot rewrite history or cause a
-- previously retired booking to become active again.
create function v5_booked_slot_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
 if (new.slot_date, new.period, new.start_at, new.end_at, new.room)
      is distinct from (old.slot_date, old.period, old.start_at, old.end_at, old.room)
    and (old.start_at <= clock_timestamp() or new.start_at <= clock_timestamp())
    and exists (select 1 from bookings where slot_id = old.id) then
  raise exception 'booking_started';
 end if;
 return new;
end $$;
revoke all on function v5_booked_slot_guard() from public, anon, authenticated;
create trigger v5_booked_slot_guard before update of slot_date, period, start_at, end_at, room on slots
for each row execute function v5_booked_slot_guard();

create or replace function hold_slot(p_slot uuid) returns timestamptz
language plpgsql security definer set search_path = public, pg_temp as $$
declare s slots; e timestamptz; t timestamptz; u uuid := auth.uid();
begin
 if u is null then raise exception 'not_signed_in'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text, 50501));
 if is_locked() then raise exception 'locked'; end if;
 -- Lock both this tab's target and any holds it may replace, in slot order.
 perform 1 from slots x where x.id = p_slot or x.id in (select h.slot_id from holds h where h.student = u)
 order by x.id for update of x;
 select * into s from slots where id = p_slot;
 if not found or not s.available or s.draft then raise exception 'unavailable'; end if;
 t := clock_timestamp();
 if s.start_at <= t then raise exception 'past'; end if;
 if exists (select 1 from bookings b join slots x on x.id = b.slot_id where b.student = u and x.end_at > t) then
  raise exception 'already_booked';
 end if;
 if exists (select 1 from bookings where slot_id = p_slot) then raise exception 'taken'; end if;
 delete from holds where slot_id = p_slot and expires_at <= t;
 select expires_at into e from holds where slot_id = p_slot and student = u;
 if found then return e; end if;
 if exists (select 1 from holds where slot_id = p_slot) then raise exception 'taken'; end if;
 delete from holds where student = u and slot_id <> p_slot;
 insert into holds(slot_id, student, expires_at)
 values (p_slot, u, t + interval '20 seconds') returning expires_at into e;
 return e;
end $$;

create or replace function confirm_booking(p_slot uuid, p_name text, p_assignment text, p_show_name boolean default false)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare s slots; u uuid := auth.uid(); c text; t timestamptz;
begin
 if u is null then raise exception 'not_signed_in'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text, 50501));
 if is_locked() then raise exception 'locked'; end if;
 if char_length(btrim(coalesce(p_name, ''))) not between 1 and 80
    or char_length(btrim(coalesce(p_assignment, ''))) not between 1 and 200 then
  raise exception 'invalid_input';
 end if;
 select * into s from slots where id = p_slot for update;
 if not found or not s.available or s.draft then raise exception 'unavailable'; end if;
 t := clock_timestamp();
 if s.start_at <= t then raise exception 'past'; end if;
 if exists (select 1 from bookings where slot_id = p_slot) then raise exception 'taken'; end if;
 if exists (select 1 from bookings b join slots x on x.id = b.slot_id where b.student = u and x.end_at > t) then
  raise exception 'already_booked';
 end if;
 if not exists (select 1 from holds where slot_id = p_slot and student = u and expires_at > t) then
  raise exception 'hold_expired';
 end if;
 insert into bookings(slot_id, student, name, assignment, show_name)
 values (p_slot, u, btrim(p_name), btrim(p_assignment), coalesce(p_show_name, false));
 delete from holds where slot_id = p_slot;
exception when unique_violation then
 get stacked diagnostics c = constraint_name;
 if c = 'bookings_pkey' then raise exception 'taken'; end if;
 if c = 'bookings_one_active_student' then raise exception 'already_booked'; end if;
 raise;
end $$;

create or replace function release_my_hold() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := auth.uid();
begin
 if u is null then return; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text, 50501));
 delete from holds where student = u;
end $$;

create function release_my_slot_hold(p_slot uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := auth.uid();
begin
 if u is null then return; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text, 50501));
 delete from holds where student = u and slot_id = p_slot;
end $$;

drop function my_booking();
create function my_booking() returns table(slot_id uuid, start_at timestamptz, room text, period int,
 student_name text, assignment text, roster_consent boolean, roster_visible boolean, end_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
 select b.slot_id, s.start_at, s.room, s.period, b.name, b.assignment, b.show_name,
   st.public_roster and b.show_name and not b.name_hidden and s.start_at > statement_timestamp()
     and not s.draft and not is_locked(), s.end_at
 from bookings b join slots s on s.id = b.slot_id join settings st on st.id = 1
 where b.student = auth.uid() and s.end_at > statement_timestamp()
$$;

create or replace function set_my_roster_consent(p_show boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := auth.uid();
begin
 if u is null then raise exception 'not_signed_in'; end if;
 if p_show is null then raise exception 'invalid_input'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text, 50501));
 -- Withdrawal remains available even after a conference or during lockdown.
 update bookings b set show_name = p_show from slots s
 where s.id = b.slot_id and b.student = u and (not p_show or s.end_at > clock_timestamp());
 if not found then raise exception 'unavailable'; end if;
end $$;

create function cancel_my_reservation(p_slot uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := auth.uid(); s slots; t timestamptz;
begin
 if u is null then raise exception 'not_signed_in'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text, 50501));
 if is_locked() then raise exception 'locked'; end if;
 select * into s from slots where id = p_slot for update;
 if not found or not exists (select 1 from bookings b where b.slot_id = p_slot and b.student = u) then
  raise exception 'unavailable';
 end if;
 t := clock_timestamp();
 if s.end_at <= t then raise exception 'past'; end if;
 if s.start_at < t + interval '24 hours' then raise exception 'too_late'; end if;
 delete from bookings where student = u and slot_id = p_slot;
end $$;

create or replace function cancel_my_booking() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := auth.uid(); k uuid;
begin
 if u is null then raise exception 'not_signed_in'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text, 50501));
 if is_locked() then raise exception 'locked'; end if;
 select b.slot_id into k from bookings b join slots s on s.id = b.slot_id
 where b.student = u and s.end_at > clock_timestamp();
 if found then perform cancel_my_reservation(k); end if;
end $$;

-- Keyset pagination keeps history accessible beyond the Data API row limit.
create function my_conference_history(p_before_end timestamptz default null, p_before_slot uuid default null)
returns table(slot_id uuid, start_at timestamptz, end_at timestamptz, room text, period int, assignment text)
language sql stable security definer set search_path = public, pg_temp as $$
 select b.slot_id, s.start_at, s.end_at, s.room, s.period, b.assignment
 from bookings b join slots s on s.id = b.slot_id
 where b.student = auth.uid() and s.end_at <= statement_timestamp()
   and ((p_before_end is null and p_before_slot is null)
        or (s.end_at, b.slot_id) < (p_before_end, p_before_slot))
 order by s.end_at desc, b.slot_id desc
 limit 26
$$;

create or replace function admin_cancel(p_slot uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare t timestamptz;
begin
 perform require_admin();
 select s.start_at into t from slots s where s.id = p_slot for update;
 if not found then raise exception 'unavailable'; end if;
 if t <= clock_timestamp() and exists (select 1 from bookings where slot_id = p_slot) then
  raise exception 'booking_started';
 end if;
 delete from bookings where slot_id = p_slot;
 delete from holds where slot_id = p_slot;
 perform log_event('cancel', p_slot::text);
end $$;

drop function admin_bookings();
create function admin_bookings() returns table(slot_id uuid, student_name text, assignment text,
 start_at timestamptz, room text, period int, slot_date date, dup boolean, created_at timestamptz,
 roster_consent boolean, name_hidden boolean, public_visible boolean, end_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
 perform require_admin();
 return query
 with active_names as (
  select lower(btrim(b.name)) as name_key
  from bookings b join slots s on s.id = b.slot_id
  where s.end_at > statement_timestamp()
  group by lower(btrim(b.name)) having count(*) > 1
 )
 select b.slot_id, b.name, b.assignment, s.start_at, s.room, s.period, s.slot_date,
   s.end_at > statement_timestamp() and a.name_key is not null, b.created_at, b.show_name, b.name_hidden,
   st.public_roster and b.show_name and not b.name_hidden and s.start_at > statement_timestamp()
     and not s.draft and not is_locked(), s.end_at
 from bookings b join slots s on s.id = b.slot_id join settings st on st.id = 1
 left join active_names a on a.name_key = lower(btrim(b.name))
 order by s.start_at, b.slot_id;
end $$;

revoke all on function my_booking(), admin_bookings(), release_my_slot_hold(uuid),
 cancel_my_reservation(uuid), my_conference_history(timestamptz, uuid) from public, anon, authenticated;
grant execute on function my_booking(), admin_bookings(), release_my_slot_hold(uuid),
 cancel_my_reservation(uuid), my_conference_history(timestamptz, uuid) to authenticated, service_role;
commit;
