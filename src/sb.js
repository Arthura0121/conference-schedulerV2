import {createClient} from '@supabase/supabase-js'
import {beginStudentGoogleAuth, validGoogleSession} from './student/accountAuth.js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY
export const configured = Boolean(url && key && !/YOUR-/.test(url + key))
const apiUrl = configured ? url : 'https://not-configured.invalid'
const apiKey = configured ? key : 'not-configured'
const legacyKey = 'sb-' + new URL(apiUrl).hostname.split('.')[0] + '-auth-token'
const accountKey = legacyKey + '-student-google'
export const studentContextKey = accountKey + '-active'
const pendingKey = legacyKey + '-student-oauth'
export const studentAccountsEnabled = import.meta.env.VITE_STUDENT_ACCOUNTS !== 'false'
export const googleAccountsEnabled = studentAccountsEnabled && import.meta.env.VITE_STUDENT_GOOGLE === 'true'

function makeClient(storageKey) {
  return createClient(apiUrl, apiKey, {auth: {storageKey, flowType: 'pkce', detectSessionInUrl: false}})
}
const guestClient = makeClient(legacyKey)
let googleClient, teacherClient
const getGoogleClient = () => googleClient ??= makeClient(accountKey)
export const getTeacherClient = () => teacherClient ??= makeClient(legacyKey + '-teacher')
export let sb = guestClient

export async function callWith(client, fn, args) {
  const {data, error} = await client.rpc(fn, args)
  if (error) throw error
  return data
}
export const call = (fn, args) => callWith(sb, fn, args)

function clearBookingDraft() {
  try {
    sessionStorage.removeItem('student_name')
    sessionStorage.removeItem('student_assignment')
  } catch {}
}

const appUrl = () => location.origin + location.pathname

export async function startStudentOAuth({session, mode, hasGuestRecords}) {
  const client = mode === 'login' ? getGoogleClient() : guestClient
  const {url: providerUrl, flowId} = await beginStudentGoogleAuth(client.auth, {
    session, mode, hasGuestRecords, redirectTo: appUrl()
  })
  const current = await guestClient.auth.getSession()
  if (current.error || current.data.session?.user.id !== session.user.id || current.data.session.user.is_anonymous !== true) {
    throw new Error('session_changed')
  }
  // The browser must return to this tab so it can finish the original PKCE flow.
  sessionStorage.setItem(pendingKey, JSON.stringify({mode, guestId: session.user.id, flowId}))
  location.assign(providerUrl)
}

export async function initializeStudentAuth() {
  if (!configured) return null
  try {
    if (localStorage.getItem(studentContextKey) === '1') sb = getGoogleClient()
  } catch {}
  if (!googleAccountsEnabled) return null
  const params = new URLSearchParams(location.search)
  const error = params.get('error') || new URLSearchParams(location.hash.slice(1)).get('error')
  const code = params.get('code')
  if (!error && !code) return null
  history.replaceState(null, '', location.pathname)
  try {
    const pending = JSON.parse(sessionStorage.getItem(pendingKey))
    sessionStorage.removeItem(pendingKey)
    if (error || !pending?.guestId || !['link', 'login'].includes(pending.mode)) return 'failed'

    const currentGuest = await guestClient.auth.getSession()
    if (currentGuest.error || currentGuest.data.session?.user.id !== pending.guestId) return 'failed'
    const linking = pending.mode === 'link'
    const target = linking ? guestClient : getGoogleClient()
    const {data, error: exchangeError} = await target.auth.exchangeCodeForSession(
      code, pending.flowId ? {flowId: pending.flowId} : undefined
    )
    if (exchangeError || !validGoogleSession(data.session, linking ? pending.guestId : undefined)) return 'failed'
    if (!linking) {
      // Returning sign-in has its own storage. Even if a different tab booked
      // during OAuth, the guest session and its reservations remain accessible.
      clearBookingDraft()
      localStorage.setItem(studentContextKey, '1')
      sb = target
    }
    return linking ? 'linked' : 'signed-in'
  } catch {
    return 'failed'
  }
}

export async function signOutStudent() {
  const {error} = await sb.auth.signOut({scope: 'local'})
  if (error) throw error
  clearBookingDraft()
  try { localStorage.removeItem(studentContextKey) } catch {}
  location.replace(appUrl())
}

let initializing
export function ensureSession() {
  if (initializing) return initializing
  const setup = async () => {
    const {data, error} = await sb.auth.getSession()
    if (error) throw error
    if (data.session) return data.session
    if (sb !== guestClient) {
      clearBookingDraft()
      localStorage.removeItem(studentContextKey)
      location.replace(appUrl())
      throw new Error('session_changed')
    }
    const signup = await sb.auth.signInAnonymously()
    if (signup.error) throw signup.error
    return signup.data.session
  }
  // Serialize first-time guest creation across same-origin tabs in browsers
  // with Web Locks so simultaneous page loads do not create competing guests.
  const next = navigator.locks?.request(legacyKey + '-guest-setup', setup) ?? setup()
  initializing = next.finally(() => { initializing = null })
  return initializing
}
