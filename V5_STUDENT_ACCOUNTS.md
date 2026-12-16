# v5.0.0 — Student accounts and conference history (development)
 
## Product decisions
- Guest booking remains available; no sign-in wall. Existing anonymous sessions stay the same.
- Google is optional and uses basic identity scopes only. Do not request Gmail, Drive or Calendar access.
- Guest history is private and available on the original browser; permanent accounts can access their own history on other devices.
- Preserve all existing bookings; a past appointment is not proof of attendance.
- An account can have one active appointment (end_at > server time) and many previous appointments.
- No name-based account merging. Link an anonymous identity when Google is unused; returning-account login is allowed only after confirming there is no guest reservation/history to lose. If both identities already have records, stop and provide a teacher-assisted resolution until a securely verified merge flow is ready.
- Keep the existing 20-second hold, lockdown and 24-hour cancellation rules.
 
## Development status
- AccountSheet.jsx is wired into App.jsx for both layouts. VITE_STUDENT_ACCOUNTS=true exposes My Conferences (requires the tested history SQL); VITE_STUDENT_GOOGLE=true additionally exposes Google actions. Both default off. Teacher authentication remains separate. Four mocked accountAuth tests passed under Node 22 using source files verified against the repository blob hashes. Full Vite build and browser tests remain unrun.
- supabase/dev_only/v5_reservation_history_REVIEW.sql is a candidate for disposable database testing, NOT a production migration. Do not apply it to production as-is. It proposes restricting time changes/moves for elapsed booked slots to preserve history.
- Production remains unchanged. The old test project is inaccessible (read-only connection check failed); there are no existing Supabase development branches. db_tests_v5_history.sql adds rollback-only sequential checks for an empty disposable database; these are not yet executed. No billable branch has been created.
 
## Remaining work and acceptance tests
1. Run existing unit/database/browser tests on a disposable clone, then test: past-only user can book, upcoming and in-progress users cannot; two confirmations from one identity cannot both succeed; two identities competing for one slot cannot both succeed; cancellations only remove active booking; privacy withdrawal stays available; history RPC returns only the caller's records. Test teacher move/swap, booked time edits, deletion behavior, realtime and expiry across the end-time boundary. Check grants/RLS and advisors. Decide how to retain cancelled records separately if needed.
2. Add student account controls to both layouts; leave guest mode as default. Integrate history RPC, loading/error states, and current-booking UI; hide Google controls behind a build-time opt-in until setup is verified. Ensure no OAuth action is launched while a hold/confirmation is in progress, and handle denied consent/provider failures without dropping the current session. Prevent student controls from signing out or linking a teacher session. Check sign-out behavior on shared devices, and ensure old student data clears before loading a new identity.
3. Configure Google OAuth in Google Cloud and Supabase with only the necessary redirect URLs and scopes. Enable manual identity linking. Keep OAuth client secret in Supabase, not the repository. Start with approved test users; obtain teacher/school approval and verify the school's Google Workspace account actually permits the app. Do not use a hosted-domain hint as an access-control check. Decide whether to restrict to a school domain or permit other Google accounts with school approval.
4. Test actual Google redirects, same-browser guest linking, cross-device returning login, existing-account link conflict, denied access, and data isolation. Ensure no existing booking can be orphaned; use teacher-assisted recovery with identity verification for conflicts/lost browser sessions.
5. Add tests to the main unit test command, verify all themes/mobile/desktop/teacher screens, then create a reviewed migration and release. Do not publish this branch until tests and school configuration are complete.
 
Official references: https://supabase.com/docs/guides/auth/auth-anonymous/convert and https://supabase.com/docs/guides/auth/social-sign-in/auth-google.

## Preview configuration
Use a disposable database and an isolated preview origin. After the SQL passes tests, enable `VITE_STUDENT_ACCOUNTS=true` in the preview build. Keep `VITE_STUDENT_GOOGLE=false` until Google Cloud OAuth web-client credentials, Supabase Google provider, manual identity linking, exact callback/redirect allowlists and school test-user approval are configured. Set `VITE_STUDENT_GOOGLE=true` only for the approved preview. The existing-account path must still be tested for concurrent guest activity across tabs and accounts with conflicting records; no automatic merge is shipped. Cancelled bookings continue to be removed under the existing cancellation policy, and attendance is not inferred from elapsed time.
