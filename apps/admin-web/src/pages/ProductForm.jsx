import { useEffect, useMemo, useRef, useState } from 'react';
import { useUnsavedChanges } from '../context/useUnsavedChanges.js';
import { createProduct, mapCatalogueApiError, updateProduct } from '../lib/catalogueApi.js';
import { formatPaisaAsRupees, rupeesTextToPaisa } from '../lib/price.js';
import { Alert } from '../components/ui/Alert.jsx';
import { Button } from '../components/ui/Button.jsx';
import { SelectField } from '../components/ui/SelectField.jsx';
import { TextField } from '../components/ui/TextField.jsx';

const MAX_WEIGHT_GRAMS = 1_000_000;
const MIN_CODES = 1;
const MAX_CODES = 5;

function normalizeCodesForCompare(codes) {
  return codes.map((item) => ({
    type: item.type,
    code: item.code.trim()
  }));
}

function buildInitialSnapshot(mode, product) {
  if (mode === 'edit' && product) {
    const initialCodes =
      Array.isArray(product.codes) && product.codes.length > 0
        ? product.codes.map((item) => ({ type: item.type, code: item.code }))
        : [{ type: 'barcode', code: '' }];

    return {
      category_id: product.category_id || '',
      sku: product.sku || '',
      name: product.name || '',
      description: product.description ?? '',
      price: formatPaisaAsRupees(product.price_paisa),
      weight_grams: String(product.weight_grams ?? ''),
      codes: initialCodes,
      price_paisa: product.price_paisa,
      weight_grams_int: product.weight_grams,
      descriptionNormalized: product.description ?? null,
      codesNormalized: normalizeCodesForCompare(initialCodes)
    };
  }

  const blankCodes = [{ type: 'barcode', code: '' }];
  return {
    category_id: '',
    sku: '',
    name: '',
    description: '',
    price: '',
    weight_grams: '',
    codes: blankCodes,
    price_paisa: null,
    weight_grams_int: null,
    descriptionNormalized: null,
    codesNormalized: normalizeCodesForCompare(blankCodes)
  };
}

export function ProductForm({ mode, product, categories, apiFetch, onSaved, onCancel }) {
  const initial = useMemo(() => buildInitialSnapshot(mode, product), [mode, product]);

  const categoryOptions = useMemo(() => {
    const active = categories.filter((category) => category.is_active);
    if (mode === 'edit' && product?.category_id) {
      const hasCurrent = active.some((category) => category.id === product.category_id);
      if (!hasCurrent && product.category) {
        return [product.category, ...active];
      }
      if (!hasCurrent) {
        const fromList = categories.find((category) => category.id === product.category_id);
        if (fromList) {
          return [fromList, ...active];
        }
      }
    }
    return active;
  }, [categories, mode, product]);

  const nextRowKeyRef = useRef(100);
  const [categoryId, setCategoryId] = useState(initial.category_id);
  const [sku, setSku] = useState(initial.sku);
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [price, setPrice] = useState(initial.price);
  const [weightGrams, setWeightGrams] = useState(initial.weight_grams);
  const [codeRows, setCodeRows] = useState(() =>
    initial.codes.map((item, idx) => ({
      rowKey: idx + 1,
      type: item.type,
      code: item.code
    }))
  );

  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isNetworkFailure, setIsNetworkFailure] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const { setDirty, confirmNavigation } = useUnsavedChanges();
  const submitLockRef = useRef(false);

  const isDirty = useMemo(() => {
    if (
      categoryId !== initial.category_id ||
      sku !== initial.sku ||
      name !== initial.name ||
      description !== initial.description ||
      price !== initial.price ||
      weightGrams !== initial.weight_grams
    ) {
      return true;
    }

    if (codeRows.length !== initial.codes.length) {
      return true;
    }

    return codeRows.some(
      (row, idx) => row.type !== initial.codes[idx].type || row.code !== initial.codes[idx].code
    );
  }, [categoryId, sku, name, description, price, weightGrams, codeRows, initial]);

  useEffect(() => {
    setDirty(isDirty);
  }, [isDirty, setDirty]);

  useEffect(() => {
    return () => {
      setDirty(false);
    };
  }, [setDirty]);

  useEffect(() => {
    if (!isDirty || submitting) {
      return undefined;
    }

    function handleBeforeUnload(event) {
      event.preventDefault();
    }

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isDirty, submitting]);

  function clearFieldError(key) {
    setFieldErrors((prev) => {
      if (!prev[key]) {
        return prev;
      }
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function handleAddCode() {
    if (codeRows.length >= MAX_CODES) {
      return;
    }
    nextRowKeyRef.current += 1;
    setCodeRows((prev) => [...prev, { rowKey: nextRowKeyRef.current, type: 'barcode', code: '' }]);
    clearFieldError('codes');
  }

  function handleRemoveCode(index) {
    if (codeRows.length <= MIN_CODES) {
      return;
    }
    setCodeRows((prev) => prev.filter((_, idx) => idx !== index));
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.codes;
      for (const key of Object.keys(next)) {
        if (key.startsWith('codes.')) {
          delete next[key];
        }
      }
      return next;
    });
  }

  function handleCodeChange(index, patch) {
    setCodeRows((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
    clearFieldError('codes');
    clearFieldError(`codes.${index}.code`);
    clearFieldError(`codes.${index}.type`);
  }

  function handleAttemptCancel() {
    confirmNavigation(() => onCancel());
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitLockRef.current) {
      return;
    }

    const nextErrors = {};
    const trimmedSku = sku.trim().toUpperCase();
    const trimmedName = name.trim();
    const trimmedDescription = description.trim();
    const descriptionValue = trimmedDescription === '' ? null : trimmedDescription;
    const trimmedWeight = weightGrams.trim();

    if (!categoryId) {
      nextErrors.category_id = 'Category is required';
    }
    if (!trimmedSku) {
      nextErrors.sku = 'SKU is required';
    }
    if (!trimmedName) {
      nextErrors.name = 'Product name is required';
    }

    const priceConversion = rupeesTextToPaisa(price);
    if (!priceConversion.ok) {
      nextErrors.price = priceConversion.error;
    }

    let parsedWeight = null;
    if (!trimmedWeight) {
      nextErrors.weight_grams = 'Weight is required';
    } else if (!/^\d+$/.test(trimmedWeight)) {
      nextErrors.weight_grams = 'Weight must be a whole number in grams';
    } else {
      parsedWeight = Number(trimmedWeight);
      if (
        !Number.isSafeInteger(parsedWeight) ||
        parsedWeight < 1 ||
        parsedWeight > MAX_WEIGHT_GRAMS
      ) {
        nextErrors.weight_grams = `Weight must be between 1 and ${MAX_WEIGHT_GRAMS} grams`;
      }
    }

    const normalizedCodes = normalizeCodesForCompare(codeRows);
    if (normalizedCodes.length < MIN_CODES || normalizedCodes.length > MAX_CODES) {
      nextErrors.codes = `Products require ${MIN_CODES} to ${MAX_CODES} codes`;
    } else {
      normalizedCodes.forEach((item, idx) => {
        if (!item.code) {
          nextErrors[`codes.${idx}.code`] = 'Code value is required';
        }
      });
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setFormError('');
      setIsNetworkFailure(false);
      return;
    }

    setFieldErrors({});
    setFormError('');
    setIsNetworkFailure(false);

    if (mode === 'edit') {
      const patch = {};
      if (categoryId !== initial.category_id) {
        patch.category_id = categoryId;
      }
      if (trimmedSku !== initial.sku.trim().toUpperCase()) {
        patch.sku = trimmedSku;
      }
      if (trimmedName !== initial.name.trim()) {
        patch.name = trimmedName;
      }
      if (descriptionValue !== initial.descriptionNormalized) {
        patch.description = descriptionValue;
      }
      if (priceConversion.paisa !== initial.price_paisa) {
        patch.price_paisa = priceConversion.paisa;
      }
      if (parsedWeight !== initial.weight_grams_int) {
        patch.weight_grams = parsedWeight;
      }
      if (JSON.stringify(normalizedCodes) !== JSON.stringify(initial.codesNormalized)) {
        patch.codes = normalizedCodes;
      }

      if (Object.keys(patch).length === 0) {
        setFormError('No changes to save.');
        return;
      }

      submitLockRef.current = true;
      setSubmitting(true);
      try {
        const saved = await updateProduct(apiFetch, product.id, patch);
        setDirty(false);
        onSaved(saved, 'edit');
      } catch (error) {
        const mapped = mapCatalogueApiError(error, { isSave: true });
        setFieldErrors(mapped.fieldErrors);
        setFormError(mapped.formError);
        setIsNetworkFailure(mapped.isNetworkError);
      } finally {
        submitLockRef.current = false;
        setSubmitting(false);
      }
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const saved = await createProduct(apiFetch, {
        category_id: categoryId,
        sku: trimmedSku,
        name: trimmedName,
        description: descriptionValue,
        price_paisa: priceConversion.paisa,
        weight_grams: parsedWeight,
        codes: normalizedCodes
      });
      setDirty(false);
      onSaved(saved, 'create');
    } catch (error) {
      const mapped = mapCatalogueApiError(error, { isSave: true });
      setFieldErrors(mapped.fieldErrors);
      setFormError(mapped.formError);
      setIsNetworkFailure(mapped.isNetworkError);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <section className="rounded-md border border-border bg-panel p-6 shadow-2xs">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <h2 className="text-lg font-bold text-ink">
          {mode === 'edit' ? `Edit product: ${product?.name}` : 'New product'}
        </h2>
        <Button variant="secondary" size="sm" disabled={submitting} onClick={handleAttemptCancel}>
          Back to products
        </Button>
      </div>

      {formError ? (
        <div className="mb-5">
          <Alert variant={isNetworkFailure ? 'warning' : 'error'}>{formError}</Alert>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id="product-name"
            name="name"
            label="Product name"
            required
            value={name}
            error={fieldErrors.name}
            onChange={(event) => {
              setName(event.target.value);
              clearFieldError('name');
            }}
            placeholder="Basmati Rice 5kg"
          />

          <TextField
            id="product-sku"
            name="sku"
            label="SKU"
            required
            value={sku}
            error={fieldErrors.sku}
            hint="Stored in uppercase"
            onChange={(event) => {
              setSku(event.target.value);
              clearFieldError('sku');
            }}
            placeholder="RICE-BASMATI-5KG"
          />

          <SelectField
            id="product-category"
            name="category_id"
            label="Category"
            required
            value={categoryId}
            error={fieldErrors.category_id}
            onChange={(event) => {
              setCategoryId(event.target.value);
              clearFieldError('category_id');
            }}
          >
            <option value="">Select category</option>
            {categoryOptions.map((category) => (
              <option key={category.id} value={category.id}>
                {category.is_active ? category.name : `${category.name} (inactive)`}
              </option>
            ))}
          </SelectField>

          <TextField
            id="product-price"
            name="price"
            type="text"
            inputMode="decimal"
            label="Price (Rs)"
            required
            value={price}
            error={fieldErrors.price}
            hint="Up to 2 decimal places (sent as integer paisa)"
            onChange={(event) => {
              setPrice(event.target.value);
              clearFieldError('price');
            }}
            placeholder="145.00"
          />

          <TextField
            id="product-weight"
            name="weight_grams"
            type="text"
            inputMode="numeric"
            label="Weight (grams)"
            required
            value={weightGrams}
            error={fieldErrors.weight_grams}
            onChange={(event) => {
              setWeightGrams(event.target.value);
              clearFieldError('weight_grams');
            }}
            placeholder="5000"
          />
        </div>

        <div>
          <label htmlFor="product-description" className="block text-sm font-semibold text-ink">
            Description (optional)
          </label>
          <textarea
            id="product-description"
            name="description"
            rows={3}
            value={description}
            aria-invalid={fieldErrors.description ? 'true' : undefined}
            aria-describedby={fieldErrors.description ? 'product-description-error' : undefined}
            onChange={(event) => {
              setDescription(event.target.value);
              clearFieldError('description');
            }}
            className={`mt-1.5 block w-full rounded-md border bg-panel px-3 py-2 text-sm text-ink placeholder:text-ink-muted/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine ${
              fieldErrors.description ? 'border-error' : 'border-input-border'
            }`}
            placeholder="Optional pack details"
          />
          {fieldErrors.description ? (
            <p
              id="product-description-error"
              role="alert"
              className="mt-1 text-xs font-medium text-error"
            >
              {fieldErrors.description}
            </p>
          ) : null}
        </div>

        <fieldset className="rounded-md border border-border bg-surface/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <legend className="text-sm font-semibold text-ink">
              Product codes ({codeRows.length} of {MAX_CODES})
            </legend>
            {codeRows.length < MAX_CODES ? (
              <Button variant="secondary" size="sm" onClick={handleAddCode} disabled={submitting}>
                Add code
              </Button>
            ) : null}
          </div>

          <p className="mt-1 text-xs text-ink-muted">
            Barcodes must be 8 to 14 digits (leading zeros are preserved). QR codes allow URL-safe
            characters.
          </p>

          {fieldErrors.codes ? (
            <p role="alert" className="mt-2 text-xs font-medium text-error">
              {fieldErrors.codes}
            </p>
          ) : null}

          <div className="mt-3 space-y-3">
            {codeRows.map((row, idx) => (
              <div
                key={row.rowKey}
                className="grid gap-3 rounded-md border border-border bg-panel p-3 sm:grid-cols-[140px_1fr_auto] sm:items-start"
              >
                <SelectField
                  id={`code-type-${idx}`}
                  label={`Code ${idx + 1} type`}
                  value={row.type}
                  error={fieldErrors[`codes.${idx}.type`]}
                  onChange={(event) => {
                    handleCodeChange(idx, { type: event.target.value });
                  }}
                >
                  <option value="barcode">Barcode</option>
                  <option value="qr">QR</option>
                </SelectField>

                <TextField
                  id={`code-value-${idx}`}
                  type="text"
                  inputMode={row.type === 'barcode' ? 'numeric' : 'text'}
                  label={`Code ${idx + 1} value`}
                  value={row.code}
                  error={fieldErrors[`codes.${idx}.code`]}
                  onChange={(event) => {
                    handleCodeChange(idx, { code: event.target.value });
                  }}
                  placeholder={row.type === 'barcode' ? '2001234567893' : 'BB-SKU-001'}
                />

                <div className="sm:pt-6">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={submitting || codeRows.length <= MIN_CODES}
                    onClick={() => handleRemoveCode(idx)}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting
              ? mode === 'edit'
                ? 'Saving...'
                : 'Creating...'
              : mode === 'edit'
                ? 'Save product'
                : 'Create product'}
          </Button>
          <Button variant="secondary" disabled={submitting} onClick={handleAttemptCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}
