'use client';

import type { AuthUser } from '@inventaire/shared';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { redirectToPasswordChange } from '../../lib/api';
import { fetchMe } from '../../lib/auth';
import { bindDataScope, startOfflineSync, syncNow } from '../../lib/offline/runtime';

const AuthContext = createContext<AuthUser | null>(null);

/** Checks the session once the shell is shown; an expired session sends the user to the login page. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    startOfflineSync();
    let cancelled = false;
    fetchMe()
      .then((me) => {
        if (me.mustChangePassword) {
          redirectToPasswordChange();
          return;
        }
        if (!cancelled) setUser(me);
        // The device data belongs to this account; then the catalogue is refreshed and the queue sent.
        void bindDataScope(me.dataScope)
          .then(() => syncNow())
          .catch(() => undefined);
      })
      .catch(() => {
        // 401 already redirected; other errors keep the shell usable.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return <AuthContext.Provider value={user}>{children}</AuthContext.Provider>;
}

/** The signed-in user, or null while the session is being checked. */
export function useCurrentUser(): AuthUser | null {
  return useContext(AuthContext);
}
