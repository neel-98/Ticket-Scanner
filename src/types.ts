/** The signed-in account. `admin` marks a legacy organiser profile with access to every event. */
export interface Profile { user_id: string; email: string; admin: boolean }
export interface EventRecord {
  id: string; name: string; event_date: string; timezone: string; venue: string | null;
  archived_at: string | null; created_by: string; created_at: string;
  /** True for the event's creator (and administrators): undo, exports, staff and reconciliation. */
  can_manage: boolean; attendee_count: number; checked_in_count: number;
}
export interface Attendee {
  id: string; event_id: string; ticket_code: string; name: string; email: string | null;
  checked_in_at: string | null; checked_in_by: string | null;
  checkin_method: 'qr' | 'manual' | null; version: number;
}
export interface ImportAttendee { ticket_code: string; name: string; email: string | null }
export interface CheckInResult {
  status: 'checked_in' | 'already_checked_in' | 'not_found';
  name?: string; checked_in_at?: string;
}
export interface Invite {
  id: string; event_id: string; event_name: string; event_date: string; venue: string | null;
  invited_by_email: string | null; created_at: string;
}
/** A check-in staff member (`id` is their user ID) or an open invitation (`id` is the invitation ID). */
export interface TeamMember { kind: 'staff' | 'invite'; id: string; email: string; since: string }
