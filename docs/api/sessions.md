# Shopping Sessions API (`/api/v1/sessions`)

Customer-only endpoints for managing an in-store self-checkout shopping session.

- Authentication & role: every route requires `authenticate` + `authorize('customer')`.
  - Unauthenticated or deactivated accounts receive `401 UNAUTHORIZED`.
  - `staff` and `admin` accounts receive `403 FORBIDDEN`.
- All timestamps use PostgreSQL `TIMESTAMPTZ` computed from a single transaction database clock (`CURRENT_TIMESTAMP`).
- Session responses never include `user_id`; only `{ id, status, started_at, last_activity_at, expires_at, ended_at }` are returned.

---

## 1. Status Lifecycle & Constraints

Valid `status` values (enforced by database `CHECK`):

- Open statuses (at most **one** per user via partial unique index `shopping_sessions_one_open_per_user`):
  - `active`
  - `checkout` (reserved for upcoming checkout workflow)
- Closed statuses (`ended_at` is required to be non-null; open statuses require `ended_at IS NULL`):
  - `paid`
  - `completed`
  - `cancelled`
  - `expired`

Idle timeout: **2 hours** (`SESSION_IDLE_TIMEOUT_SECONDS = 7200`). Expiry is checked on every session access inside the same transaction before responding: any open session past `expires_at` transitions to `expired` with `ended_at` set.

---

## 2. Endpoints

### `POST /api/v1/sessions`

Starts a new `'active'` shopping session (`201 Created`) or resumes the caller's existing valid open session (`200 OK`).

- Request body: optional empty JSON object `{}` or no body. Any fields return `400 VALIDATION_ERROR`.
- On resume, updates `last_activity_at` and extends `expires_at` by 2 hours from the transaction timestamp.
- If the previous open session had already passed `expires_at`, transitions it to `expired` and creates a fresh `'active'` session (`201`).
- Concurrent starts by the same customer are serialized and handle partial unique-index races cleanly without `500` errors.

### `GET /api/v1/sessions/current`

Returns the customer's current open session (`200 OK`) or `404 NOT_FOUND` if none exists (or if the open session has expired, after committing its transition to `'expired'`).

- Does **not** modify `last_activity_at` or `expires_at`.

### `POST /api/v1/sessions/:id/cancel`

Cancels an open shopping session (`status: 'cancelled'`, sets `ended_at`).

- Path parameter `:id` must be a valid UUID (`400 VALIDATION_ERROR` otherwise).
- Request body: optional empty JSON object `{}` or no body (`400 VALIDATION_ERROR` if any field is provided).
- Returns `404 NOT_FOUND` if the session does not exist or belongs to another customer.
- Returns `409 SESSION_NOT_CANCELLABLE` if status is `'paid'` or `'completed'`.
- Safe and idempotent to call repeatedly on `'cancelled'` (returns `200 OK`).
- Note: Cancelling `'checkout'` is currently permitted until checkout/payment integration adds payment existence guards.

---

## 3. Out of Scope in S2-2

Cart items, scanning, checkout transitions, and payment processing are not implemented in S2-2.
