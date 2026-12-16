import { useEffect, useRef, useState } from 'react';
import { mapInventoryApiError, updateReorderLevel } from '../lib/inventoryApi.js';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { TextField } from '../components/ui/TextField.jsx';

const MAX_REORDER_LEVEL = 1_000_000;

export function ReorderLevelPanel({ item, apiFetch, onSaved, onClose }) {
  const [reorderInput, setReorderInput] = useState(String(item.reorder_level ?? 0));
  const [fieldError, setFieldError] = useState('');
  const [formError, setFormError] = useState('');
  const [isNetworkFailure, setIsNetworkFailure] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const headingRef = useRef(null);
  const submitLockRef = useRef(false);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitLockRef.current) {
      return;
    }

    const trimmed = reorderInput.trim();
    if (!trimmed) {
      setFieldError('Reorder level is required');
      setFormError('');
      setIsNetworkFailure(false);
      return;
    }

    if (!/^\d+$/.test(trimmed)) {
      setFieldError('Reorder level must be a non-negative whole number');
      setFormError('');
      setIsNetworkFailure(false);
      return;
    }

    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_REORDER_LEVEL) {
      setFieldError(`Reorder level must be between 0 and ${MAX_REORDER_LEVEL}`);
      setFormError('');
      setIsNetworkFailure(false);
      return;
    }

    setFieldError('');
    setFormError('');
    setIsNetworkFailure(false);
    submitLockRef.current = true;
    setSubmitting(true);

    try {
      const updated = await updateReorderLevel(apiFetch, item.product_id, {
        reorder_level: parsed
      });
      onSaved(updated);
    } catch (error) {
      const mapped = mapInventoryApiError(error, { action: 'reorder' });
      if (mapped.fieldErrors.reorder_level) {
        setFieldError(mapped.fieldErrors.reorder_level);
      }
      setFormError(mapped.formError);
      setIsNetworkFailure(mapped.isNetworkError);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-label={`Change reorder level for ${item.product?.name}`}
      className="rounded-md border border-border bg-panel p-6 shadow-2xs"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-lg font-bold text-ink focus:outline-none"
          >
            Change reorder level: {item.product?.name}
          </h2>
          <p className="tabular-nums text-xs text-ink-muted">
            SKU {item.product?.sku} — Current quantity: {item.quantity}
          </p>
        </div>
        <Button variant="secondary" size="sm" disabled={submitting} onClick={onClose}>
          Close
        </Button>
      </div>

      {formError ? (
        <div className="mb-4">
          <Alert variant={isNetworkFailure ? 'warning' : 'error'}>{formError}</Alert>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="max-w-sm space-y-4" noValidate>
        <TextField
          id="reorder-level-input"
          name="reorder_level"
          type="text"
          inputMode="numeric"
          label="Reorder level"
          required
          value={reorderInput}
          error={fieldError}
          hint="Non-negative whole number (0 or above)"
          onChange={(event) => {
            setReorderInput(event.target.value);
            setFieldError('');
          }}
        />

        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? 'Saving...' : 'Save reorder level'}
          </Button>
          <Button variant="secondary" disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}
