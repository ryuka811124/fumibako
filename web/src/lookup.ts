import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Lookup } from './types';

/** Departments, types, partners, people and libraries for forms and pickers. */
export const useLookup = () => useQuery({ queryKey: ['lookup'], queryFn: () => api<Lookup>('/lookup'), staleTime: 60_000 });
