import {expect, test} from '@playwright/test'

const guest = '61000000-0000-0000-0000-000000000001'
const account = '61000000-0000-0000-0000-000000000002'
const newerGuest = '61000000-0000-0000-0000-000000000003'
const jwt = value => Buffer.from(JSON.stringify(value)).toString('base64url')

function authSession(id, isAnonymous) {
  return {
    access_token: [jwt({alg:'HS256',typ:'JWT'}), jwt({sub:id,role:'authenticated',exp:Math.floor(Date.now()/1000)+3600}), 'fixture'].join('.'),
    refresh_token: 'fixture-refresh-' + id,
    expires_in: 3600, token_type: 'bearer',
    user: {
      id, aud: 'authenticated', role: 'authenticated', is_anonymous: isAnonymous,
      app_metadata: {providers: isAnonymous ? [] : ['google']},
      identities: isAnonymous ? [] : [{provider:'google'}],
      user_metadata: {},
      email: isAnonymous ? undefined : 'student@example.invalid'
    }
  }
}

function record(assignment, id = '62000000-0000-0000-0000-000000000001') {
  return {slot_id:id, start_at:'2025-10-20T14:00:00Z', end_at:'2025-10-20T14:10:00Z', period:3, room:'407', assignment}
}

async function backend(page, {past = [], denied = false, conflict = false, concurrent = false, locked = false} = {}) {
  let signups = 0
  const exchange = [], redirects = []
  const history = new Map([[guest, past], [account, [record('Returning account history')]]])
  const json = (route, data, status = 200) => route.fulfill({
    status, json:data, headers:{'access-control-allow-origin':'*'}
  })
  // A synthetic provider page navigates back like an OAuth authorization server.
  // An intercepted 302 cannot be fulfilled by Playwright's WebKit backend.
  const redirect = (route, to) => route.fulfill({
    contentType: 'text/html',
    body: '<script>location.replace(' + JSON.stringify(to).replaceAll('<', '\\u003c') + ')</script>'
  })
  await page.route('**/auth/v1/**', route => {
    const url = new URL(route.request().url()), path = url.pathname
    const callback = url.searchParams.get('redirect_to')
    if (path.endsWith('/signup')) return json(route, authSession(signups++ ? newerGuest : guest, true))
    if (path.endsWith('/user/identities/authorize')) {
      redirects.push(url)
      const result = denied ? 'error=access_denied' : conflict ? 'error=identity_already_exists' : 'code=link'
      return json(route, {url: callback+'?'+result})
    }
    if (path.endsWith('/authorize')) {
      redirects.push(url)
      if (concurrent) history.set(guest, [record('Concurrent guest conference')])
      return redirect(route, callback+'?code=returning')
    }
    if (path.endsWith('/token') && url.searchParams.get('grant_type') === 'pkce') {
      const payload = route.request().postDataJSON()
      exchange.push(payload)
      return json(route, authSession(payload.auth_code === 'link' ? guest : account, false))
    }
    if (path.endsWith('/logout')) return json(route, {})
    return json(route, {message:'Unexpected auth path'}, 400)
  })
  await page.route('**/rest/v1/rpc/**', route => {
    const path = new URL(route.request().url()).pathname.split('/').at(-1)
    const credential = route.request().headers().authorization?.split('.')[1]
    const id = credential ? JSON.parse(Buffer.from(credential, 'base64url')).sub : null
    const rows = history.get(id) ?? []
    const results = {
      public_state: () => ({theme:'studio-boardwalk',tz:'America/New_York',locked,message:'Reservations paused'}),
      list_slots: () => [],
      my_booking: () => [],
      admin_check: () => false,
      my_conference_history: () => {
        const cursor = route.request().postDataJSON().p_before_slot
        const index = cursor ? rows.findIndex(row => row.slot_id === cursor) + 1 : 0
        return rows.slice(index, index + 26)
      }
    }
    return results[path] ? json(route, results[path]()) : json(route, {message:'Unexpected RPC'}, 400)
  })
  return {exchange, redirects, signups:()=>signups}
}

const title = 'My conferences and account'
const open = page => page.getByRole('button', {name:'My conferences & account'}).click()

test('guest history is private, paginated and accessible during lockdown', async ({page}) => {
  const rows = Array.from({length: 27}, (_, i) => record('Synthetic conference '+(i+1), String(i)))
  const mock = await backend(page, {past:rows, locked:true})
  await page.goto('/')
  await open(page)
  const dialog = page.getByRole('dialog', {name:title})
  await expect(dialog.getByText('Synthetic conference 25', {exact:true})).toBeVisible()
  await expect(dialog.getByText('Synthetic conference 26', {exact:true})).toHaveCount(0)
  await dialog.getByRole('button', {name:'Load more conferences'}).click()
  await expect(dialog.getByText('Synthetic conference 27', {exact:true})).toBeVisible()
  await expect(dialog.getByRole('button', {name:'Load more conferences'})).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  await page.reload()
  await open(page)
  await expect(dialog.getByText('Synthetic conference 1', {exact:true})).toBeVisible()
  expect(mock.signups()).toBe(1)
})

test.describe('Google OAuth browser handoff', () => {
  test.skip(process.env.VITE_STUDENT_GOOGLE !== 'true', 'Enable Google with the synthetic browser provider for this suite.')

  test('linking uses PKCE and keeps the original guest reservations', async ({page}) => {
    const mock = await backend(page, {past:[record('Original guest conference')]})
    await page.goto('/')
    await open(page)
    const dialog = page.getByRole('dialog', {name:title})
    await expect(dialog.getByText('Original guest conference')).toBeVisible()
    await expect(dialog.getByRole('button', {name:'Sign in to an existing Google account'})).toHaveCount(0)
    await dialog.getByRole('button', {name:'Connect a Google account'}).click()
    await expect(dialog.getByRole('heading', {name:'Student account'})).toBeVisible()
    await expect(dialog.getByText('Original guest conference')).toBeVisible()
    expect(mock.exchange).toHaveLength(1)
    expect(mock.exchange[0].code_verifier).toBeTruthy()
    expect(mock.redirects[0].searchParams.get('scopes')).toBe('openid email profile')
    expect(mock.signups()).toBe(1)
    expect(new URL(page.url()).search).toBe('')
  })

  for (const scenario of ['denied', 'conflict']) {
    test(scenario+' consent leaves the guest identity and history available', async ({page}) => {
      const mock = await backend(page, {past:[record('Original guest conference')], [scenario]:true})
      await page.goto('/')
      await open(page)
      await page.getByRole('button', {name:'Connect a Google account'}).click()
      await expect(page.getByText(/Google sign-in did not finish/)).toBeVisible()
      await open(page)
      await expect(page.getByText('Original guest conference')).toBeVisible()
      expect(mock.signups()).toBe(1)
      expect(mock.exchange).toHaveLength(0)
    })
  }

  test('returning sign-in and sign-out preserve a guest who booked during the redirect', async ({page}) => {
    const mock = await backend(page, {concurrent:true})
    await page.goto('/')
    await open(page)
    const dialog = page.getByRole('dialog', {name:title})
    await dialog.getByRole('button', {name:'Sign in to an existing Google account'}).click()
    await expect(dialog.getByText('Returning account history')).toBeVisible()
    await expect(dialog.getByText('Concurrent guest conference')).toHaveCount(0)
    await dialog.getByRole('button', {name:'Sign out on this device'}).click()
    await expect(dialog).toBeHidden()
    await open(page)
    await expect(dialog.getByText('Concurrent guest conference')).toBeVisible()
    await expect(dialog.getByText('Returning account history')).toHaveCount(0)
    expect(mock.signups()).toBe(1)
  })
})
