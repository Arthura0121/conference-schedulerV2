import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

const exec = promisify(execFile)
const container = process.argv[2]
assert.match(container ?? '', /^conference-v5-test-\d+$/, 'Use the disposable database created by test-db.sh')
const psql = async sql => {
  const {stdout} = await exec('docker', [
    'exec', container, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-c', sql
  ])
  return stdout.trim()
}
const asUser = (student, sql) => psql(
  `set role authenticated; set request.jwt.claim.sub = '${student}'; ${sql}`
)
const code = result => result.status === 'fulfilled'
  ? 'ok'
  : result.reason.stderr.match(/ERROR:\s+([^\n]+)/)?.[1] ?? result.reason.message
const confirm = slot => `select confirm_booking('${slot}','Race Student','Draft',false)`
const slot = n => `53000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const user = n => `54000000-0000-0000-0000-${String(n).padStart(12, '0')}`

await psql(`
 insert into slots(id,slot_date,period,start_at,end_at,room)
 select uuid, current_date+4, 3, now()+interval '4 days', now()+interval '4 days 10 minutes', uuid::text
 from unnest(array[${[1, 2, 3, 4, 5].map(n => `'${slot(n)}'::uuid`).join(',')}]) uuid;
`)

const contenders = Array.from({length: 24}, (_, i) => user(i + 1))
const race = await Promise.allSettled(contenders.map(id => asUser(id, `select hold_slot('${slot(1)}')`)))
assert.equal(race.filter(result => code(result) === 'ok').length, 1)
assert.equal(race.filter(result => code(result) === 'taken').length, contenders.length - 1)
const winner = contenders[race.findIndex(result => result.status === 'fulfilled')]
await asUser(winner, confirm(slot(1)))
assert.equal(await psql(`select count(*) from bookings where slot_id='${slot(1)}'`), '1')
console.log('24 independent clients competing for one slot produce one booking')

const student = user(30)
// Simulate two outstanding holds left by earlier writers, then race confirmations.
await psql(`insert into holds values
 ('${slot(2)}','${student}',now()+interval '20 seconds'),
 ('${slot(3)}','${student}',now()+interval '20 seconds');`)
const sameIdentity = await Promise.allSettled([slot(2), slot(3)].map(id => asUser(student, confirm(id))))
assert.deepEqual(sameIdentity.map(code).sort(), ['already_booked', 'ok'])
assert.equal(await psql(`select count(*) from bookings where student='${student}'`), '1')
console.log('Two concurrent confirmations by one identity produce one active reservation')

const another = user(31)
const raw = await Promise.allSettled([slot(4), slot(5)].map(id =>
  psql(`insert into bookings(slot_id,student,name,assignment) values('${id}','${another}','Race Student','Draft')`)))
assert.equal(raw.filter(result => code(result) === 'ok').length, 1)
assert.match(code(raw.find(result => result.status === 'rejected')), /bookings_one_active_student/)
console.log('The database unique index also enforces the rule independently of the booking RPCs')
