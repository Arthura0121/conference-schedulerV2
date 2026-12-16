-- Run ONLY on an empty disposable Supabase database after the v5 REVIEW SQL.
-- All test data rolls back. Never run against the live schedule.
begin;
do $$ begin
 if exists(select 1 from public.slots) or exists(select 1 from public.bookings) or exists(select 1 from public.holds) then
   raise exception 'Use an empty disposable database';
 end if;
 if to_regprocedure('public.my_conference_history()') is null then raise exception 'Apply the v5 review SQL first'; end if;
end $$;
update public.settings set locked=false,lock_from=null,lock_until=null,edit_lock_until=null,auto_lock_on_edit=false;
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
 ('50000000-0000-0000-0000-000000000004',current_date,4,now()-interval '5 minutes',now()+interval '5 minutes','V5-B');
alter table public.bookings disable trigger v5_booking_activity_guard;
insert into public.bookings(slot_id,student,name,assignment,reservation_active) values
 ('50000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000001','Fixture A','Past assignment',false),
 ('50000000-0000-0000-0000-000000000004','51000000-0000-0000-0000-000000000002','Fixture B','Current assignment',true);
alter table public.bookings enable trigger v5_booking_activity_guard;
do $$
declare a uuid:='51000000-0000-0000-0000-000000000001'; b uuid:='51000000-0000-0000-0000-000000000002'; c uuid:='51000000-0000-0000-0000-000000000003';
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
 perform pg_temp.assert_v5(not has_function_privilege('anon','public.my_conference_history()','execute'),'unauthenticated history RPC denied');
end $$;
select 'V5 sequential regression assertions passed; concurrency tests still required' as result;
rollback;
