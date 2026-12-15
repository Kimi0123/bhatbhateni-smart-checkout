import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { useAuth } from './useAuth.js';
import { UnsavedChangesContext } from './unsavedChangesContextValue.js';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.jsx';

export function UnsavedChangesProvider({ children }) {
  const { status } = useAuth();
  const [isDirty, setIsDirtyState] = useState(false);
  const [pendingDialogOpen, setPendingDialogOpen] = useState(false);

  const isDirtyRef = useRef(false);
  const statusRef = useRef(status);
  const pendingActionRef = useRef(null);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const setDirty = useCallback((nextDirty) => {
    const normalized = Boolean(nextDirty);
    isDirtyRef.current = normalized;
    setIsDirtyState(normalized);
  }, []);

  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (statusRef.current !== 'authenticated') {
      return false;
    }
    if (!isDirtyRef.current) {
      return false;
    }
    return (
      currentLocation.pathname !== nextLocation.pathname ||
      currentLocation.search !== nextLocation.search
    );
  });

  useEffect(() => {
    if (status !== 'authenticated') {
      isDirtyRef.current = false;
      pendingActionRef.current = null;
    }
  }, [status]);

  const confirmNavigation = useCallback((action) => {
    if (statusRef.current !== 'authenticated' || !isDirtyRef.current) {
      action?.();
      return;
    }
    pendingActionRef.current = action;
    setPendingDialogOpen(true);
  }, []);

  const dialogOpen =
    status === 'authenticated' && (blocker.state === 'blocked' || pendingDialogOpen);

  const handleStay = useCallback(() => {
    pendingActionRef.current = null;
    setPendingDialogOpen(false);
    if (blocker.state === 'blocked') {
      blocker.reset();
    }
  }, [blocker]);

  const handleDiscard = useCallback(() => {
    isDirtyRef.current = false;
    setIsDirtyState(false);
    const pendingAction = pendingActionRef.current;
    pendingActionRef.current = null;
    setPendingDialogOpen(false);

    if (blocker.state === 'blocked') {
      blocker.proceed();
      return;
    }
    pendingAction?.();
  }, [blocker]);

  const value = useMemo(
    () => ({
      isDirty,
      setDirty,
      confirmNavigation
    }),
    [isDirty, setDirty, confirmNavigation]
  );

  return (
    <UnsavedChangesContext.Provider value={value}>
      {children}
      <ConfirmDialog
        open={dialogOpen}
        title="Discard unsaved changes?"
        description="You have unsaved changes in this product form. Leaving now will discard them."
        confirmLabel="Discard changes"
        cancelLabel="Stay"
        confirmVariant="danger"
        onConfirm={handleDiscard}
        onCancel={handleStay}
      />
    </UnsavedChangesContext.Provider>
  );
}
