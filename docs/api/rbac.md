# Role-Based Access Control (RBAC)

## Enforcement Model

- **Authentication first**: Protected routes run `authenticate`, which verifies the `HS256` JWT and reloads the user from PostgreSQL (`users` table). Inactive or deleted users receive `401 UNAUTHORIZED`.
- **Database-authoritative role**: `authorize(...roles)` reads `req.user.role` from the reloaded database user, never from the JWT payload or request body/headers.
- **Explicit roles, no hidden hierarchy**: Every route lists all allowed roles explicitly (for example, `authorize('staff', 'admin')`). A route configured with `authorize('staff')` rejects `admin` with `403 FORBIDDEN`.
- **Non-leaky denials**: Missing `req.user` returns `401 UNAUTHORIZED`; a disallowed role returns `403 FORBIDDEN` without disclosing which roles are permitted.
- **Startup validation**: Calling `authorize()` with zero roles or an unrecognized role throws at startup.
- **No HTTP elevation**: Public registration (`POST /api/v1/auth/register`) always creates `customer` accounts. The first `admin` is created exclusively via the interactive CLI (`npm run admin:create`).

---

## Role / Permission Matrix

### Implemented Endpoints & Tooling

| Capability / Endpoint                                                 | Status      | `customer` | `staff` | `admin` | Notes                                                                                  |
| --------------------------------------------------------------------- | ----------- | ---------- | ------- | ------- | -------------------------------------------------------------------------------------- |
| `GET /api/v1/health`                                                  | Implemented | Public     | Public  | Public  | Unauthenticated health check                                                           |
| `POST /api/v1/auth/register`                                          | Implemented | Public     | —       | —       | Creates `customer` only; rejects `role`/`is_active`                                    |
| `POST /api/v1/auth/login`                                             | Implemented | Yes        | Yes     | Yes     | Issues 15m JWT + `HttpOnly` refresh cookie                                             |
| `POST /api/v1/auth/refresh`                                           | Implemented | Yes        | Yes     | Yes     | Rotates refresh token family                                                           |
| `POST /api/v1/auth/logout`                                            | Implemented | Yes        | Yes     | Yes     | Revokes refresh token family and clears cookie                                         |
| `GET /api/v1/auth/me`                                                 | Implemented | Yes        | Yes     | Yes     | Returns own safe user profile (`authenticate` only)                                    |
| `GET /api/v1/categories`, `GET /api/v1/categories/:id`                | Implemented | Public/Yes | Yes     | Yes     | Active categories for all; `include_inactive` / inactive detail requires `admin`       |
| `GET /api/v1/products`, `GET /api/v1/products/:id`                    | Implemented | Public/Yes | Yes     | Yes     | Active product + active category for non-admins; `include_inactive` requires `admin`   |
| `GET /api/v1/products/code/:code`                                     | Implemented | Public/Yes | Yes     | Yes     | Active product (and active category) by barcode or QR code; `404` otherwise            |
| `POST / PATCH /api/v1/categories`, `/api/v1/products`                 | Implemented | No         | No      | Yes     | Admin-only catalogue creation, updates, and deactivation (no hard deletes)             |
| `GET /api/v1/inventory`, `/low-stock`, `/:id`, `/movements`           | Implemented | No         | Yes     | Yes     | Staff and admin view stock levels, movement history, and active low-stock items        |
| `POST /api/v1/inventory/:productId/adjust`, `PATCH .../reorder-level` | Implemented | No         | No      | Yes     | Admin-only stock adjustments (`restock`/`correction`/`damage`) and reorder thresholds  |
| `POST /api/v1/sessions`, `GET .../current`, `POST .../:id/cancel`     | Implemented | Yes        | No      | No      | Customer-only shopping session start/resume, current lookup, and cancellation          |
| `POST /api/v1/sessions/:id/scan`                                      | Implemented | Yes        | No      | No      | Customer-only barcode/QR scanning into own active session (`scan_events`/`cart_items`) |
| `npm run admin:create` (CLI only, not an HTTP endpoint)               | Implemented | —          | —       | CLI     | Bootstraps an `admin`; refuses overwriting any user                                    |

### Inventory Adjustment Response

`POST /api/v1/inventory/:productId/adjust` returns `data.replayed` alongside the existing
`data.movement` and `data.quantity_after` fields. The value is `false` when the request creates
a new stock movement and `true` when the server returns the existing movement for a repeated
`request_id`. Clients should use this server-provided flag to distinguish a replay from a new
adjustment.

### Planned Feature Permissions (Not Yet Implemented)

| Planned Feature / Capability                                       | Status  | `customer` | `staff` | `admin` | Notes                                                          |
| ------------------------------------------------------------------ | ------- | ---------- | ------- | ------- | -------------------------------------------------------------- |
| View cart totals, update item quantities, and remove cart items    | Planned | Yes        | No      | No      | Scoped to authenticated customer's own session                 |
| View store checkout sessions and simulated IoT sensor events       | Planned | No         | Yes     | Yes     | Operational monitoring (hardware simulated in software)        |
| Override basket validation discrepancy / approve exit-gate release | Planned | No         | Yes     | Yes     | Staff/admin intervention for flagged baskets                   |
| Initiate sandbox/mock checkout payment and view own receipts       | Planned | Yes        | No      | No      | Uses sandbox/mock payment providers                            |
| Verify customer digital receipt at store exit                      | Planned | No         | Yes     | Yes     | Exit verification workflow                                     |
| View store analytics, throughput, and discrepancy reports          | Planned | No         | No      | Yes     | Admin analytics dashboard (`apps/admin-web`)                   |
| Create or manage `staff` accounts and toggle user `is_active`      | Planned | No         | No      | Yes     | Admin-only account management (no self-signup for staff/admin) |
