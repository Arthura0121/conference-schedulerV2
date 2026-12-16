# Student accounts and conference history

Guest booking is available by default. The scheduler retains one active reservation per Supabase identity. An appointment remains active through its scheduled end, even after it starts. When it ends, it appears in **My conferences & account** and the student can book again. History records scheduled appointments without an attendance status. Cancelling releases an active appointment under the existing cancellation policy.

## Guest and Google sessions

- A guest can view their own current reservation and history on the original browser. Clearing site data, switching browser profiles, or using private browsing can interrupt guest access.
- **Connect a Google account** upgrades the guest identity in place, so its Supabase user ID, reservations, and history stay together.
- **Sign in to an existing Google account** is available from an empty guest profile. The app keeps that guest session in separate browser storage so a conference booked in another tab during sign-in stays available after signing out of Google.
- If the Google account is already attached to a different scheduler profile and the current guest has records, keep using the guest profile and ask the teacher for help. Teacher staff credentials use a separate browser session.
- Teacher Bookings shows active and past reservations. Name and assignment corrections remain available for past records. Moving, swapping, or cancelling requires a conference that has yet to start. A booked appointment's scheduled details are kept in history after it starts.

## Google Cloud and Supabase setup

Use a dedicated Google Cloud project in Testing status for the preview. A personal Google account on the test-user list can verify the full flow. Confirm any school-managed account requirements before inviting students to use the production provider.

1. In Google Auth Platform, configure the approved app branding, support contact, audience, and three basic identity scopes `openid`, `email`, and `profile`. Create an OAuth client of type **Web application**. Use separate OAuth clients for TEST and LIVE. Add the corresponding Supabase project’s exact `https://<project-ref>.supabase.co/auth/v1/callback` as an authorized redirect URI. See [Google OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server).
2. In Supabase Authentication, enable anonymous sign-ins and manual identity linking. In the Google provider, enter the client ID and secret from Google Cloud. Keep the secret in the provider settings. See [Supabase Google sign-in](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) and [anonymous account conversion](https://supabase.com/docs/guides/auth/auth-anonymous).
3. In Supabase Authentication URL Configuration, set the site URL and allow the exact application return URL, including the trailing slash. The current production return URL is [the English Conferences site](https://arthura0121.github.io/conference-schedulerV2/). Add `http://localhost:5173/` for local preview only. The Google redirect terminates at Supabase. Supabase completes the PKCE flow by returning the browser to the scheduler.
4. Enable `VITE_STUDENT_GOOGLE=true` only on the approved preview build. Test connecting an existing guest booking, returning sign-in in a second browser profile, denied consent, an already-linked identity, local sign-out, guest recovery, and teacher-session separation. Check the personal Google account in TEST. Verify any managed Workspace account directly before including it in a classroom rollout.
5. Once the intended accounts are verified and the production rollout is approved, enable the production provider and set the `VITE_STUDENT_GOOGLE` GitHub Actions variable to `true` before deploying. Student history works with the Google provider disabled.

## Upgrade and release

- Start with the [setup guide](SETUP.md) and run `npm run test:db` and `npm run test:integration` against disposable local infrastructure. The SQL tests rehearse a populated pre-v5 upgrade and compare every field of existing reservations, slots, holds, and settings. The REST suite requires a local service role key and refuses remote hosts.
- Compare production constraints, stored function interfaces, and migration history with the tested baseline. Phase in only [the v5 migration](supabase/migrations/20261216012915_v5_reservation_history.sql) on production once its prerequisites are confirmed. Preserve a database backup through the existing backup mechanism and verify it before proceeding. Legacy dashboard installations can have different migration IDs, so review the single migration before applying it rather than pushing the full directory to a linked database.
- Apply the database migration before deploying the v5 frontend. Verify recorded counts and ownership without exporting student details, then confirm guest booking and private history from isolated sessions. Publish the GitHub release after the deployed version and approved Google flow are verified. The previous frontend can continue to use the existing RPC signatures during rollout. A database rollback that restores the old uniqueness constraint will fail once students have multiple bookings, so prefer a compatible application rollback and a forward database fix.
