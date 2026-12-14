# Supabase setup

The website's publishable key is public by design. The database migration restricts new submissions to pending applications and prevents browser clients from approving or rejecting them. The Edge Function checks the approval password server-side, rate-limits attempts, and uses Supabase's server-side service-role key to apply the decision.

## One-time setup

1. In GitHub, open **Settings → Secrets and variables → Actions** for this repository.
2. Add these repository **secrets**:
   - `SUPABASE_ACCESS_TOKEN`: create a personal access token in the Supabase account dashboard.
   - `SUPABASE_DB_PASSWORD`: the database password chosen when the Supabase project was created.
   - `APPROVAL_PASSWORD`: the approval password. Do not put it in source code or share it in a message.
3. Open **Actions → Configure Supabase backend → Run workflow** and run it from `main`. It applies the migration, configures the Edge Function secret, and deploys the approval function.
4. Confirm the workflow succeeds. The Pages site then loads group submissions from the shared database, and approval/rejection requires the server-verified password.

Never add the Supabase service-role key to the website, GitHub Pages build, or a `VITE_` variable. The Edge Function receives it from Supabase's server-side environment.
