import {ControlButton, ControlLink} from '../components/ControlSurface.jsx'
import Icon from '../components/Icon.jsx'
import SoundToggle from './SoundToggle.jsx'
import LiveBadge from '../components/Live.jsx'
import VisitorCounter from '../components/VisitorCounter.jsx'
const NAV = [['cal', 'Calendar', 'calendar'], ['list', 'Times', 'list']]
/** Desktop: slim vertical rail. Phone: compact top bar + bottom tab bar (thumb reach, safe-area aware). */
export function Rail({view, setView, hasBooking}) {
  return <aside className="rail" aria-label="Student controls">
    <div className="rail-dock">
      <nav className="section-track" style={{'--selected-section':NAV.findIndex(([id])=>id===view)}} aria-label="Sections">{NAV.map(([k, l, ic]) => <ControlButton key={k} aria-pressed={view === k} aria-label={l} onClick={() => setView(k)}><span className="rail-icon"><Icon name={ic} /></span><span>{l}</span>{k === 'cal' && hasBooking && <i className="dot" aria-hidden="true" />}</ControlButton>)}</nav>
      <div className="rail-sep" aria-hidden="true" />
      <div className="rail-tools"><SoundToggle compact /><ControlLink href="#admin" className="rail-teacher" aria-label="Teacher login"><Icon name="user" /><span>Teacher</span></ControlLink></div>
    </div>
  </aside>
}
export function TopBar({title, live = 'connecting'}) {
  return <header className="topbar" aria-label="Student toolbar"><div className="mobile-top-heading"><div className="mobile-top-meta"><span className="mobile-top-eyebrow">ENGLISH CONFERENCES</span><VisitorCounter compact /></div><h1>{title}</h1></div><div className="topbar-tools"><LiveBadge status={live}/><SoundToggle compact /></div></header>
}
export function BottomNav({view, setView, hasBooking, onAccount, accountDisabled}) {
  return <nav className={'bnav section-track' + (onAccount ? ' has-student-account' : '')}
    style={{'--selected-section':NAV.findIndex(([id])=>id===view), '--section-count':onAccount ? 4 : 3}}
    aria-label="Student controls">
    {NAV.map(([k, l, ic]) => <ControlButton key={k} aria-pressed={view === k} onClick={() => setView(k)}>
      <Icon name={ic} size={22} /><span>{l}</span>{k === 'cal' && hasBooking && <i className="dot" aria-hidden="true" />}
    </ControlButton>)}
    {onAccount && <ControlButton aria-label="My conferences & account" disabled={accountDisabled} onClick={onAccount}>
      <Icon name="clock" size={22} /><span>Account</span>
    </ControlButton>}
    <ControlLink href="#admin" className="bnav-teacher" aria-label="Teacher login"><Icon name="user" size={22} /><span>Teacher</span></ControlLink>
  </nav>
}
