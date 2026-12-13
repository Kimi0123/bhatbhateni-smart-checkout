import { useEffect, useMemo, useState } from 'react';
import { AuthContext } from './authContextValue.js';
import { defaultAuthSession } from '../lib/authSession.js';

export function AuthProvider({ children, session = defaultAuthSession }) {
  const [authState, setAuthState] = useState(() => session.getState());

  useEffect(() => {
    const unsubscribe = session.subscribe((nextState) => {
      setAuthState(nextState);
    });
    const detachChannel = session.attachBroadcastChannel();

    const current = session.getState();
    if (current.status === 'loading') {
      void session.restoreSession();
    }

    return () => {
      detachChannel();
      unsubscribe();
    };
  }, [session]);

  const value = useMemo(
    () => ({
      ...authState,
      login: session.login,
      logout: session.logout,
      restoreSession: session.restoreSession,
      clearNotice: session.clearNotice,
      apiFetch: session.apiFetch,
      refreshAccessToken: session.refreshAccessToken
    }),
    [authState, session]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
