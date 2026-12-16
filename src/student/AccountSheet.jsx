import {useCallback, useEffect, useRef, useState} from 'react'
import {sb, call} from '../sb.js'
import {Button, Sheet} from '../components/ui.jsx'
import {dateLabel, hm12, ymd} from '../lib.js'
import {beginStudentGoogleAuth} from './accountAuth.js'

export const studentAccountsEnabled = import.meta.env.VITE_STUDENT_ACCOUNTS === 'true'
export const googleAccountsEnabled = import.meta.env.VITE_STUDENT_GOOGLE === 'true'

async function snapshot() {
  const {data, error} = await sb.auth.getSession()
  if (error || !data.session) throw new Error('session_unavailable')
  const session = data.session
  const [staff, active, past] = await Promise.all([
    call('admin_check'), call('my_booking'), call('my_conference_history')
  ])
  const {data: current, error: currentError} = await sb.auth.getSession()
  if (currentError || current.session?.user.id !== session.user.id) throw new Error('session_changed')
  if (!Array.isArray(active) || !Array.isArray(past)) throw new Error('history_unavailable')
  return {session, staff: staff === true, active, past}
}

function ConferenceItem({item, tz, past}) {
  return <article className="card student-account-item">
    <div className="row"><strong>{dateLabel(ymd(item.start_at,tz))}</strong><span className="spacer"/><span className="pill">{past ? 'Past' : 'Reserved'}</span></div>
    <p>{hm12(item.start_at,tz)} · Period {item.period} · Room {item.room}</p>
    {item.assignment && <p className="small student-account-assignment">{item.assignment}</p>}
  </article>
}

export default function AccountSheet({tz, onClose}) {
  const [state,setState]=useState(null), [error,setError]=useState(''), [working,setWorking]=useState(false)
  const alive=useRef(false), action=useRef(false)
  const refresh=useCallback(async()=>{
    setError('')
    try {const result=await snapshot();if(alive.current)setState(result)}
    catch {if(alive.current){setState(null);setError('Could not load your conferences. Your reservations have not been changed. Please try again.')}}
  },[])
  useEffect(()=>{alive.current=true;refresh();return()=>{alive.current=false}},[refresh])
  const google=async(mode)=>{
    if(action.current || !googleAccountsEnabled) return
    action.current=true;setWorking(true);setError('')
    try {
      const fresh=await snapshot()
      if(!alive.current)return
      if(fresh.staff)throw new Error('staff_session')
      if(fresh.session.user.id!==state?.session.user.id)throw new Error('session_changed')
      // Release no holds and never sign out the anonymous session to start OAuth.
      // The caller opens this sheet only when no booking flow is in progress.
      await beginStudentGoogleAuth(sb.auth,{session:fresh.session,hasGuestRecords:fresh.active.length+fresh.past.length>0,mode,redirectTo:location.origin+location.pathname})
    } catch {
      if(alive.current)setError('Google sign-in could not be started. You can keep using this guest session. If your Google account already exists and you have guest reservations, contact your teacher before switching accounts.')
    } finally {action.current=false;if(alive.current)setWorking(false)}
  }
  const signOut=async()=>{
    if(action.current)return
    action.current=true;setWorking(true);setError('')
    try{
      const fresh=await snapshot()
      if(!alive.current)return
      if(fresh.staff || fresh.session.user.is_anonymous!==false || fresh.session.user.id!==state?.session.user.id)throw new Error('session_changed')
      const {error}=await sb.auth.signOut({scope:'local'})
      if(error)throw error
      try{sessionStorage.removeItem('student_name');sessionStorage.removeItem('student_assignment')}catch{}
      location.replace(location.origin+location.pathname)
    }catch{if(alive.current)setError('Could not sign out. Please try again.')}
    finally{action.current=false;if(alive.current)setWorking(false)}
  }
  const guest=state?.session.user.is_anonymous===true
  const permanent=state?.session.user.is_anonymous===false
  const empty=state && state.active.length===0 && state.past.length===0
  return <Sheet label="My conferences" title="My conferences" onClose={onClose}>
    <div className="stack student-account">
      {error && <div role="alert" className="banner bad">{error}</div>}
      {!state ? <>{!error?<p role="status">Loading your conferences…</p>:<Button onClick={refresh}>Try again</Button>}</> :
       state.staff ? <div className="card"><h3>Teacher session</h3><p>Manage teacher access in the teacher portal.</p><a href="#admin">Open teacher portal</a></div> : <>
        <section className="card stack" aria-label="Account">
          <div className="row"><h3>{guest?'Guest mode':permanent?'Signed in':'Account'}</h3><span className="spacer"/><span className="pill">{guest?'This browser':permanent?'Across devices':'Session'}</span></div>
          {guest ? <p>Your conferences are saved to this browser's guest session. Clearing browser data or changing devices can remove your access.</p> : permanent ? <p className="student-account-assignment">{state.session.user.email || 'Your account'} · Your history follows your account across devices.</p> : <p>Your account type could not be verified.</p>}
          {guest && googleAccountsEnabled && <>
            <Button variant="primary" disabled={working} onClick={()=>google('link')}>Connect Google account</Button>
            <p className="small">Connect your guest session to a new Google identity to keep its existing reservations. School restrictions may prevent sign-in; guest booking remains available.</p>
            {empty && <Button disabled={working} onClick={()=>google('login')}>Sign in to an existing Google account</Button>}
            {!empty && <p className="small">Already have a separate Google account here? Ask your teacher about transferring your guest reservations safely.</p>}
          </>}
          {guest && !googleAccountsEnabled && <p className="small">Google sign-in is not enabled yet. You can continue booking as a guest.</p>}
          {permanent && <Button disabled={working} onClick={signOut}>Sign out on this device</Button>}
        </section>
        <section className="stack" aria-label="Active conferences">
          <h3>Current reservation</h3>
          {state.active.length?state.active.map(item=><ConferenceItem key={item.slot_id} item={item} tz={tz}/>):<p className="small">No active reservation. You can reserve an available time.</p>}
        </section>
        <section className="stack" aria-label="Past conferences">
          <h3>Past conferences ({state.past.length})</h3>
          {state.past.length?state.past.map(item=><ConferenceItem key={item.slot_id} item={item} tz={tz} past/>):<p className="small">No past conferences yet.</p>}
          <p className="small">Past means the scheduled end time has passed; it does not confirm attendance.</p>
        </section>
        <Button disabled={working} onClick={refresh}>Refresh conferences</Button>
       </>}
    </div>
  </Sheet>
}
