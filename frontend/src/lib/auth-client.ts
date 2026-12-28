'use client';

import {useCallback, useEffect, useState} from 'react';

import {api, ApiError} from './api';
import type {PublicUser, SignInInput, SignUpInput} from './types';

export function useSession() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [isPending, setIsPending] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await api<{user: PublicUser | null}>('/api/auth/session');
      setUser(res.user);
    } catch {
      setUser(null);
    } finally {
      setIsPending(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {data: user ? {user} : null, isPending, refresh};
}

export const authClient = {
  useSession,
  async signUp(input: SignUpInput): Promise<{user?: PublicUser; error?: {message: string}}> {
    try {
      const res = await api<{user: PublicUser}>('/api/auth/sign-up', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return {user: res.user};
    } catch (err) {
      return {error: {message: err instanceof ApiError ? err.message : 'Sign-up failed'}};
    }
  },
  async signIn(input: SignInInput): Promise<{user?: PublicUser; error?: {message: string}}> {
    try {
      const res = await api<{user: PublicUser}>('/api/auth/sign-in', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return {user: res.user};
    } catch (err) {
      return {error: {message: err instanceof ApiError ? err.message : 'Sign-in failed'}};
    }
  },
  async signOut(): Promise<void> {
    await api<void>('/api/auth/sign-out', {method: 'POST'}).catch(() => undefined);
  },
};
