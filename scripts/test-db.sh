#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

container="conference-v5-test-$$"
docker run --detach --rm --name "$container" --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_PASSWORD=local-disposable postgres:17-alpine >/dev/null
trap 'docker stop "$container" >/dev/null 2>&1 || true' EXIT

for _ in {1..60}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -q; then break; fi
  sleep 1
done
sql() { docker exec -i "$container" psql -X -q -v ON_ERROR_STOP=1 -U postgres; }

# Simulate Supabase roles and the Realtime interfaces needed by migration 003.
# The separate Auth/REST integration suite uses the actual Supabase services.
sql <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
 select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                 nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
create schema realtime;
create table realtime.messages(topic text, extension text, payload jsonb, event text, private boolean);
alter table realtime.messages enable row level security;
grant usage on schema realtime to authenticated;
grant select, insert on realtime.messages to authenticated;
create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$
 insert into realtime.messages(topic,extension,payload,event,private) values ($3,'broadcast',$1,$2,$4)
$$;
SQL

for migration in supabase/migrations/*.sql; do
  case "$migration" in
    *_v5_reservation_history.sql)
      sql <<'SQL'
create schema v5_upgrade_test;
insert into public.slots(id,slot_date,period,start_at,end_at,room) values
 ('50000000-0000-0000-0000-000000000011',current_date-1,1,now()-interval '1 day',now()-interval '23 hours','Upgrade past'),
 ('50000000-0000-0000-0000-000000000012',current_date+4,2,now()+interval '4 days',now()+interval '4 days 10 minutes','Upgrade next');
insert into public.bookings(slot_id,student,name,assignment,show_name,name_hidden) values
 ('50000000-0000-0000-0000-000000000011','51000000-0000-0000-0000-000000000011','Original past','Original assignment',true,true),
 ('50000000-0000-0000-0000-000000000012','51000000-0000-0000-0000-000000000012','Original next','Second original',true,false);
insert into public.holds values
 ('50000000-0000-0000-0000-000000000012','51000000-0000-0000-0000-000000000012',now()-interval '1 second');
create table v5_upgrade_test.before as select
 (select jsonb_agg(to_jsonb(b) order by b.slot_id) from public.bookings b) as bookings,
 (select jsonb_agg(to_jsonb(s) order by s.id) from public.slots s) as slots,
 (select jsonb_agg(to_jsonb(h) order by h.slot_id) from public.holds h) as holds,
 (select to_jsonb(s) from public.settings s where s.id=1) as settings;
SQL
      sql < "$migration"
      sql <<'SQL'
do $$
begin
 if exists (
  select 1 from v5_upgrade_test.before o
  where o.bookings is distinct from (select jsonb_agg(to_jsonb(b)-'reservation_active' order by b.slot_id) from public.bookings b)
     or o.slots is distinct from (select jsonb_agg(to_jsonb(s) order by s.id) from public.slots s)
     or o.holds is distinct from (select jsonb_agg(to_jsonb(h) order by h.slot_id) from public.holds h)
     or o.settings is distinct from (select to_jsonb(s) from public.settings s where s.id=1)
 ) then raise exception 'The upgrade changed existing production-shaped records'; end if;
 if (select count(*) from public.bookings where reservation_active) <> 1 or
    (select reservation_active from public.bookings where slot_id='50000000-0000-0000-0000-000000000011') then
  raise exception 'The upgrade did not classify the existing bookings correctly';
 end if;
end $$;
select 'In-place upgrade preserves booking, slot, hold and settings data' as result;
delete from public.bookings where slot_id::text like '50000000-%';
delete from public.slots where id::text like '50000000-%';
drop schema v5_upgrade_test cascade;
SQL
      ;;
    *) sql < "$migration" ;;
  esac
done

for test in db_tests db_tests_v240 lockdown_recurrence db_tests_v5_history; do
  sql < "supabase/tests/$test.sql"
done
node scripts/test-db-concurrency.mjs "$container"
