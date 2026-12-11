import { createContext, useContext } from 'react';
import type { Profile } from '../types';
export const AppContext = createContext<{
  profile: Profile;
  /** Open invitations for the signed-in user, shown as a badge and a dashboard prompt. */
  inviteCount: number; refreshInvites: () => Promise<void>;
  signOut: () => Promise<void>;
}>({ profile: { user_id: '', email: '', admin: false }, inviteCount: 0, refreshInvites: async () => {}, signOut: async () => {} });
export const useApp = () => useContext(AppContext);
