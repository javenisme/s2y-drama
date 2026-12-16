import { createContext, useContext } from 'react';
export type Account = { userId: string; email?: string; firstName?: string; credits: number | null };
export const AccountContext = createContext<{ account: Account | null; refresh: () => Promise<void> }>({ account: null, refresh: async () => {} });
export const useDispikeAccount = () => useContext(AccountContext);
