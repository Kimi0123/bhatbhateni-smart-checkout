import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/useAuth.js';
import { UnsavedChangesProvider } from '../context/UnsavedChangesContext.jsx';
import { useUnsavedChanges } from '../context/useUnsavedChanges.js';
import { Button } from './ui/Button.jsx';

const NAV_ITEMS = [
  { to: '/', label: 'Home', end: true },
  { to: '/products', label: 'Products', end: false },
  { to: '/categories', label: 'Categories', end: false },
  { to: '/stock', label: 'Stock', end: false }
];

const sidebarLinkBase =
  'flex items-center rounded-md px-3 py-2 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-label-yellow';

function getSidebarLinkClass({ isActive }) {
  return isActive
    ? `${sidebarLinkBase} bg-panel font-semibold text-pine`
    : `${sidebarLinkBase} text-white/90 hover:bg-pine-hover hover:text-white`;
}

export function Layout() {
  return (
    <UnsavedChangesProvider>
      <LayoutShell />
    </UnsavedChangesProvider>
  );
}

function LayoutShell() {
  const { user, logout } = useAuth();
  const { confirmNavigation } = useUnsavedChanges();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const menuButtonRef = useRef(null);

  const closeMobileMenu = useCallback(() => {
    setMobileMenuOpen(false);
    menuButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) {
      return undefined;
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMobileMenu();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileMenuOpen, closeMobileMenu]);

  async function handleLogout() {
    setIsLoggingOut(true);
    try {
      await logout();
    } finally {
      setIsLoggingOut(false);
    }
  }

  return (
    <div className="flex min-h-screen bg-surface text-ink">
      <aside className="hidden bg-pine text-white md:sticky md:top-0 md:flex md:h-screen md:w-60 md:shrink-0 md:flex-col">
        <div className="border-b border-white/15 px-5 py-5">
          <p className="text-base font-bold tracking-tight text-white">Store Back Office</p>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 space-y-1 px-3 py-4">
          {NAV_ITEMS.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={getSidebarLinkClass}>
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-border bg-panel">
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-8">
            <div className="flex items-center gap-3 md:hidden">
              <Button
                ref={menuButtonRef}
                variant="secondary"
                size="sm"
                aria-expanded={mobileMenuOpen}
                aria-controls="mobile-nav-drawer"
                onClick={() => {
                  setMobileMenuOpen((open) => !open);
                }}
              >
                Menu
              </Button>
              <span className="text-sm font-bold text-ink">Store Back Office</span>
            </div>

            <div className="ml-auto flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 text-sm text-ink">
                <span className="font-semibold text-ink">{user?.name}</span>
                <span className="rounded border border-border bg-surface px-2 py-0.5 text-xs font-semibold text-pine uppercase">
                  {user?.role}
                </span>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={isLoggingOut}
                onClick={() => {
                  confirmNavigation(() => {
                    void handleLogout();
                  });
                }}
              >
                {isLoggingOut ? 'Signing out...' : 'Log out'}
              </Button>
            </div>
          </div>
        </header>

        {mobileMenuOpen ? (
          <div className="fixed inset-0 z-40 flex md:hidden">
            <div aria-hidden="true" className="fixed inset-0 bg-ink/40" onClick={closeMobileMenu} />
            <div
              id="mobile-nav-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Mobile navigation"
              className="relative z-10 flex h-full w-64 flex-col bg-pine text-white shadow-xl"
            >
              <div className="flex items-center justify-between border-b border-white/15 px-5 py-4">
                <span className="text-base font-bold text-white">Store Back Office</span>
                <button
                  type="button"
                  onClick={closeMobileMenu}
                  className="rounded border border-white/25 px-2.5 py-1 text-xs font-semibold text-white hover:bg-pine-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-label-yellow"
                >
                  Close
                </button>
              </div>
              <nav aria-label="Mobile primary navigation" className="flex-1 space-y-1 px-3 py-4">
                {NAV_ITEMS.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={closeMobileMenu}
                    className={getSidebarLinkClass}
                  >
                    {item.label}
                  </NavLink>
                ))}
              </nav>
            </div>
          </div>
        ) : null}

        <main className="flex-1 px-4 py-6 sm:px-8 sm:py-8">
          <div className="w-full max-w-6xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
