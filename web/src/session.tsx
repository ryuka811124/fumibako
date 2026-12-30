import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { api, ApiError, setUnauthorizedHandler } from './api';
import type { Me } from './types';

const Ctx = createContext<{ me: Me | null; ready: boolean; refresh: () => void }>({ me: null, ready: false, refresh: () => {} });

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['me'],
    queryFn: () => api<Me>('/me').catch((e) => (e instanceof ApiError && e.status === 401 ? null : Promise.reject(e))),
    staleTime: 30_000,
    refetchInterval: 60_000
  });
  useEffect(() => setUnauthorizedHandler(() => qc.setQueryData(['me'], null)), [qc]);
  return <Ctx.Provider value={{ me: q.data ?? null, ready: !q.isLoading, refresh: () => void qc.invalidateQueries({ queryKey: ['me'] }) }}>{children}</Ctx.Provider>;
}

export const useSession = () => useContext(Ctx);
export function useMe(): Me {
  const { me } = useSession();
  if (!me) throw new Error('not signed in');
  return me;
}
