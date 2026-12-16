export async function beginStudentGoogleAuth(auth, {session, hasGuestRecords, mode, redirectTo}) {
  if (!session?.user || !redirectTo) throw new Error('student_session_required')
  if (session.user.is_anonymous !== true) throw new Error('guest_session_required')
  if (mode !== 'link' && mode !== 'login') throw new Error('invalid_auth_mode')
  if (mode === 'login' && hasGuestRecords !== false) throw new Error('guest_records_need_linking')
  const options = {redirectTo, scopes: 'openid email profile', queryParams: {prompt: 'select_account'}, skipBrowserRedirect: true}
  const result = mode === 'link'
    ? await auth.linkIdentity({provider: 'google', options})
    : await auth.signInWithOAuth({provider: 'google', options})
  if (result.error) throw result.error
  if (!result.data?.url) throw new Error('oauth_url_unavailable')
  return result.data
}

export function conferencePage(rows) {
  return {items: rows.slice(0, 25), hasMore: rows.length > 25}
}

export function validGoogleSession(session, guestId) {
  return session?.user?.is_anonymous === false
    && (guestId === undefined || session.user.id === guestId)
    && session.user.identities?.some(identity => identity.provider === 'google') === true
}
