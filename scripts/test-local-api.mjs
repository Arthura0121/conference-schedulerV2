import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
import {createClient} from '@supabase/supabase-js'

const url = process.env.VITE_SUPABASE_URL
const key = process.env.VITE_SUPABASE_ANON_KEY
const elevated = process.env.LOCAL_SUPABASE_SERVICE_ROLE_KEY
assert.ok(url && key && elevated, 'Set the local URL, publishable key, and LOCAL_SUPABASE_SERVICE_ROLE_KEY')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname), 'Use only a disposable local Supabase stack')
const client = token => createClient(url, token, {auth: {autoRefreshToken: false, persistSession: false}})
const admin = client(elevated)
const users = [], slots = []
const result = async request => {
  const {data, error} = await request
  if (error) throw Error(error.message)
  return data
}
const rpc = (c, name, data) => result(c.rpc(name, data))

async function guest() {
  const c = client(key)
  const {session, user} = await result(c.auth.signInAnonymously())
  users.push(user.id)
  assert.equal(user.is_anonymous, true)
  return {c, session}
}
async function slot(offset, duration) {
  const start = new Date(Date.now()+offset)
  const end = new Date(+start+duration)
  const row = await result(admin.from('slots').insert({
    slot_date: start.toISOString().slice(0,10), period: 3,
    start_at: start.toISOString(), end_at: end.toISOString(), room: 'Local API ' + crypto.randomUUID()
  }).select('id, end_at').single())
  slots.push(row.id)
  return row
}
const hold = (c, id) => rpc(c, 'hold_slot', {p_slot: id})
const confirm = (c, id, assignment = 'Earlier draft') =>
  rpc(c, 'confirm_booking', {p_slot:id, p_name:'Local Student', p_assignment:assignment, p_show_name:false})

try {
  const [{c: a, session}, {c: b}, {c: other}] = await Promise.all([guest(), guest(), guest()])
  const noAuth = client(key)
  await assert.rejects(rpc(noAuth, 'my_conference_history'), /permission denied/)
  await assert.rejects(rpc(a, 'admin_bookings'), /forbidden/)
  await assert.rejects(result(b.from('bookings').select('student')), /permission denied/)

  const quick = await slot(5500, 2500)
  const expiry = Date.parse(await hold(a, quick.id))
  assert.ok(expiry - Date.now() > 18000 && expiry - Date.now() <= 20500)
  await confirm(a, quick.id)

  const restored = client(key)
  await result(restored.auth.setSession({access_token: session.access_token, refresh_token: session.refresh_token}))
  assert.equal((await rpc(restored, 'my_booking'))[0].slot_id, quick.id)
  assert.deepEqual(await rpc(b, 'my_booking'), [])
  await sleep(Math.max(0, Date.parse(quick.end_at)-Date.now()+150))
  assert.deepEqual(await rpc(restored, 'my_booking'), [])
  const [past] = await rpc(restored, 'my_conference_history')
  assert.equal(past.slot_id, quick.id)
  assert.equal(past.assignment, 'Earlier draft')
  assert.deepEqual(await rpc(other, 'my_conference_history'), [])

  const nextDay = 4 * 86400000
  const [next, alternate] = await Promise.all([slot(nextDay, 600000), slot(nextDay, 600000)])
  await hold(a, next.id)
  await confirm(a, next.id, 'Second draft')
  assert.equal((await rpc(a, 'my_conference_history')).length, 1)
  await assert.rejects(hold(a, alternate.id), /already_booked/)
  await assert.rejects(rpc(b, 'cancel_my_reservation', {p_slot:next.id}), /unavailable/)
  await rpc(a, 'cancel_my_reservation', {p_slot:next.id})
  assert.deepEqual(await rpc(a, 'my_booking'), [])
  assert.equal((await rpc(a, 'my_conference_history')).length, 1)

  const race = await Promise.allSettled([hold(a, alternate.id), hold(b, alternate.id), hold(other, alternate.id)])
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 1)
  assert.deepEqual(race.filter(r => r.status === 'rejected').map(r => r.reason.message), ['taken', 'taken'])
  console.log('Local Supabase Auth and REST checks passed for guest recovery, expiry, history, ownership, cancellation, and a concurrent hold.')
} finally {
  if (slots.length) {
    await result(admin.from('bookings').delete().in('slot_id', slots))
    await result(admin.from('slots').delete().in('id', slots))
  }
  for (const user of users) await result(admin.auth.admin.deleteUser(user))
}
