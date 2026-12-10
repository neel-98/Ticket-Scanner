# Accounts, invitations and permissions

App: https://ticket-scanner.gannafour.workers.dev

People create their own accounts. Nothing needs to be set up in the Supabase dashboard for a new user. Attendees do not need accounts: their imported ticket codes are used for admission.

## One-time Supabase settings

In **Authentication → Sign In / Providers → Email**:

1. Turn **Allow new users to sign up** on.
2. Keep **Confirm email** on. Invitations are matched to a confirmed address, so this prevents someone from signing up with another person's email to take their invitation.

In **Authentication → URL Configuration**, set the Site URL to your site and add `https://YOUR_SITE/invites` to the redirect URLs.

Deploy the invitation email function once: `supabase functions deploy send-invite --project-ref YOUR_PROJECT_REF`. For reliable confirmation emails, configure your own SMTP provider under **Authentication → Emails**; the built-in service is rate-limited.

## Create an account

1. Open the app and choose **Create an account**.
2. Enter your email and a password of at least 8 characters.
3. Open the confirmation link sent to that address, then sign in.

Every account can create events straight away with **Create event**. If you forget your password, choose **Forgot your password?** on the sign-in screen.

## Who can do what

| | Event creator (organiser) | Invited check-in staff |
| --- | --- | --- |
| See the event and its guest list | Yes | Yes |
| Check guests in by scan or manually | Yes | Yes |
| Undo a check-in, enter a past admission time | Yes | No |
| Export attendance, print the list, download QR tickets | Yes | No |
| Invite, revoke or remove check-in staff | Yes | No |
| Archive, unarchive or delete the event | Yes | No |

Permissions are per event. The same account can be the organiser of its own events and check-in staff on someone else's. Accounts that are neither see nothing of the event.

## Invite check-in staff

1. Open your event and find **Check-in staff** below the guest list.
2. Enter the person's email address and choose **Invite**.
3. The app emails them a link. If it reports that the email was not sent, use **Resend** later, **Copy link** to paste the invitation link into any message, or **Write email** to open your mail app with a ready-written note.

The person opens the emailed link, which signs them in:

- **Has no account yet:** an account is created for that address and they choose a password.
- **Already has an account:** they go straight in. They can also just sign in as usual; the dashboard shows a prompt.

Under **Invitations** they choose **Accept** and the event appears in their list. An invitation only shows for the exact address you invited; if they use a different one, invite that address instead.

Use **Revoke** to cancel an invitation that has not been accepted, or **Remove** to take someone off the team. Both take effect immediately. Staff cannot be changed while the event is archived.

## Try it safely

Create an event named **TEST — Check-in practice** with a few sample tickets, invite a second address you control, and accept from a private browser window. Check in an unused ticket, then repeat it: the second attempt should show **Already checked in** with the original time. Confirm the second account sees only that event and has no Undo, export or staff controls.

## Administrators and disabling an account (optional)

The `staff_profiles` table is no longer needed for normal use. It remains for two administrative jobs, both done in the Supabase **SQL Editor** with the User UID from **Authentication → Users**.

Give an account access to every event, with organiser powers over attendance (not archive or delete, which stay with each creator):

```sql
insert into public.staff_profiles (user_id, role, active)
values ('USER_UID', 'organiser', true);
```

Block an account from all app data while preserving attendance audit history:

```sql
insert into public.staff_profiles (user_id, role, active)
values ('USER_UID', 'checkin', false)
on conflict (user_id) do update set active = false;
```

Installations that predate self-service sign-up keep working unchanged: existing organiser profiles are administrators, and check-in staff keep the events they were assigned.
