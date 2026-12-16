# Setup and deployment

## Local Supabase

1. Start the Supabase CLI with Docker running. The checked-in local configuration enables anonymous sessions and manual identity linking. Run `supabase start` from the repository root. The CLI applies the migrations in order. The initial schema requires an empty project.
2. Copy `.env.example` to `.env`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the local API URL and publishable or legacy anon key shown by `supabase status`. Use a [browser-safe key](https://supabase.com/docs/guides/getting-started/api-keys).
3. Run `npm ci` and `npm run dev`. To test a teacher login, create a confirmed email/password user in the same Supabase project. Set its email in a local copy of [`supabase/make_admin.sql`](supabase/make_admin.sql) and run that copy in the same project.
4. If you need the original sample schedule, load [`supabase/seed.sql`](supabase/seed.sql) into a disposable project and verify it with [`seed_check.sql`](supabase/tests/seed_check.sql). The seed preserves paper sign-ups as unavailable slots.
5. Run `npm run verify` for static checks, unit tests and a production build. Run `npm run test:db` for PostgreSQL migration, privacy and concurrency tests. For real local Supabase Auth and REST integration, run `npm run test:integration` with the local API URL, publishable key, and `LOCAL_SUPABASE_SERVICE_ROLE_KEY` in the shell environment. Never put elevated credentials in a `VITE_` variable.

The 108 assertions in [the core database suite](supabase/tests/db_tests.sql) cover grants, holds, lockdowns, and teacher actions. For older installs, apply [`002_fix_unqualified_updates.sql`](supabase/migrations/002_fix_unqualified_updates.sql) only if the fix is missing. Use [`verify_functions.sql`](supabase/tests/verify_functions.sql) to check the repair. [The Realtime and roster verifier](supabase/tests/verify_v240_READONLY.sql) uses one read-only statement. For server-enforced read-only operation, follow the transaction instructions in that file.

## Hosted deployment

Use a separate Supabase test project or the isolated local stack for migrations and regression tests. For an existing hosted database, compare its schema and migration ledger before applying any upgrades. Some legacy dashboard installs used different version numbers. Apply only pending schema changes.

Set the repository’s GitHub Actions variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the deployment project's URL and browser-safe key. Configure Pages to use GitHub Actions. The [deploy workflow](.github/workflows/deploy.yml) verifies and publishes pushes to `main`.

For the database-first v5 rollout, approved Google OAuth setup, migration verification, and publication order, see [Student accounts and conference history](V5_STUDENT_ACCOUNTS.md).
