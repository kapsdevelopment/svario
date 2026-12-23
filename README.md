# Svario

Svario is a React, Vite and Supabase questionnaire app.

## Local Development

Install dependencies:

```bash
npm install
```

Create `.env.local` from `.env.example` and fill in the browser-safe Supabase values:

```env
VITE_AUTH_REDIRECT_URL=http://localhost:5173/
VITE_SUPABASE_URL=https://PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=
```

For email confirmation and magic links, set Supabase Auth Site URL to the
deployed app URL, and add both local and deployed app URLs in Supabase Auth
Redirect URLs. During local development that is typically:

```text
http://localhost:5173
http://localhost:5173/**
http://127.0.0.1:5173
http://127.0.0.1:5173/**
```

If Vite chooses another local port, add that port too. For the deployed custom
domain, set Site URL to `https://svario.no` and add both `https://svario.no`
and `https://svario.no/**` as Redirect URLs.

If Supabase email templates are customized, use `{{ .ConfirmationURL }}` for
confirmation and magic links so Supabase verifies the token before redirecting
to the app. A plain `{{ .RedirectTo }}` or `{{ .SiteURL }}` link skips verification.

### Password policy

Registration, recovery and profile changes require at least 15 characters.
Spaces are preserved and there are no mandatory character classes. Sign-in
sends the existing password unchanged. After a successful password login,
users can dismiss a short or leaked password warning or open their profile
to change the password. Magic link sign-in is unchanged.

Local Supabase Auth reads the length and character rules from
`supabase/config.toml`. To check backwards compatibility, create a disposable
user in an isolated local instance with the old minimum of 6. Restart it
with the same database and the minimum of 15. Check that the old password
still works, that a 14-letter replacement is rejected, and that a 15-letter
replacement works. Run `npm run test:auth` for UI and SDK tests, including
simulated leaked password responses.

Svario counts Unicode code points. The local Supabase Auth version tested
(v2.185.0) counts UTF-8 bytes. For example, 14 letters including one `å`
can meet the server's limit of 15 bytes. Svario still requires 15 characters.

Hosted Supabase Auth requires a separate settings change. The file
[`supabase/auth/password-policy.json`](supabase/auth/password-policy.json)
is the request body for `PATCH /v1/projects/{ref}/config/auth` in the
Supabase Management API. It also enables Supabase's
[leaked password protection](https://supabase.com/docs/guides/auth/password-security).
Neither the web build nor a database migration applies these settings.

### Password recovery

The login page links to `/#/forgot-password`. Supabase Auth sends the recovery
email through the project's configured SMTP provider. The return URL is the
configured `VITE_AUTH_REDIRECT_URL` (or the current origin) with `?auth=recovery`,
for example `https://svario.no/?auth=recovery`. Allow this URL in Supabase Auth
Redirect URLs; the `https://svario.no/**` entry above also covers it. Add the
equivalent URL for local development and each customer installation.

Keep `{{ .ConfirmationURL }}` as the link in Supabase's Reset Password email
template so Supabase verifies the recovery token before returning to the app.
The app consumes the auth fragment before starting its hash router, removes
tokens from the address, then opens `/#/reset-password`. Expired or malformed
links offer a new recovery email. An authenticated session is required
to save the new password; account bootstrap does not block recovery.

Run `npm run test:auth` for password validation, callback routing, Auth requests,
and form behavior. For a full SMTP check, use a test account: request recovery,
open the email, save matching passwords, sign out, and check that only the new
password works. Also check an expired/reused link and refresh the reset page.

Start the dev server:

```bash
npm run dev
```

Build for production:

```bash
npm run build
```

## Customer packages (C pilot)

The same product can be built with a versioned instance profile from the
separate `svario-deploy` repository. Use the exact Node version in `.node-version`
for customer packaging. Customer packages contain the static web build,
database migrations and a provenance manifest; they do not contain the
platform, credentials or customer data, and do not deploy themselves.

See [the v0.0.103 C-pilot release notes](docs/releases/v0.0.103.md) for scope,
tagged build instructions and the separation from B-workspace branding.

## Workspace branding (B)

There are two administration levels in the shared Svario app:

- `#/admin/profilering`: Svario admins can find workspaces across companies,
  follow up interest in the inbox, allow branding, create profiles, edit display
  name/color/logo, and activate or deactivate them. Access is checked against the
  private Svario-admin role on the server. A notification in the admin area counts
  new requests and refreshes every 30 seconds while the app is open.
- **Min profil → workspace → Profilering** (`#/workspaces/:id/profilering`):
  active workspace owners and admins can send a non-binding **Meld interesse**
  request with contact details and an optional comment. Repeated submissions
  produce one request per workspace. They see **Interesse meldt** until reviewed.
  This page is scoped to that workspace; changing the URL does not grant access
  to another company's profile or request.

The inbox supports New, In review, Approved and Closed. **Tillat profilering**
approves the request and grants permission atomically, without requiring a logo.
The customer can then upload their first logo. It creates an active profile with
the workspace name and the default accent color. Existing profiles retain their
permission; their logos, names, colors and publication status are preserved.
Closed requests can be reopened by the customer. Revision checks prevent stale
admin decisions and simultaneous first uploads from overwriting newer changes.
The request and permission tables are private, with RLS enabled and no direct
client access. All operations check current domain account roles on the server.

Unbranded workspaces remain free. Price and startup are agreed manually before
granting permission. This MVP has in-app notifications only, with no email,
Stripe, billing or payment processing. Both Business and Team workspaces can
request branding; personal surveys do not acquire workspace branding.

Both pages upload PNG/WebP through `save-workspace-branding`. The function
verifies the signed-in user, validates/decodes the image, strips metadata and
stores normalized PNG bytes privately. The database rechecks the domain account
and role at save time. Subsequent tenant uploads preserve name, accent color and activation.
Revision checks prevent overwriting newer edits from either administration level.
Only an active profile on an answerable public survey is exposed to respondents.
These B-branding pages are excluded from customer C builds.

Local checks: run the SQL files in `supabase/tests` against a local database and
serve the Edge Function locally before running the API test:

```bash
SVARIO_BRANDING_TEST_URL='http://127.0.0.1:54321' \
SVARIO_BRANDING_TEST_KEY='<local browser key>' \
SVARIO_BRANDING_TEST_ADMIN_EMAIL='<local Svario admin>' \
SVARIO_BRANDING_TEST_ADMIN_PASSWORD='<local test password>' \
node --test tests/workspace-branding.test.mjs
```

The test refuses remote hosts. Run these automated checks against a local
Supabase instance; deployment verification must not create customer test data.

## GitHub Pages build

Build the GitHub Pages variant locally:

```bash
npm run build:pages
```

## GitHub Pages

The repository deploys the web app from `.github/workflows/deploy-pages.yml`.
The Pages site uses the custom domain `svario.no`, so Vite builds with root
base path `/`.

In GitHub, configure:

- Settings -> Pages -> Build and deployment -> Source: GitHub Actions
- Settings -> Secrets and variables -> Actions -> Variables:
  - `VITE_AUTH_REDIRECT_URL=https://svario.no/`
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_PUBLISHABLE_KEY`

In Supabase Auth URL Configuration, set Site URL to `https://svario.no` and add:

```text
https://svario.no
https://svario.no/**
```

## Respondent links

Roll out the change in this order to keep existing links and QR codes working.

1. Apply only `20261222224219_add_respondent_link_access.sql`.
2. Deploy the new web client. Check an existing `#/s/…` link in a fresh browser
   session and verify it loads via `get_published_survey`.
3. Apply `20261222224226_restrict_anonymous_survey_reads.sql` to disable direct
   anonymous reads. Recheck the same link. Older tabs may need a refresh.

New surveys and copies receive a random 128-bit identifier. Existing links keep
their original identifiers. Anyone with a working link can forward it. **Generer
ny lenke** invalidates the previous URL and QR codes containing it, including
submissions from already open forms. It preserves answers and live sessions.

The survey, branding and submission RPCs share a limit of 60 invalid lookups
per client address in a one-minute window. An address that reaches the limit
receives HTTP 429 until the window ends. A trusted proxy must supply the client
address and overwrite untrusted forwarding headers. Clients behind the same
address share this limit. The private counter stores an address hash, start
time and count. A scheduled job runs every ten minutes to remove counters
older than ten minutes.

## Automatic response retention

The daily worker runs at 03:15 UTC and handles up to 1,000 due responses.
At 03:45 UTC a separate check reports missing required deadlines and deadlines
overdue by 30 minutes or more. Inspect both jobs in Supabase Cron. A failed
`svario-check-response-retention` run records aggregate counts in
`cron.job_run_details`. It does not send email or undo the worker's changes.
Review a backlog even when the worker succeeded.

Installing the safeguards never schedules historical responses. For an active
rule, changing contact details or the retention period leaves previously
missing deadlines for manual review. In an isolated database, exercise the
complete workflow with `supabase/tests/response_retention.test.sql`.

For a historical correction, review the original agreement, the affected IDs,
and the resulting dates first. Only after approval, a database operator can run
`app_private.restore_response_deadlines` with the survey ID, the exact approved
response IDs, the expected period and action, and a reason. The function logs
each change and rejects a stale selection atomically. A past deadline makes the
response eligible for the next worker run. Live sessions have separate rules.

## Live survey pilot

Choose **Liveøkt** next to **Nytt skjema** on the dashboard to create an anonymous
live survey without scheduling it. **Lagre og legg til spørsmål** takes you to
the editor, where you can combine single-select questions, scales and free text.
**Start liveøkt** opens the QR lobby. The standard survey builder also offers
**Liveøkt** under **Varighet**.
You can also start a live session from a published survey with ordinary duration.
Use **Vis første spørsmål** and **Neste spørsmål** to control the mobile screens.
The dashboard and **Skjemaer** show the type and current state separately.
Opening a completed survey or live session goes straight to results. **Se skjema**
opens the questionnaire. For multiple rounds choose **Gjennomføring** to view
an earlier snapshot. The newest round with answers is selected by default,
even if a later rehearsal had no answers. **Start ny økt** creates a separate room and QR code even
for a previously closed live-only survey. Ordinary responses and live rounds
are kept separate. A room closes after eight hours or when the survey ends,
whichever comes first. New sessions retain results for 730 days by default
or the shorter enabled survey privacy period. Existing rooms keep their original
deadline. The results show the deletion date for each round.

**Reaksjoner** is on by default. The host can toggle it in the QR lobby or
during a question. After submitting an answer, participants can swipe to select
an emoji and tap the center repeatedly. Each new reaction received by the
projector rises over the right third of the results, below the QR code.
The results keep their full width whether reactions are on or off.
Reactions never count as answers or appear in the summary.
Temporary counters are cleared when the host changes questions,
disables reactions or ends the session. If a session expires unattended,
its counters are inaccessible and deleted with the session.

Each free-text question has a word cloud setting for both surveys and live sessions.
**Hele svar** (default) counts each response as one phrase, ignoring capitalization
and extra whitespace. **Enkeltord** counts individual words and filters common words.
Existing questions and older sessions retain **Enkeltord**. Changing the survey
results setting updates the question for future sessions. Switching during a live
session applies only to that question in the current session and its summary.

Each participant can send one short live answer (up to 140 characters) per question.
In **Enkeltord**, a repeated word counts once per live answer. The cloud displays
up to 36 entries. Remind participants to avoid personal details.

Review is on by default. Sign in on a separate device, open the active survey and
choose **Moderer ordsky**. Approve or reject whole answers there. Only approved answers
contribute to the projected cloud and the summary. Finish reviewing before moving on,
as unanswered review requests are discarded when the host advances. To display words
immediately, uncheck **Godkjenn fritekstsvar før de vises i ordskyen** before starting.
In either mode, **Fjern** removes an answer from the cloud while that question is open.

To simulate a room, start a local Supabase instance with the migrations applied
and email confirmations disabled (the repository's local default). Use the
local publishable or anon key from `supabase status`:

```bash
SVARIO_LIVE_TEST_KEY='<local public key>' npm run test:live
```

Set `SVARIO_LIVE_TEST_URL` if the local API uses a different port. The test
creates temporary users and a survey, runs 50 clients against the same room
and checks the results, repeated reactions, private moderation, retry behavior, host permissions and the race between
closing a question and submitting answers. It also verifies withdrawing and
republishing a survey, closing with preserved answers, and the race between
withdrawing and receiving the first response. It reports local request timings.
For a manual rehearsal, put the host on a large screen and join from five
phones on shared Wi-Fi. Include a late join, a phone that temporarily loses
its connection and a scan of the QR code from the back of the room.
