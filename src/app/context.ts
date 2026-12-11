import { createContext, useContext } from 'react';
import type { Profile } from '../types';
export const AppContext = createContext<{
  profile: Profile;
  /** Open invitations for the signed-in user, shown as a badge and a dashboard prompt. */
  inviteCount: number; setInviteCount: (count: number) => void; refreshInvites: () => Promise<void>;
  signOut: () => Promise<void>;
}>({ profile: { user_id: '', email: '' }, inviteCount: 0, setInviteCount: () => {}, refreshInvites: async () => {}, signOut: async () => {} });
export const useApp = () => useContext(AppContext);
