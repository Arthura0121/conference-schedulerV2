-- DEVELOPMENT REVIEW ONLY. Do not execute against production.
-- Requires a disposable clone and concurrency/permission/regression tests.
-- The legacy booking PK (one per slot) is intentionally preserved.
begin;
alter table public.bookings add column reservation_active boolean not null default true;
update public.bookings b set reservation_active=(s.end_at>now()) from public.slots s where s.id=b.slot_id;
alter table public.bookings drop constraint bookings_student_key;
create unique index bookings_one_active_student on public.bookings(student) where reservation_active;
create index bookings_student_history_idx on public.bookings(student);

-- Lazily retire past bookings when a new one is created. No history is deleted.
-- The partial unique index is the final concurrency guard.
create function public.v5_booking_activity_guard() returns trigger
language plpgsql set search_path=public,pg_temp as $$
declare t timestamptz; old_t timestamptz;
begin
 if tg_op='UPDATE' then
  if new.slot_id is not distinct from old.slot_id and new.student is not distinct from old.student then return new; end if;
  select end_at into old_t from slots where id=old.slot_id;
  if old_t<=now() then raise exception 'past'; end if;
 end if;
 select end_at into t from slots where id=new.slot_id for share;
 if not found or t<=now() then raise exception 'past'; end if;
 update bookings b set reservation_active=false from slots s
 where s.id=b.slot_id and b.student=new.student and b.reservation_active
 and s.end_at<=now() and b.slot_id is distinct from new.slot_id;
 new.reservation_active:=true;
 return new;
end $$;
revoke all on function public.v5_booking_activity_guard() from public,anon,authenticated;
create trigger v5_booking_activity_guard before insert or update of student,slot_id on public.bookings
for each row execute function public.v5_booking_activity_guard();

-- Prevent time edits from resurrecting historical bookings or moving a booked
-- appointment into the past. Teacher UX must explain this restriction.
create function public.v5_booked_slot_time_guard() returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
 if (new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at)
 and (old.end_at<=now() or new.start_at<=now())
 and exists(select 1 from bookings where slot_id=old.id) then raise exception 'past'; end if;
 return new;
end $$;
revoke all on function public.v5_booked_slot_time_guard() from public,anon,authenticated;
create trigger v5_booked_slot_time_guard before update of start_at,end_at on public.slots
for each row execute function public.v5_booked_slot_time_guard();

create or replace function public.hold_slot(p_slot uuid)
returns timestamptz
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare s slots; e timestamptz; u uuid:=auth.uid();
begin
 if u is null then raise exception 'not_signed_in'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text, 50501));
 if is_locked() then raise exception 'locked'; end if;
 delete from holds where expires_at<=now();
 select * into s from slots where id=p_slot for update;
 if not found or not s.available or s.draft then raise exception 'unavailable'; end if;
 if s.start_at<=now() then raise exception 'past'; end if;
 if exists(select 1 from bookings b join slots s2 on s2.id=b.slot_id where b.student=u and s2.end_at>now()) then raise exception 'already_booked'; end if;
 if exists(select 1 from bookings where slot_id=p_slot) then raise exception 'taken'; end if;
 delete from holds where student=u and slot_id<>p_slot;
 select expires_at into e from holds where slot_id=p_slot and student=u;
 if found then return e; end if;
 if exists(select 1 from holds where slot_id=p_slot) then raise exception 'taken'; end if;
 insert into holds(slot_id,student,expires_at)
 values(p_slot,u,now()+interval '20 seconds') returning expires_at into e;
 return e;
end $$;

create or replace function confirm_booking(p_slot uuid,p_name text,p_assignment text,p_show_name boolean default false) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare s slots; u uuid:=auth.uid(); c text;
begin
 if u is null then raise exception 'not_signed_in'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text, 50501));
 if is_locked() then raise exception 'locked'; end if;
 if char_length(btrim(coalesce(p_name,'')))=0 or char_length(btrim(coalesce(p_assignment,'')))=0 then raise exception 'invalid_input'; end if;
 select * into s from slots where id=p_slot for update;
 if not found or not s.available or s.draft then raise exception 'unavailable'; end if;
 if s.start_at<=now() then raise exception 'past'; end if;
 if not exists(select 1 from holds where slot_id=p_slot and student=u and expires_at>now()) then raise exception 'hold_expired'; end if;
 if exists(select 1 from bookings b join slots s2 on s2.id=b.slot_id where b.student=u and s2.end_at>now()) then raise exception 'already_booked'; end if;
 insert into bookings(slot_id,student,name,assignment,show_name) values(p_slot,u,btrim(p_name),btrim(p_assignment),coalesce(p_show_name,false));
 delete from holds where slot_id=p_slot;
exception
 when unique_violation then
  get stacked diagnostics c = constraint_name;
  if c='bookings_pkey' then raise exception 'taken'; else raise exception 'already_booked'; end if;
 when check_violation then raise exception 'invalid_input';
end $$;

create or replace function my_booking() returns table(slot_id uuid,start_at timestamptz,room text,period int,student_name text,assignment text,roster_consent boolean,roster_visible boolean)
language sql security definer set search_path=public,pg_temp as
$$ select b.slot_id,s.start_at,s.room,s.period,b.name,b.assignment,b.show_name,
    coalesce((select st.public_roster from settings st where st.id=1),false) and b.show_name and not b.name_hidden
   from bookings b join slots s on s.id=b.slot_id where b.student=auth.uid() and s.end_at>now() $$;

create or replace function set_my_roster_consent(p_show boolean) returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.uid() is null then raise exception 'not_signed_in'; end if;
 if p_show is null then raise exception 'invalid_input'; end if;
 update bookings b set show_name=p_show from slots s where s.id=b.slot_id and b.student=auth.uid() and (s.end_at>now() or not p_show);     -- allowed during lockdown on purpose: withdrawing consent must always work
 if not found then raise exception 'unavailable'; end if;
end $$;

create or replace function public.cancel_my_booking() returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare u uuid:=auth.uid(); t timestamptz; k uuid;
begin
 if u is null then raise exception 'not_signed_in'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text, 50501));
 if is_locked() then raise exception 'locked'; end if;
 select b.slot_id,s.start_at into k,t from bookings b join slots s on s.id=b.slot_id
 where b.student=u and s.end_at>now() for update of b,s;
 if not found then return; end if;
 if t<now()+interval '24 hours' then raise exception 'too_late'; end if;
 delete from bookings where student=u and slot_id=k;
end $$;

-- Same ownership checks for guests and permanent accounts. Past means the
-- scheduled time has elapsed, not proof of attendance.
create function public.my_conference_history()
returns table(slot_id uuid,start_at timestamptz,end_at timestamptz,room text,period integer,assignment text)
language sql security definer set search_path=public,pg_temp as $$
 select b.slot_id,s.start_at,s.end_at,s.room,s.period,b.assignment
 from bookings b join slots s on s.id=b.slot_id
 where auth.uid() is not null and b.student=auth.uid() and s.end_at<=now()
 order by s.end_at desc,b.slot_id
$$;
revoke all on function public.my_conference_history() from public,anon,authenticated;
grant execute on function public.my_conference_history() to authenticated;
commit;
