// Student account transitions are explicit: never replace a guest with
// an existing account while that guest owns reservations.
export async function beginStudentGoogleAuth(auth, {session, hasGuestRecords, mode, redirectTo}) {
  if (!session?.user || !redirectTo) throw new Error('student_session_required')
  if (session.user.is_anonymous !== true) throw new Error('guest_session_required')
  if (mode !== 'link' && mode !== 'login') throw new Error('invalid_auth_mode')
  if (mode === 'login' && hasGuestRecords !== false) throw new Error('guest_records_need_linking')
  const options = {redirectTo, scopes: 'openid email profile', queryParams: {prompt: 'select_account'}}
  const result = mode === 'link'
    ? await auth.linkIdentity({provider: 'google', options})
    : await auth.signInWithOAuth({provider: 'google', options})
  if (result.error) throw result.error
  return result.data
}
