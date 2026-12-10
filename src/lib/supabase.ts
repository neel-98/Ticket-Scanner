import { createClient, FunctionsHttpError } from '@supabase/supabase-js';
import type { Attendee, CheckInResult, EventRecord, ImportAttendee, Invite, TeamMember } from '../types';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
// Email links (invitation, password reset) return with their outcome in the URL fragment.
// Read it before the client consumes and clears it.
const linkParams = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.hash.slice(1));
/** 'invite' or 'recovery' when the page was opened from such an email: the user must choose a password. */
export const authLinkType = linkParams.get('type');
/** Set when an email link was rejected, for example because it expired or was already used. */
export const authLinkError = linkParams.get('error_description');
export const supabase = url && key ? createClient(url, key) : null;
export function client() {
  if (!supabase) throw new Error('Connect a Supabase project to use Entrydesk.');
  return supabase;
}
export function message(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) return String(error.message);
  return 'Something went wrong. Please try again.';
}
export async function listEvents(): Promise<EventRecord[]> {
  const { data, error } = await client().rpc('list_events');
  if (error) throw error;
  return data ?? [];
}
export async function getAttendees(eventId: string): Promise<Attendee[]> {
  // PostgREST defaults to 1,000 rows. Paginate instead of truncating large events.
  const all: Attendee[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client().from('attendees').select('*')
      .eq('event_id', eventId).order('name').order('id').range(offset, offset + 499);
    if (error) throw error;
    all.push(...data);
    if (data.length < 500) return all;
  }
}
export async function importEvent(details: { name: string; event_date: string; timezone: string; venue: string }, attendees: ImportAttendee[], requestId: string): Promise<string> {
  const { data, error } = await client().rpc('import_event', {
    p_name: details.name, p_event_date: details.event_date, p_timezone: details.timezone,
    p_venue: details.venue || null, p_attendees: attendees, p_request_id: requestId,
  });
  if (error) throw error;
  return data;
}
export async function checkIn(eventId: string, code: string, requestId: string, method: 'qr' | 'manual', admissionTime: string | null = null): Promise<CheckInResult> {
  const { data, error } = await client().rpc('check_in_ticket', {
    p_event_id: eventId, p_ticket_code: code, p_request_id: requestId,
    p_method: method, p_admission_time: admissionTime,
  });
  if (error) throw error;
  return data;
}
async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await client().rpc(name, args);
  if (error) throw error;
  return data as T;
}
/** Open invitations addressed to the signed-in user's confirmed email. */
export const listMyInvites = async () => (await rpc<Invite[] | null>('list_my_invites')) ?? [];
/** Accepts an invitation and returns the event's ID. */
export const acceptInvite = (inviteId: string) => rpc<string>('accept_event_invite', { p_invite_id: inviteId });
export const declineInvite = (inviteId: string) => rpc<null>('decline_event_invite', { p_invite_id: inviteId });
export const listEventTeam = async (eventId: string) => (await rpc<TeamMember[] | null>('list_event_team', { p_event_id: eventId })) ?? [];
/**
 * Saves an invitation and emails the invited person through the `send-invite` Edge Function.
 * Sending again for the same address reuses the invitation and resends the email.
 * If the function is not deployed, the invitation is still saved and `emailed` is false,
 * so the organiser can share the link themselves.
 */
export async function inviteStaff(eventId: string, email: string): Promise<{ emailed: boolean; reason?: string }> {
  const { data, error } = await client().functions.invoke('send-invite', {
    body: { event_id: eventId, email, redirect_to: `${window.location.origin}/invites` },
  });
  if (!error) return { emailed: !!data?.email_sent, reason: data?.email_error };
  if (error instanceof FunctionsHttpError) {
    const response = error.context as Response;
    if (response.status !== 404) {
      const body = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(body?.error ?? 'Unable to send the invitation.');
    }
  }
  await rpc<string>('invite_event_staff', { p_event_id: eventId, p_email: email });
  return { emailed: false, reason: 'Email sending is not set up.' };
}
export const revokeInvite = (inviteId: string) => rpc<null>('revoke_event_invite', { p_invite_id: inviteId });
export const removeStaff = (eventId: string, userId: string) => rpc<null>('remove_event_staff', { p_event_id: eventId, p_user_id: userId });
/** The page an invited person should open. Signed-out visitors get the sign-up form with their address filled in. */
export function inviteLink(email: string): string {
  return `${window.location.origin}/invites?email=${encodeURIComponent(email)}`;
}
