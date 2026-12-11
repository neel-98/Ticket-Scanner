# Entrydesk — event ticket scanner

Phone-first event check-in. Organisers import a guest list, invite door staff by email, and scan QR tickets from any phone; every check-in is confirmed by the database so a ticket can only be used once.

Built with React, TypeScript and Vite, hosted on Cloudflare Pages. Supabase Auth and PostgreSQL enforce every permission and attendance change.

## Features

- **Accounts:** self-service sign-up with email confirmation, password reset, and an account Settings page.
- **Events:** each account creates and manages its own events; events are private to their organiser and invited staff.
- **Guest import:** CSV or Excel, column mapping, validation before anything is saved.
- **Check-in:** camera QR scanning, typed codes and USB barcode scanners, and manual check-in from the guest list. Duplicate and unknown tickets are reported clearly.
- **Staff:** invite by email, resend, revoke or remove; staff can check in but cannot change the event.
- **Reports:** attendance CSV, printable paper backup list, and QR ticket PNGs for Power Automate.
- **Light and dark themes:** Light, Dark or System (follows the device). The choice is remembered per browser and applied before the page renders.

## Run locally

Use Node.js **22 LTS (22.13+) or 24 LTS** and npm. Dependencies are locked in `package-lock.json`.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite (normally http://localhost:5173). The app needs a Supabase project to run: until `.env.local` is set up (below), it shows a setup notice instead of the sign-in page.

## Connect Supabase

For how accounts, invitations and permissions work day to day, see [ACCOUNT_SETUP.md](ACCOUNT_SETUP.md).

1. Create a Supabase project.
2. Run the SQL files in `supabase/migrations/` in filename order in the project's SQL Editor. They create tables, RLS policies, grants and transactional functions. For an existing installation, apply only migrations that have not been run yet: `202610200001_event_management.sql` (creator-only event management) and `202612100001_self_service.sql` (self-service sign-up, per-event permissions and email invitations) and `202612110001_strict_event_isolation.sql` (removes the administrator role so every event is private to its creator and staff).
3. In Authentication → Sign In / Providers, **enable “Allow new users to sign up”** for the Email provider. People create their own accounts from the app's sign-in screen.
4. In the same place, **keep “Confirm email” switched on**. Invitations are matched to the address a person has confirmed, so this is what stops someone signing up with another person's email to take their invitation. With it off, the database treats every new address as confirmed.
5. Supabase's built-in email service is rate-limited and intended for testing. Before real use, configure your own SMTP provider under Authentication → Emails so confirmation, invitation and password-reset emails arrive reliably.
6. Deploy the invitation email function with the [Supabase CLI](https://supabase.com/docs/guides/cli): `supabase functions deploy send-invite --project-ref YOUR_PROJECT_REF`. It needs no extra secrets. Without it, invitations are still saved and the organiser shares the link by hand.
7. Get the project URL and **publishable key** from the project Connect/API settings.
8. Create `.env.local` using `.env.example` as a template:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
```

9. Restart Vite, choose **Create an account** on the sign-in screen, confirm your email and sign in. Create an event, import a file, then use **Check-in staff** on the event page to invite helpers by email.
10. In Supabase Auth URL Configuration, set the Site URL to your production site and add `https://YOUR_SITE/invites` to the redirect URLs (plus `http://localhost:5173/invites` for local development). Confirmation and invitation emails send people to that page; password-reset emails use the Site URL.

The publishable key is public frontend configuration. Never use a secret/service-role key in a `VITE_` variable. Browser clients have SELECT access filtered by RLS and can change attendance only through permission-checked RPCs. Invitations have no direct table access at all.

## Accounts, events and check-in staff

- **Anyone can sign up** and create events. The person who creates an event is its organiser: they import guests, undo check-ins, reconcile paper admissions, export, manage staff, and archive or delete it.
- **Events are private.** An account sees only the events it created and the events it has accepted an invitation to.
- **Invite check-in staff by email** from the event page's **Check-in staff** panel. The `send-invite` Edge Function saves the invitation and emails the person through Supabase Auth. **Resend** sends it again; **Copy link** and **Write email** are there if the email cannot be sent (for example, a rate limit) or you prefer to tell them yourself.
- **The invited person** opens the emailed link, which signs them in. Someone new gets an account created for that address and chooses a password first; someone with an account goes straight in. The invitation is waiting under **Invitations**, where they accept or decline. An invitation only appears for the exact address that was invited.
- **Forgot your password?** on the sign-in screen emails a link to choose a new one.
- **Check-in staff** can see that event's guest list and check guests in by scan or manually. They cannot undo, export, download tickets, invite others or change the event. The same account can be staff on one event and organiser of another.
- The organiser can **revoke** an open invitation or **remove** a staff member at any time; access ends immediately. Staff changes are disabled while an event is archived.

There is no administrator role: no account can see an event unless it created the event or accepted an invitation to it. Existing events stay with their creators and assigned check-in staff keep their events. Setting `active = false` on an account's `staff_profiles` row disables it everywhere.

## Import your ticket spreadsheet

- Generate tickets and QR codes beforehand using your existing workflow.
- The file must contain **the literal text encoded in each QR**, not just QR images or formulas.
- CSV and `.xlsx` supported; first row is headings. For Excel, choose a worksheet.
- Map ticket code and full name, or ticket code plus first/last names. Email is optional: files with only name and ticket columns work. Select **Skip — don’t import emails** in the email mapping to exclude addresses even when the file includes them; the saved email values will be null. Unmapped columns, including QR formulas/images, are ignored.
- Codes are case-sensitive strings scoped to an event. `AbC`, `abc`, and `00123` are different values. Ticket codes may repeat across different events.
- Surrounding whitespace is an error. Correct it in the source file rather than silently changing payloads.
- Excel numeric ticket cells trigger a warning: zeros already lost in Excel cannot be recovered. Format ticket columns as **Text** before entering/importing codes.
- Imports: up to 5 MB, 5,000 attendees, 256-character ticket codes and 200-character names. Very large source sheets are rejected (200 columns / 20,000 rows). Initial limits are in `src/lib/parsing.ts`; database limits must be kept in sync.
- Mapped formulas and unsupported cell values are rejected. Names/emails may repeat; duplicate event ticket codes block the import.
- Files are parsed locally and not uploaded or retained. Event and attendees save in one transaction; retries reuse the same request ID.

## Check-in and manual attendance

1. Open the event and choose **Scan tickets**. The camera starts straight away.
2. Allow camera access. The back camera is preferred; choose another camera if more than one is available.
3. Scan the QR, or type its exact text in the ticket code box. A USB barcode scanner works too: it types the code and presses Enter, and Enter again moves to the next ticket. Camera scanning requires HTTPS (localhost is also allowed).
4. Wait for database confirmation. Results distinguish success, an original duplicate timestamp, and an invalid event ticket.
5. Press **Scan next** before processing the next ticket. Processing is locked during requests and results.

On network failure, **Try again** confirms the original saved outcome if the response was lost. No offline writes are queued. Closing a scanner stops camera tracks. Blocked permissions, missing cameras and cameras in use by another app each get a specific message.

Guest-list **Check in** uses the same transactional operation. The event's organiser can enter a past observed admission time in the **event timezone**, preserving both admission and audit-entry time. Daylight-saving gaps/ambiguous wall times are rejected. Existing admissions are never overwritten. Organiser-only **Undo** is confirmed, version-checked, retry-safe and audited. Archived events are read-only.

## Archive, unarchive, or delete an event

The event creator manages these under **Event settings** at the bottom of the event page:

- **Archive** makes it read-only and keeps its guests and check-in history.
- Open it from the dashboard’s **Archived** tab and choose **Unarchive** to enable check-ins and staff assignment changes again.
- **Delete** asks you to type the event name before permanently removing the event, guests, staff assignments, check-in history, and associated request-cache data. Both active and archived events can be deleted. Deletion cannot be undone.

These controls belong to the event's creator only. Ownership is checked by the database as well as the interface.

## Download QR tickets for Microsoft 365 email

On the event page, under **Reports & tickets**, the event's organiser can download **QR tickets** as a ZIP. This exports all imported guests, regardless of the current guest-list filter, with one 512px PNG per ticket. Each QR encodes the exact stored ticket code and is generated in the browser, without an external QR service. The ZIP contains no attendee names or email addresses.

1. Extract the ZIP and upload its event-named folder to the root of your work OneDrive. Folder names use a filename-safe version of the event name plus `-qr-tickets`, for example **Community-Gala-2026-qr-tickets**. The ZIP filename, manifest paths, and included instructions use the same folder name.
2. Use the included `ticket-files.csv` to add a **QRFilePath** column to your original recipient workbook, matching **Conditional Ticket**. Import codes as Text to preserve leading zeros. Normal filenames match the code; unsupported filename characters and collisions are handled using the manifest paths.
3. In Power Automate, use **List rows present in a table → Apply to each → Get file content using path → Send an email (V2)**. Set File Path to the current row's **QRFilePath**, and attachment content to **File content** from OneDrive.
4. Remove **HTTP** and **Upload file from URL** from the flow. Test a small recipient table before using the full list, and track sent rows in your workbook to avoid resending them on later runs.

Recipient addresses can remain in your Microsoft 365 workbook when email is skipped in the scanner import. Generating tickets does not change check-in status. The generated images may look different from your Excel QR images but encode the same literal code.

## Reports and outage backup

The event's organiser can export attendance CSV and print an alphabetical paper list. CSV cells are escaped and spreadsheet formula prefixes are neutralised. When opening CSV in Excel, import the ticket-code column as **Text** to retain leading zeros. Exported times include the event timezone.

Before the event, keep the printed list available. During an outage:

1. Mark admissions and their local event times on paper.
2. Restore connectivity.
3. Reconcile all paper admissions with manual check-in before resuming scanning.
4. Download the final report after the event.

Exports are snapshots; they do not update with subsequent check-ins. For a current paper backup, tick paper alongside online admissions.

## Deploy to Cloudflare Pages

1. Put the app in a GitHub/GitLab repository.
2. Create a Cloudflare Pages project and connect that repository.
3. Configure:

| Setting | Value |
| --- | --- |
| Build command | `npm run build` |
| Output directory | `dist` |
| Node version | `24` (set `NODE_VERSION` if needed) |

4. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` as production build variables. Preview deployments need their own configuration if enabled. Redeploy after changing build variables.
5. Deploy to the supplied HTTPS `pages.dev` address. An optional custom domain can be added in Pages settings.
6. Update Supabase Auth Site URL to the deployed address.
7. Verify direct navigation and refresh on `/events/<id>`. Pages automatically falls back to the SPA entry point when no top-level `404.html` is provided. This repository intentionally uses that behaviour.
8. Smoke-test sign-up, invitations, imports, scanning and exports on the actual phones. Supabase is called directly by the browser; no Node server or Pages Functions are required.

```
Developer → Git repository → Cloudflare Pages → Browser
Developer → SQL migrations → Supabase
Browser ↔ Supabase Auth / Data API / transactional RPCs
Excel/CSV → Browser parser → Validated attendees → Supabase
Phone camera → QR payload → Check-in RPC → Confirmed result
```

## Verification

```sh
npm run typecheck
npm run lint
npm run build
node --experimental-strip-types --test tests/parsing.test.ts tests/tickets.test.ts
```

Run `tests/event-management.sql` and `tests/self-service.sql` with `psql -v ON_ERROR_STOP=1 -f <file>` as the database owner against a disposable Supabase database with all migrations applied. The first checks optional-email imports, creator-only lifecycle permissions, archive/unarchive behavior and complete event deletion. The second checks that accounts without a profile can create events, that events are private to their team, the whole invitation flow (including unconfirmed and mismatched addresses), and what check-in staff can and cannot do. Fixtures are rolled back.

On the deployed site, verify login, imports, repeat and unknown tickets, undo, manual reconciliation and exports. Scan the same unused ticket from two devices simultaneously: exactly one admission should succeed. Sign up a second account, invite it to an event, and verify it sees only that event and none of the organiser-only controls. Test real phone camera scanning of both printed QR codes and codes displayed on another phone.

Only the generated `dist` directory is served by Cloudflare Pages. Build tools remain in `devDependencies` because Cloudflare needs them to compile the app; `.env.local`, `node_modules` and `dist` are excluded from Git.

Before each event: restore a paused Free Supabase project if applicable, verify staff access, try unused/repeat/unknown tickets, prepare the backup list and export the final report afterwards.

## Project map

```
src/app/             App shell, sign-in/sign-up screens and session context
src/components/      Shared UI: dialogs, confirmations, theme switch, error boundary
src/features/        Events, new-event wizard, event page, scanner, invitations and settings
src/lib/             Supabase calls, parsers, exports, timezone and theme logic
supabase/functions/  send-invite Edge Function (emails staff invitations)
src/types.ts         Shared application types
supabase/migrations/ Tables, RLS policies and protected transactional RPCs
```

