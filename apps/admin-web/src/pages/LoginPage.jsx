import { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth.js';
import { isAllowedAdminRole } from '../lib/authSession.js';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { LoadingState } from '../components/ui/StatePanel.jsx';
import { TextField } from '../components/ui/TextField.jsx';

export function LoginPage() {
  const { status, user, notice, login, clearNotice } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (status === 'authenticated' && user && isAllowedAdminRole(user.role)) {
    const targetPath = location.state?.from?.pathname;
    const safeTarget =
      typeof targetPath === 'string' && targetPath.startsWith('/') && targetPath !== '/login'
        ? targetPath
        : '/';
    return <Navigate to={safeTarget} replace />;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setErrorMessage('');
    clearNotice();
    setIsSubmitting(true);

    try {
      await login({
        email: email.trim(),
        password
      });
    } catch (error) {
      setErrorMessage(error?.message || 'Unable to sign in. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  const activeAlert = errorMessage
    ? { type: 'error', message: errorMessage }
    : notice?.message
      ? notice
      : null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface px-4 py-8 text-ink">
      <div className="w-full max-w-md rounded-md border border-border bg-panel p-6 shadow-xs sm:p-8">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Store Back Office</h1>
        <p className="mt-1 text-sm text-ink-muted">Sign in with a staff or admin account.</p>

        {status === 'loading' ? (
          <div className="mt-5">
            <LoadingState message="Checking existing session..." />
          </div>
        ) : null}

        {activeAlert ? (
          <div className="mt-5">
            <Alert variant={activeAlert.type}>{activeAlert.message}</Alert>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <TextField
            id="email"
            name="email"
            type="email"
            label="Email address"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
            }}
            placeholder="staff@example.com"
          />

          <TextField
            id="password"
            name="password"
            type="password"
            label="Password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
            }}
            placeholder="Enter your password"
          />

          <Button
            type="submit"
            variant="primary"
            disabled={isSubmitting || status === 'loading'}
            className="mt-2 w-full"
          >
            {isSubmitting ? 'Signing in...' : 'Sign in'}
          </Button>
        </form>
      </div>
    </main>
  );
}
