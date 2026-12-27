# Borsa Be Basata - Aspire CRM

## Status
This copy is already connected to your Supabase project (database and `manage-users` function are installed). Double-click `index.html` and sign in. Steps 1, 2, 4 (existing account is Super Admin), 5 and 6 below are done.
For demo mode, set both values in `config.js` to '' (demo permissions are not secure).

## Stack
- Front end: plain HTML, CSS, JavaScript. No build step.
- Back end: Supabase (PostgreSQL, login, row-level security, one Edge Function).
- Hosting: any static host (GitHub Pages, Cloudflare Pages...).

## Go live (in this order)
1. Create a free project at supabase.com.
2. **SQL Editor**: paste all of `supabase/schema.sql`, Run (once).
3. **Authentication settings**: turn OFF "Allow new users to sign up".
4. **Authentication > Users > Add user**: your email and a strong password, tick Auto Confirm. Then in SQL Editor:
   `update public.users set role='super_admin', status='active', name='Your Name' where email='you@example.com';`
5. **Edge Functions > Deploy a new function > via editor**: name it exactly `manage-users`, paste `supabase/functions/manage-users/index.ts`, deploy. In its settings turn "Verify JWT" off (the function checks the caller itself and only accepts an active Super Admin).
6. **Project Settings > API**: copy the Project URL and the anon/publishable key into `config.js`. Never use the service_role/secret key there.
7. **GitHub**: new repository, upload `index.html`, `styles.css`, `config.js`, `data.js`, `app.js`. Then Settings > Pages > Deploy from branch > main / root.
8. Open the Pages link, sign in, add your team under **Admin & Settings**.

Optional demo data on the real system: see the top of `supabase/seed.sql`. Delete those accounts before real use.

## Roles
| | Super Admin | Admin | Agent | Coordinator |
|---|---|---|---|---|
| See leads | all | all | own | those with active (or closed within 30 days) deals |
| Add / import / assign leads | yes | yes | no | no |
| Delete | yes | no | no | no |
| Deals | all | all | own | stage and dates on active deals |
| Approve documents | yes | yes | no | yes |
| Close Won with missing documents | with reason | with reason | no | no |
| Manage team accounts and passwords | yes | no | no | no |
| Sources and follow-up rules | yes | yes | no | no |

## Design decisions that differ from or add to the spec
- **Passwords cannot be viewed by anyone.** They are stored hashed. The Super Admin can set a new one.
- `users.role` includes `super_admin`. Added tables: `tasks`, `lead_sources`, `app_settings`, `assets`.
- Agents can create deals and log activity on their own leads.
- Compliance documents are stored as links (for example to a company drive), not uploaded files.
- Default required documents are suggestions. Ask your compliance officer and edit them in Admin.

## Free plan limits
- Supabase Free: 500 MB database, pauses after 1 week without activity, no automatic backups, 2 active projects.
- **Back up weekly**: use Export Excel (contacts only) and export the other tables from the Supabase Table Editor.
- GitHub Pages on a free account needs a public repository, so the code is visible (data is not). GitHub also limits Pages for commercial software services; for company use, Cloudflare Pages is an alternative.

## Before real client data
Client names and phones will be stored on a foreign cloud service. Ask compliance/legal about Egypt's Personal Data Protection Law (151/2020) and FRA requirements.
