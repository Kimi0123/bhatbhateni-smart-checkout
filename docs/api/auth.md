# Authentication Contract (`/api/v1/auth`)

The Express 5 API supports two refresh-token delivery modes using the same rotation, family-locking, 7-day absolute expiry, and reuse-detection pipeline:

- **`web` (default)**: For browser clients (`admin-web`). Uses an `HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth` cookie (`refresh_token`) and never exposes refresh tokens in JSON bodies.
- **`mobile`**: For native mobile clients (such as the upcoming Flutter app) that store tokens in OS secure storage instead of browser cookies.

---

## 1. Client Type Isolation & Ambiguity Rules

Each `refresh_tokens` row records `client_type` (`'web'` or `'mobile'`, enforced by database `CHECK` constraint).

- A token issued for `'web'` cannot be refreshed or revoked in `'mobile'` mode, and a `'mobile'` token cannot be refreshed or revoked via a `'web'` cookie.
- Cross-mode attempts return generic `401 UNAUTHORIZED` (`"Invalid or expired refresh token"`), do **not** trigger reuse revocation, and leave the token usable by its rightful client.
- Requests to `/auth/refresh` and `/auth/logout` are treated as:
  - **`mobile`** only when **no** `refresh_token` cookie is sent and `refresh_token` is present in the JSON body.
  - **`web`** when a cookie is present (without a body `refresh_token`) or when neither is sent.
- Sending **both** a `refresh_token` cookie and a body `refresh_token` on `/auth/refresh` or `/auth/logout` is rejected with `400 AMBIGUOUS_REFRESH_TOKEN` and performs no rotation, revocation, or cookie clearing.
- Sending `client_type: "mobile"` on `POST /api/v1/auth/login` while also sending a `refresh_token` cookie is rejected with `400 AMBIGUOUS_CLIENT_MODE`.

---

## 2. Endpoints

All `/auth/login` and `/auth/refresh` responses include `Cache-Control: no-store`.

### `POST /api/v1/auth/login`

Request body:

```json
{
  "email": "customer@example.com",
  "password": "StrongPassword123!",
  "client_type": "mobile"
}
```

- `client_type` is optional and defaults to `"web"`.
- **`web` success (`200`)**: Sets `Set-Cookie: refresh_token=...; HttpOnly; SameSite=Strict; Path=/api/v1/auth` and returns:

```json
{
  "status": "ok",
  "data": {
    "accessToken": "<jwt>",
    "tokenType": "Bearer",
    "expiresIn": 900,
    "user": { "id": "...", "name": "...", "email": "...", "role": "customer", "is_active": true }
  }
}
```

- **`mobile` success (`200`)**: Sets **no** cookie and returns:

```json
{
  "status": "ok",
  "data": {
    "accessToken": "<jwt>",
    "tokenType": "Bearer",
    "expiresIn": 900,
    "user": { "id": "...", "name": "...", "email": "...", "role": "customer", "is_active": true },
    "refresh_token": "<opaque-token>",
    "refresh_expires_at": "2026-12-23T02:30:00.000Z"
  }
}
```

### `POST /api/v1/auth/refresh`

- **`web` request**: `Cookie: refresh_token=<token>` (no JSON body). Sets a rotated `Set-Cookie` header and returns `{ accessToken, tokenType, expiresIn }`. Clears the cookie only on `401`.
- **`mobile` request**: No cookie; JSON body `{ "refresh_token": "<token>" }`. Sets no cookie and returns:

```json
{
  "status": "ok",
  "data": {
    "accessToken": "<jwt>",
    "tokenType": "Bearer",
    "expiresIn": 900,
    "refresh_token": "<new-opaque-token>",
    "refresh_expires_at": "2026-12-23T02:30:00.000Z"
  }
}
```

Failure rules (identical for both modes):

- Replaying an already-used token revokes the entire token family and returns `401 UNAUTHORIZED`.
- Concurrent refreshes on the same token are serialized per `family_id` using a PostgreSQL advisory lock (`pg_advisory_xact_lock`); only the first succeeds, and the second triggers reuse revocation. Clients must serialize refreshes in-process and send one refresh request at a time.
- Expired tokens, revoked tokens, inactive users, and cross-mode tokens return the same generic `401 UNAUTHORIZED` (`"Invalid or expired refresh token"`).
- Transient `500` server/database errors do not rotate, revoke, or clear cookies; the same token may be retried.

### `POST /api/v1/auth/logout`

- **`web` request**: `Cookie: refresh_token=<token>`. Revokes the token family and clears `refresh_token` cookie.
- **`mobile` request**: No cookie; JSON body `{ "refresh_token": "<token>" }`. Revokes the mobile token family without touching cookies.
- Safe and idempotent (`200 { "status": "ok", "data": { "message": "Logged out" } }`), unless both a cookie and a body `refresh_token` are sent (`400 AMBIGUOUS_REFRESH_TOKEN`).

---

## 3. CORS & `Origin` Enforcement

- Native mobile clients typically omit the `Origin` header and are allowed cleanly across `/auth/login`, `/auth/refresh`, and `/auth/logout`.
- Any request that sends an `Origin` header not listed in `CORS_ORIGIN` is rejected with `403 CORS_FORBIDDEN` without touching tokens.

---

## 4. Security Notes

- Only SHA-256 hashes of refresh tokens are persisted in `refresh_tokens.token_hash`.
- Request logs (`morgan`), Zod validation errors (`VALIDATION_ERROR`), and API error responses never log or echo submitted `refresh_token` values.
