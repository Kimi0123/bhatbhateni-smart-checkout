# Scanning and Cart Items API

## Role Access

`POST /api/v1/sessions/:id/scan` requires `authenticate` and `authorize('customer')` and is strictly scoped to the authenticated customer's own shopping session.

- Missing/invalid token or deactivated user: `401 UNAUTHORIZED`
- `staff` or `admin` token: `403 FORBIDDEN`
- Missing session or another customer's session: `404 NOT_FOUND`

---

## Endpoint

`POST /api/v1/sessions/:id/scan`

### Request Body (Strict)

```json
{
  "code": "0012345678905",
  "source": "camera",
  "client_event_id": "evt_1001",
  "confirm_duplicate": false
}
```

- `code`: required string, trimmed before validation/storage, length `1..128`, control characters rejected. Leading zeros in numeric barcodes (such as `"0012345678905"`) are preserved.
- `source`: `"camera"` or `"manual"`.
- `client_event_id`: required string matching `^[A-Za-z0-9_-]{1,64}$`.
- `confirm_duplicate`: optional boolean (defaults to `false`).
- Unknown fields are rejected with `400 VALIDATION_ERROR`. Validation errors never echo submitted request values, and request logs never write scan payloads or tokens.

### Success Response (`200 OK`)

```json
{
  "status": "ok",
  "data": {
    "outcome": "added",
    "replayed": false,
    "session": {
      "id": "...",
      "status": "active",
      "started_at": "...",
      "last_activity_at": "...",
      "expires_at": "...",
      "ended_at": null
    },
    "product": {
      "id": "...",
      "name": "Example Cereal",
      "sku": "CRL-001",
      "unit_price_paisa": 12500
    },
    "cart_item": {
      "product_id": "...",
      "quantity": 1,
      "line_total_paisa": 12500
    }
  }
}
```

- Monetary values (`unit_price_paisa`, `line_total_paisa`) use exact integer arithmetic (`unit_price_paisa * quantity`).
- Live product prices are read from the catalogue on every scan and replay.

### Outcomes

| `outcome`             | Cart Change | `product` / `cart_item` Included       | Meaning                                                                                                                                        |
| --------------------- | ----------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `added`               | `+1` unit   | Yes                                    | Product matched and incremented in `cart_items`                                                                                                |
| `confirm_duplicate`   | None        | Yes (`cart_item` reflects current row) | Same **product** had an `added` event in this session within the `3` second database-clock window and `confirm_duplicate` was `false`          |
| `unknown_code`        | None        | No                                     | Code does not match any `product_codes` record                                                                                                 |
| `product_unavailable` | None        | No                                     | Matched product or its category is inactive (`product_id` stored internally on `scan_events` only; response does not reveal which is inactive) |
| `quantity_limit`      | None        | Yes (`cart_item.quantity` is `50`)     | Cart line is already at `CART_ITEM_MAX_QUANTITY` (`50`)                                                                                        |

### Duplicate Window Rules

- `SCAN_DUPLICATE_WINDOW_SECONDS = 3` (evaluated strictly using PostgreSQL `CURRENT_TIMESTAMP`).
- Duplicate detection compares resolved `product_id` within the same `session_id` and only considers prior events with `outcome = 'added'`.
- Scanning a product's barcode and then its QR code within 3 seconds triggers `confirm_duplicate` unless `confirm_duplicate: true` is sent.
- Repeated `unknown_code` scans never trigger `confirm_duplicate`.

---

## Processing Order, Idempotency & State Checks

Every request locks the customer's advisory session lock (`shopping_session:<userId>`) and then the `shopping_sessions` row (`FOR UPDATE`), matching `cancelSession`:

1. **Ownership (`404 NOT_FOUND`)** if the session does not exist or belongs to another customer.
2. **Idempotency replay** before session state or limit checks:
   - Matching `(session_id, client_event_id)` with identical `(code, source, confirm_duplicate)` returns `200` with `replayed: true`, the original `outcome`, and the **current** `cart_item` quantity for that product — even if the session has since expired, been cancelled, or moved to `checkout`, without mutating any row.
   - Mismatched `(code, source, confirm_duplicate)` for an existing `client_event_id` returns `409 IDEMPOTENCY_CONFLICT` without echoing submitted values.
3. **Session state**:
   - Overdue `active` sessions (`expires_at <= CURRENT_TIMESTAMP`) are committed as `expired` with `ended_at` before returning `409 SESSION_EXPIRED`.
   - Already `expired` sessions return `409 SESSION_EXPIRED`.
   - Other non-active sessions (`checkout`, `paid`, `completed`, `cancelled`) return `409 SESSION_NOT_ACTIVE`.
4. **Abuse limits**:
   - Per-session cap of `500` `scan_events` (`SESSION_SCAN_MAX_EVENTS`); further new events return `429 SCAN_LIMIT_REACHED` without writing a row.
   - Per-customer HTTP rate limit of `120` scan requests per minute (`429 RATE_LIMIT_EXCEEDED`, tracked in memory per server process and reset on restart).

---

## Database Integrity & Append-Only Audit Log

- `cart_items`: unique `(session_id, product_id)`, `CHECK (quantity BETWEEN 1 AND 50)`.
- `scan_events`: unique `(session_id, client_event_id)`, composite index `(session_id, product_id, created_at)`.
- Row-level trigger `scan_events_append_only` rejects `UPDATE` and `DELETE` on `scan_events` (like `stock_movements`, it does not block `TRUNCATE` or owner DDL).
