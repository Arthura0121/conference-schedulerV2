-- Run ONLY on an empty disposable Supabase database after the v5 reservation history migration.
-- All test data rolls back. Never run against the live schedule.
begin;
do $$ begin
 if exists(select 1 from public.slots) or exists(select 1 from public.bookings) or exists(select 1 from public.holds) then
   raise exception 'Use an empty disposable database';
 end if;
 if to_regprocedure('public.my_conference_history(timestamptz,uuid)') is null then raise exception 'Apply the v5 migration first'; end if;
end $$;
insert into public.admins(user_id) values ('52000000-0000-0000-0000-000000000001');
update public.settings set locked=false,lock_from=null,lock_until=null,edit_lock_until=null,auto_lock_on_edit=false where id=1;
create function pg_temp.assert_v5(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'FAILED: %',msg; end if; end $$;
create function pg_temp.v5_as_user(u uuid,q text) returns text language plpgsql as $$
declare r text:='';
begin
 perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
 perform set_config('request.jwt.claim.sub',u::text,true);
 execute 'set local role authenticated';
 begin execute q; exception when others then r:=sqlerrm; end;
 execute 'reset role'; return r;
end $$;
create function pg_temp.v5_count(u uuid,q text) returns bigint language plpgsql as $$
declare n bigint;
begin
 perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
 perform set_config('request.jwt.claim.sub',u::text,true);
 execute 'set local role authenticated'; execute q into n; execute 'reset role'; return n;
end $$;
-- Create a historical fixture as if it existed before migration. The normal
-- insert guard correctly disallows new reservations for historical slots.
insert into public.slots(id,slot_date,period,start_at,end_at,room) values
 ('50000000-0000-0000-0000-000000000001',current_date-1,1,now()-interval '1 day',now()-interval '23 hours','V5-A'),
 ('50000000-0000-0000-0000-000000000002',current_date+3,2,now()+interval '3 days',now()+interval '3 days 10 minutes','V5-A'),
 ('50000000-0000-0000-0000-000000000003',current_date+4,3,now()+interval '4 days',now()+interval '4 days 10 minutes','V5-A'),
 ('50000000-0000-0000-0000-000000000004',current_date,4,now()-interval '5 minutes',now()+interval '5 minutes','V5-B'),
 ('50000000-0000-0000-0000-000000000005',current_date+6,3,now()+interval '6 days',now()+interval '6 days 10 minutes','V5-A');
alter table public.bookings disable trigger v5_booking_activity_guard;
insert into public.bookings(slot_id,student,name,assignment,reservation_active) values
 ('50000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000001','Fixture A','Past assignment',false),
 ('50000000-0000-0000-0000-000000000004','51000000-0000-0000-0000-000000000002','Fixture B','Current assignment',true);
insert into public.slots(slot_date,period,start_at,end_at,room)
select current_date-2,1,now()-interval '2 days'-i*interval '1 minute', now()-interval '1 day','History room'
from generate_series(1, 27) i;
insert into public.bookings(slot_id,student,name,assignment,reservation_active)
select id,'51000000-0000-0000-0000-000000000004','Fixture D','History ' || row_number() over (),false
from public.slots where room='History room';
alter table public.bookings enable trigger v5_booking_activity_guard;
do $$
declare a uuid:='51000000-0000-0000-0000-000000000001'; b uuid:='51000000-0000-0000-0000-000000000002'; c uuid:='51000000-0000-0000-0000-000000000003';
 d uuid:='51000000-0000-0000-0000-000000000004'; staff uuid:='52000000-0000-0000-0000-000000000001';
 ancient uuid:='50000000-0000-0000-0000-000000000001'; in_progress uuid:='50000000-0000-0000-0000-000000000004';
 move_destination uuid:='50000000-0000-0000-0000-000000000005'; historical_cursor uuid;
 k2 uuid:='50000000-0000-0000-0000-000000000002'; k3 uuid:='50000000-0000-0000-0000-000000000003';
begin
 perform pg_temp.assert_v5(pg_temp.v5_count(a,'select count(*) from my_booking()')=0,'past reservation is not active');
 perform pg_temp.assert_v5(pg_temp.v5_count(a,'select count(*) from my_conference_history()')=1,'past history retained');
 perform pg_temp.assert_v5(pg_temp.v5_count(b,'select count(*) from my_conference_history()')=0,'another user cannot see past history');
 perform pg_temp.assert_v5(pg_temp.v5_as_user(b,format('select hold_slot(%L)',k3))='already_booked','in-progress conference prevents second reservation');
 perform pg_temp.assert_v5(pg_temp.v5_as_user(a,format('select hold_slot(%L)',k2))='','returning guest can hold a new slot');
 perform pg_temp.assert_v5(pg_temp.v5_as_user(c,format('select hold_slot(%L)',k2))='taken','other student cannot take the hold');
 perform pg_temp.assert_v5(pg_temp.v5_as_user(a,format('select confirm_booking(%L,%L,%L,false)',k2,'Fixture A','New assignment'))='','returning student can confirm');
 perform pg_temp.assert_v5(pg_temp.v5_count(a,'select count(*) from my_booking()')=1,'one current reservation');
 perform pg_temp.assert_v5(pg_temp.v5_count(a,'select count(*) from my_conference_history()')=1,'old reservation preserved after new booking');
 perform pg_temp.assert_v5(pg_temp.v5_as_user(a,format('select hold_slot(%L)',k3))='already_booked','active reservation blocks additional booking');
 perform pg_temp.assert_v5(pg_temp.v5_as_user(a,'select cancel_my_booking()')='','eligible cancellation succeeds');
 perform pg_temp.assert_v5(pg_temp.v5_count(a,'select count(*) from my_booking()')=0,'active booking removed');
 perform pg_temp.assert_v5(pg_temp.v5_count(a,'select count(*) from my_conference_history()')=1,'cancellation preserves past booking');
 perform pg_temp.assert_v5(pg_temp.v5_as_user(a,format('select cancel_my_reservation(%L)',ancient))='past','student cannot cancel their historical booking');
 perform pg_temp.assert_v5(pg_temp.v5_as_user(c,format('select cancel_my_reservation(%L)',ancient))='unavailable','cancellation checks ownership');
 perform pg_temp.assert_v5(pg_temp.v5_as_user(staff,format('select admin_cancel(%L)',ancient))='booking_started','teacher cannot cancel a historical booking');
 perform pg_temp.assert_v5(pg_temp.v5_as_user(staff,format('select admin_move_booking(%L,%L)',in_progress,move_destination))='booking_started','teacher cannot move an in-progress booking');
 perform pg_temp.assert_v5(pg_temp.v5_as_user(staff,format('select admin_upsert_slot(%L,current_date+7,4,%L,%L,%L)',ancient,'09:00','09:20','History room 2'))='booking_started','teacher cannot rewrite the scheduled details of history');
 perform pg_temp.assert_v5(pg_temp.v5_as_user(b,'select set_my_roster_consent(false)')='','roster consent can be withdrawn in progress');
 perform pg_temp.assert_v5(pg_temp.v5_count(d,'select count(*) from my_conference_history()')=26,'history page is bounded and signals another page');
 select id into historical_cursor from public.slots where room='History room' order by id desc offset 24 limit 1;
 perform pg_temp.assert_v5(pg_temp.v5_count(d,format('select count(*) from my_conference_history(%L,%L)',now()-interval '1 day',historical_cursor))=2,'history cursor handles equal end times');
 perform pg_temp.assert_v5(not has_function_privilege('anon','public.my_conference_history(timestamptz,uuid)','execute'),'unauthenticated history RPC denied');
end $$;
select 'V5 reservation history and privacy assertions passed' as result;
rollback;
