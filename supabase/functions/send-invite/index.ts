// Supabase Edge Function (Deno). Saves a check-in staff invitation and emails the invited person.
//
// Authorisation is the database's: the invitation is created by calling invite_event_staff
// with the caller's own token, so only the event's organiser gets past that step.
// The email itself is sent by Supabase Auth, so no separate mail provider is needed:
//   * no account yet .... an invitation email; its link creates the account and signs them in
//   * existing account ... a sign-in link that lands on their Invitations page
// Deploy with: supabase functions deploy send-invite
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
  const authorization = req.headers.get('Authorization');
  if (!authorization) return json(401, { error: 'Sign in to invite staff' });

  let body: { event_id?: unknown; email?: unknown; redirect_to?: unknown };
  try { body = await req.json(); } catch { return json(400, { error: 'Invalid request' }); }
  const eventId = typeof body.event_id === 'string' ? body.event_id : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  // Supabase only honours redirect URLs on the project's allow list, so this cannot send people elsewhere.
  const redirectTo = typeof body.redirect_to === 'string' ? body.redirect_to : undefined;
  if (!eventId || !email) return json(400, { error: 'Event and email are required' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

  // 1. Save the invitation as the caller. The database checks they manage the event.
  const asCaller = createClient(url, anonKey, { ...noSession, global: { headers: { Authorization: authorization } } });
  const { data: inviteId, error: inviteError } = await asCaller.rpc('invite_event_staff', { p_event_id: eventId, p_email: email });
  if (inviteError) return json(400, { error: inviteError.message });

  // 2. Email them. A failure here (for example a rate limit) keeps the saved invitation;
  //    the organiser is told and can resend or share the link themselves.
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, noSession);
  const invited = await admin.auth.admin.inviteUserByEmail(email, { redirectTo });
  if (!invited.error) return json(200, { invite_id: inviteId, email_sent: true, kind: 'new_account' });

  const exists = invited.error.code === 'email_exists' || invited.error.status === 422;
  if (!exists) return json(200, { invite_id: inviteId, email_sent: false, email_error: invited.error.message });

  const anon = createClient(url, anonKey, noSession);
  const link = await anon.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: redirectTo } });
  if (link.error) return json(200, { invite_id: inviteId, email_sent: false, email_error: link.error.message });
  return json(200, { invite_id: inviteId, email_sent: true, kind: 'existing_account' });
});
