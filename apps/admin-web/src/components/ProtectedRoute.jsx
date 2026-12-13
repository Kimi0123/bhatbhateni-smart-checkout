import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth.js';
import { isAllowedAdminRole } from '../lib/authSession.js';
import { Alert } from './ui/Alert.jsx';
import { Button } from './ui/Button.jsx';
import { LoadingState } from './ui/StatePanel.jsx';

export function ProtectedRoute() {
  const { status, user, notice, restoreSession } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-surface px-4 text-ink">
        <LoadingState message="Checking session..." />
      </main>
    );
  }

  if (status === 'error') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-surface px-4 text-ink">
        <section className="w-full max-w-md rounded-md border border-border bg-panel p-6 shadow-xs">
          <h1 className="text-xl font-bold text-ink">Unable to verify session</h1>
          <div className="mt-4">
            <Alert variant="error">
              {notice?.message || 'Unable to reach the API server. Please try again.'}
            </Alert>
          </div>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button
              variant="primary"
              onClick={() => {
                void restoreSession({ force: true });
              }}
            >
              Retry connection
            </Button>
            <a
              href="/login"
              className="inline-flex items-center justify-center rounded-md border border-border bg-panel px-4 py-2 text-sm font-semibold text-ink transition hover:bg-pine-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine"
            >
              Go to sign in
            </a>
          </div>
        </section>
      </main>
    );
  }

  if (status !== 'authenticated' || !user || !isAllowedAdminRole(user.role)) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <Outlet />;
}
