import {useCallback, useEffect, useRef, useState} from 'react'
import {sb, call, googleAccountsEnabled, signOutStudent, startStudentOAuth} from '../sb.js'
import {Button, Sheet} from '../components/ui.jsx'
import {dateLabel, hm12, ymd} from '../lib.js'
import {conferencePage} from './accountAuth.js'

async function session() {
  const {data, error} = await sb.auth.getSession()
  if (error || !data.session) throw new Error('session_unavailable')
  return data.session
}

async function checkIdentity(id) {
  if ((await session()).user.id !== id) throw new Error('session_changed')
}

async function historyPage(cursor) {
  const rows = await call('my_conference_history', {
    p_before_end: cursor?.end_at ?? null, p_before_slot: cursor?.slot_id ?? null
  })
  return conferencePage(rows)
}

async function snapshot() {
  const current = await session()
  const [staff, active, history] = await Promise.all([call('admin_check'), call('my_booking'), historyPage()])
  await checkIdentity(current.user.id)
  return {session: current, staff, active, past: history.items, hasMore: history.hasMore}
}

function ConferenceItem({item, tz, past}) {
  const started = Date.parse(item.start_at) <= Date.now()
  const date = past
    ? new Intl.DateTimeFormat('en-US', {timeZone:tz, year:'numeric', month:'long', day:'numeric'}).format(new Date(item.start_at))
    : dateLabel(ymd(item.start_at, tz))
  return <article className="card student-account-item">
    <div className="student-account-item-heading">
      <strong>{date}</strong>
      <span className="pill">{past ? 'Past' : started ? 'In progress' : 'Reserved'}</span>
    </div>
    <p>{hm12(item.start_at, tz)} · Period {item.period} · Room {item.room}</p>
    {item.assignment && <p className="small student-account-assignment">{item.assignment}</p>}
  </article>
}

export default function AccountSheet({tz, onClose, bookingKey}) {
  const [state, setState] = useState(null)
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const mounted = useRef(false)
  const action = useRef(false)
  const refreshId = useRef(0)

  const refresh = useCallback(async () => {
    const id = ++refreshId.current
    setError('')
    try {
      const result = await snapshot()
      if (mounted.current && id === refreshId.current) setState(result)
    } catch {
      if (mounted.current && id === refreshId.current) {
        setState(null)
        setError('Could not load your conferences. Please try again.')
      }
    }
  }, [])
  useEffect(() => {
    mounted.current = true
    refresh()
    return () => { mounted.current = false; refreshId.current++ }
  }, [refresh, bookingKey])

  const run = async (work, message) => {
    if (action.current) return
    action.current = true
    setWorking(true)
    setError('')
    try { await work() }
    catch { if (mounted.current) setError(message) }
    finally {
      action.current = false
      if (mounted.current) setWorking(false)
    }
  }

  const google = mode => run(async () => {
    const fresh = await snapshot()
    if (!mounted.current) return
    if (fresh.staff || fresh.session.user.id !== state?.session.user.id) throw new Error('session_changed')
    await startStudentOAuth({
      session: fresh.session, mode, hasGuestRecords: fresh.active.length > 0 || fresh.past.length > 0
    })
  }, 'Could not start Google sign-in. Try again or continue booking as a guest.')

  const signOut = () => run(async () => {
    const current = await session()
    if (!mounted.current) return
    if (current.user.is_anonymous !== false || current.user.id !== state?.session.user.id) {
      throw new Error('session_changed')
    }
    await signOutStudent()
  }, 'Could not sign out. Please try again.')

  const more = () => run(async () => {
    const id = refreshId.current
    const next = await historyPage(state.past.at(-1))
    await checkIdentity(state.session.user.id)
    if (!mounted.current || id !== refreshId.current) return
    setState({...state, past: [...state.past, ...next.items], hasMore: next.hasMore})
  }, 'Could not load more conferences. Please try again.')

  const guest = state?.session.user.is_anonymous === true
  const hasRecords = state && (state.active.length > 0 || state.past.length > 0)
  return <Sheet label="My conferences and account" title="My conferences and account" onClose={onClose}>
    <div className="stack student-account">
      {error && <div role="alert" className="banner bad">{error}</div>}
      {!state ? (error ? <Button onClick={refresh}>Try again</Button> : <p role="status">Loading your conferences…</p>)
        : state.staff ? <section className="card stack">
          <h3>Teacher session</h3>
          <a href="#admin" onClick={onClose}>Open teacher portal</a>
          <Button disabled={working} onClick={signOut}>Switch to guest booking</Button>
        </section> : <>
          <section className="card stack student-account-profile" aria-label="Account">
            <h3>{guest ? 'Guest session' : 'Student account'}</h3>
            {guest ? <p>Your guest conferences are saved to this browser. Keep its site data to retain access.</p>
              : <p className="student-account-assignment">{state.session.user.email || 'Signed in'} · Your history is available on other devices.</p>}
            {guest && googleAccountsEnabled && <>
              <Button variant="primary" disabled={working} onClick={() => google('link')}>Connect a Google account</Button>
              <p className="small">Connect Google to keep these reservations and access them on other devices.</p>
              {hasRecords ? <p className="small">If your Google account already has a scheduler profile, ask your teacher for help before switching.</p>
                : <Button disabled={working} onClick={() => google('login')}>Sign in to an existing Google account</Button>}
            </>}
            {!guest && <Button disabled={working} onClick={signOut}>Sign out on this device</Button>}
          </section>
          <div className="stack student-account-conferences">
            <section className="stack" aria-label="Current reservation">
              <h3>Current reservation</h3>
              {state.active.length ? state.active.map(item => <ConferenceItem key={item.slot_id} item={item} tz={tz} />)
                : <p className="small">You have no active reservation.</p>}
            </section>
            <section className="stack" aria-label="Past conferences">
              <h3>Past conferences</h3>
              {state.past.length ? state.past.map(item => <ConferenceItem key={item.slot_id} item={item} tz={tz} past />)
                : <p className="small">No past conferences yet.</p>}
              {state.hasMore && <Button disabled={working} onClick={more}>Load more conferences</Button>}
            </section>
          </div>
        </>}
    </div>
  </Sheet>
}
