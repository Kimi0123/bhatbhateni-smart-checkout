import { useContext } from 'react';
import { UnsavedChangesContext } from './unsavedChangesContextValue.js';

export function useUnsavedChanges() {
  const ctx = useContext(UnsavedChangesContext);
  if (!ctx) {
    return {
      isDirty: false,
      setDirty: () => {},
      confirmNavigation: (action) => action?.()
    };
  }
  return ctx;
}
