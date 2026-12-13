import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/useAuth.js';

const navLinkBase =
  'rounded-lg px-3 py-2 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400';

function getNavLinkClass({ isActive }) {
  return isActive
    ? `${navLinkBase} bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40`
    : `${navLinkBase} text-slate-300 hover:bg-slate-800 hover:text-white`;
}

export function Layout() {
  const { user, logout } = useAuth();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  async function handleLogout() {
    setIsLoggingOut(true);
    try {
      await logout();
    } finally {
      setIsLoggingOut(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/90">
        <div className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
            <div>
              <p className="text-xs font-semibold tracking-wider text-emerald-400 uppercase">
                Bhatbhateni Smart Checkout
              </p>
              <p className="text-sm font-medium text-slate-200">Operations Portal</p>
            </div>

            <nav aria-label="Primary navigation" className="flex flex-wrap items-center gap-1.5">
              <NavLink to="/" end className={getNavLinkClass}>
                Home
              </NavLink>
              <NavLink to="/products" className={getNavLinkClass}>
                Products
              </NavLink>
              <NavLink to="/stock" className={getNavLinkClass}>
                Stock
              </NavLink>
            </nav>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-3 sm:border-t-0 sm:pt-0">
            <div className="text-xs text-slate-300">
              <span className="font-medium text-white">{user?.name}</span>{' '}
              <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-emerald-300 uppercase">
                {user?.role}
              </span>
            </div>
            <button
              type="button"
              disabled={isLoggingOut}
              onClick={() => {
                void handleLogout();
              }}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-100 transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isLoggingOut ? 'Signing out...' : 'Log out'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
