import { useEffect, useMemo, useRef, useState } from 'react';
import { useUnsavedChanges } from '../context/useUnsavedChanges.js';
import { adjustStock, getInventoryByProduct, mapInventoryApiError } from '../lib/inventoryApi.js';
import { generateRequestId } from '../lib/requestId.js';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { SelectField } from '../components/ui/SelectField.jsx';
import { TextField } from '../components/ui/TextField.jsx';

const MAX_CHANGE_ABS = 1_000_000;
const MAX_NOTE_LENGTH = 500;

export function AdjustStockPanel({ item, apiFetch, onSuccess, onQuantityUpdated, onClose }) {
  const [reason, setReason] = useState('restock');
  const [changeInput, setChangeInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [currentQuantity, setCurrentQuantity] = useState(item.quantity);

  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [unknownOutcome, setUnknownOutcome] = useState(false);
  const [checkingStock, setCheckingStock] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const headingRef = useRef(null);
  const submitLockRef = useRef(false);
  const requestIdRef = useRef(generateRequestId());
  const failedRequestIdsRef = useRef(new Set());

  const { setDirty, confirmNavigation } = useUnsavedChanges();

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const isDirty = reason !== 'restock' || changeInput !== '' || noteInput !== '';

  useEffect(() => {
    setDirty(isDirty);
  }, [isDirty, setDirty]);

  useEffect(() => {
    return () => {
      setDirty(false);
    };
  }, [setDirty]);

  const parsedChange = useMemo(() => {
    const trimmed = changeInput.trim();
    if (!trimmed || !/^[+-]?\d+$/.test(trimmed)) {
      return null;
    }
    const num = Number(trimmed);
    return Number.isSafeInteger(num) ? num : null;
  }, [changeInput]);

  const estimatedQuantity = parsedChange !== null ? currentQuantity + parsedChange : null;

  function rotateRequestId() {
    requestIdRef.current = generateRequestId();
    setUnknownOutcome(false);
  }

  function clearFieldError(name) {
    setFieldErrors((prev) => {
      if (!prev[name]) {
        return prev;
      }
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }

  async function handleCheckCurrentStock() {
    if (checkingStock || submitting) {
      return;
    }

    setCheckingStock(true);
    try {
      const latest = await getInventoryByProduct(apiFetch, item.product_id);
      if (latest && typeof latest.quantity === 'number') {
        setCurrentQuantity(latest.quantity);
        onQuantityUpdated?.(latest);
      }
    } catch (error) {
      const mapped = mapInventoryApiError(error, { action: 'load' });
      setFormError(mapped.formError || 'Unable to reload current stock.');
    } finally {
      setCheckingStock(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitLockRef.current) {
      return;
    }

    const nextErrors = {};
    const trimmedChange = changeInput.trim();
    const trimmedNote = noteInput.trim();

    if (!trimmedChange || !/^[+-]?\d+$/.test(trimmedChange)) {
      nextErrors.change = 'Enter a whole number (for example 10 or -2)';
    } else {
      const num = Number(trimmedChange);
      if (!Number.isSafeInteger(num) || num < -MAX_CHANGE_ABS || num > MAX_CHANGE_ABS) {
        nextErrors.change = `Change must be between -${MAX_CHANGE_ABS} and ${MAX_CHANGE_ABS}`;
      } else if (num === 0) {
        nextErrors.change = 'Adjustment change cannot be zero';
      } else if (reason === 'restock' && num <= 0) {
        nextErrors.change = 'Restock adjustment change must be positive';
      } else if (reason === 'damage' && num >= 0) {
        nextErrors.change = 'Damage adjustment change must be negative';
      } else if (num < 0 && currentQuantity + num < 0) {
        nextErrors.change = 'Manual stock adjustment cannot reduce quantity below zero';
      }
    }

    if (trimmedNote.length > MAX_NOTE_LENGTH) {
      nextErrors.note = `Note must be at most ${MAX_NOTE_LENGTH} characters`;
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setFormError('');
      setUnknownOutcome(false);
      return;
    }

    setFieldErrors({});
    setFormError('');
    setUnknownOutcome(false);

    const reqId = requestIdRef.current;

    submitLockRef.current = true;
    setSubmitting(true);

    try {
      const result = await adjustStock(apiFetch, item.product_id, {
        change: Number(trimmedChange),
        reason,
        note: trimmedNote === '' ? null : trimmedNote,
        request_id: reqId
      });

      const replayed = result?.replayed === true;

      failedRequestIdsRef.current.delete(reqId);
      requestIdRef.current = generateRequestId();
      setDirty(false);
      onSuccess(result, { replayed, product: item.product });
    } catch (error) {
      failedRequestIdsRef.current.add(reqId);
      const mapped = mapInventoryApiError(error, { action: 'adjust' });
      setFieldErrors(mapped.fieldErrors);
      setFormError(mapped.formError);
      setUnknownOutcome(mapped.isNetworkError);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-label={`Adjust stock for ${item.product?.name}`}
      className="rounded-md border border-border bg-panel p-6 shadow-2xs"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-lg font-bold text-ink focus:outline-none"
          >
            Adjust stock: {item.product?.name}
          </h2>
          <p className="tabular-nums text-xs text-ink-muted">
            SKU {item.product?.sku} — Current quantity: {currentQuantity}
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={submitting}
          onClick={() => confirmNavigation(onClose)}
        >
          Close
        </Button>
      </div>

      {formError ? (
        <div className="mb-4 space-y-2">
          <Alert variant={unknownOutcome ? 'warning' : 'error'}>{formError}</Alert>
          {unknownOutcome ? (
            <div>
              <Button
                variant="secondary"
                size="sm"
                disabled={checkingStock || submitting}
                onClick={() => {
                  void handleCheckCurrentStock();
                }}
              >
                {checkingStock ? 'Checking stock...' : 'Check current stock'}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            id="adjust-reason"
            name="reason"
            label="Reason"
            value={reason}
            error={fieldErrors.reason}
            onChange={(event) => {
              setReason(event.target.value);
              clearFieldError('reason');
              clearFieldError('change');
              rotateRequestId();
            }}
          >
            <option value="restock">Restock (positive)</option>
            <option value="correction">Correction (+ or -)</option>
            <option value="damage">Damage (negative)</option>
          </SelectField>

          <TextField
            id="adjust-change"
            name="change"
            type="text"
            label="Quantity change"
            required
            value={changeInput}
            error={fieldErrors.change}
            hint={
              reason === 'restock'
                ? 'Enter a positive whole number'
                : reason === 'damage'
                  ? 'Enter a negative whole number (e.g. -2)'
                  : 'Enter a signed whole number (cannot be 0)'
            }
            onChange={(event) => {
              setChangeInput(event.target.value);
              clearFieldError('change');
              rotateRequestId();
            }}
            placeholder={reason === 'damage' ? '-2' : '10'}
          />
        </div>

        <div className="rounded-md border border-border bg-surface/60 px-4 py-3 text-sm">
          <span className="font-semibold text-ink-muted">Estimated new quantity: </span>
          <span className="tabular-nums font-bold text-ink">
            {estimatedQuantity !== null ? estimatedQuantity : '—'}
          </span>
          {estimatedQuantity !== null && estimatedQuantity < 0 ? (
            <span className="ml-2 inline-flex rounded border border-error bg-error-surface px-2 py-0.5 text-xs font-semibold text-error">
              Below zero
            </span>
          ) : null}
        </div>

        <TextField
          id="adjust-note"
          name="note"
          type="text"
          label="Note (optional)"
          value={noteInput}
          error={fieldErrors.note}
          onChange={(event) => {
            setNoteInput(event.target.value);
            clearFieldError('note');
            rotateRequestId();
          }}
          placeholder="Supplier delivery reference or recount note"
        />

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? 'Applying...' : 'Apply adjustment'}
          </Button>
          <Button
            variant="secondary"
            disabled={submitting}
            onClick={() => confirmNavigation(onClose)}
          >
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}
