import { createContext, useContext } from 'react';
import type { Profile } from '../types';
export const AppContext = createContext<{
  profile: Profile; demo: boolean;
  /** Open invitations for the signed-in user, shown as a badge and a dashboard prompt. */
  inviteCount: number; refreshInvites: () => Promise<void>;
}>({ profile: { user_id: '', email: '', admin: false }, demo: false, inviteCount: 0, refreshInvites: async () => {} });
export const useApp = () => useContext(AppContext);
