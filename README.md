# Smart Self-Checkout and Digital Shopping System — Bhatbhateni Supermarket

An academic BSc (Hons) Computing final-year project prototype for a smart self-checkout and digital shopping system at Bhatbhateni Supermarket using simulated IoT hardware, sandbox/mock payment providers, and operational analytics. This is an in-store self-checkout prototype rather than an e-commerce storefront.

## Project Status

**Sprint 0 — Repository Foundation Only**

Only the repository skeleton, local PostgreSQL container setup, Express 5 health-check API, React + Tailwind admin web health-status placeholder, CI pipeline, and architectural baseline exist right now.

- IoT scanning and basket validation hardware will be **simulated in software** (`tools/device-simulator`, upcoming).
- Payments will use **sandbox or mock providers** (upcoming).
- No authentication, domain models, business workflows, or customer mobile app have been implemented yet.

## Repository Layout

```text
apps/
  api/                  Express 5 REST API (ES modules, Sequelize 6, PostgreSQL 17)
  admin-web/            React + Vite + Tailwind CSS admin dashboard
tools/
  device-simulator/     Placeholder for future software IoT device simulator
tests/
  load/                 Placeholder for future load/performance tests
docs/
  adr/                  Architecture Decision Records
  api/                  API specifications (upcoming)
  diagrams/             System diagrams (upcoming)
  requirements/         Requirements documentation (upcoming)
  research/             Research notes (upcoming)
  testing/              Test plans and reports (upcoming)
```

## Prerequisites

- **Node.js** `26.x` (tested on `v26.15.0`)
- **npm** `11.x`
- **Git** `2.44+`
- **Docker** with **Docker Compose**

## Local Setup (PowerShell or Command Prompt)

1. **Copy environment variable templates** (do not commit `.env` files):

   PowerShell:

   ```powershell
   Copy-Item .env.example .env
   Copy-Item apps\api\.env.example apps\api\.env
   Copy-Item apps\admin-web\.env.example apps\admin-web\.env
   ```

   Command Prompt:

   ```cmd
   copy .env.example .env
   copy apps\api\.env.example apps\api\.env
   copy apps\admin-web\.env.example apps\admin-web\.env
   ```

2. **Align database settings between root `.env` and `apps/api/.env`**:

   The Docker Compose container reads the root `.env`, while both the API runtime (`src/config/env.js`) and `sequelize-cli` (`src/db/config.cjs`) read `apps/api/.env`. These values **must match**:

   | Root `.env` (Docker Compose) | `apps/api/.env` (API & Sequelize CLI) |
   | ---------------------------- | ------------------------------------- |
   | `POSTGRES_PORT`              | `DB_PORT`                             |
   | `POSTGRES_DB`                | `DB_NAME`                             |
   | `POSTGRES_USER`              | `DB_USER`                             |
   | `POSTGRES_PASSWORD`          | `DB_PASSWORD`                         |

   Set `DB_HOST=127.0.0.1` in `apps/api/.env` (the Compose database binds to `127.0.0.1` only).
   Set `JWT_SECRET` in `apps/api/.env` to a unique secret of at least 32 characters (outside `NODE_ENV=test`, the API refuses to start if `JWT_SECRET` matches the `.env.example` placeholder).

   > **Auth Limitations**:
   >
   > - `POST /api/v1/auth/register` and `POST /api/v1/auth/login` use separate `express-rate-limit` instances (`skipSuccessfulRequests: true` on login only). Limits are tracked **per IP** in an **in-memory store**, so counters reset when the API process restarts.
   > - `POST /api/v1/auth/register` returns HTTP `409` on duplicate email, which reveals that an email address is already registered.
   > - Refresh token rotation serializes per token family: two simultaneous `POST /api/v1/auth/refresh` requests from the same client trigger reuse detection on the second request and log that session out.
   > - **Same-hostname cookie requirement (`localhost` vs `127.0.0.1`)**: `apps/admin-web` and `apps/api` must be accessed on the same hostname (`http://localhost:5173` talking to `http://localhost:4000`, never mixing `localhost` with `127.0.0.1`). Because the refresh cookie uses `SameSite=Strict`, mixing `localhost` and `127.0.0.1` is treated as cross-site by browsers and prevents the cookie from being sent to `/api/v1/auth/refresh` and `/api/v1/auth/logout`.
   > - **Web Locks fallback (`navigator.locks`)**: `apps/admin-web` uses the Web Locks API (`bhatbhateni_auth_refresh`) to serialize login, refresh, and logout across tabs. In browsers where `navigator.locks` is unavailable, it falls back to an in-tab promise mutex: concurrent refreshes within one tab remain serialized, but simultaneous refreshes across multiple open tabs are not coordinated and can trigger server-side token-reuse detection, logging the session out.
   > - `stock_movements` enforces append-only history via a `BEFORE UPDATE OR DELETE FOR EACH ROW` PostgreSQL trigger; this blocks `UPDATE` and `DELETE` statements, but does not block `TRUNCATE` (used for test cleanup) or a database owner who disables triggers.

   See [docs/api/rbac.md](docs/api/rbac.md) for the role/permission matrix (`customer`, `staff`, `admin`) and CLI admin bootstrap (`npm run admin:create`).

3. **Install dependencies**:

   ```powershell
   npm install
   ```

4. **Start PostgreSQL 17**:

   ```powershell
   docker compose up -d
   ```

5. **Run database migrations**:

   ```powershell
   npm run db:migrate
   ```

6. **Create the separate integration test database (one-time, repeatable, preserves existing data)**:

   ```powershell
   npm run db:test:create
   ```

   This connects to the running PostgreSQL container using `apps/api/.env` and creates `bhatbhateni_checkout_test` if it does not already exist (without deleting the `postgres_data` volume). You can also run `npm run test:integration` directly afterwards without editing `apps/api/.env`; it automatically targets the `*_test` database and runs migrations before executing the integration suite.

7. **Start the API and Admin Web dev servers**:

   ```powershell
   npm run dev
   ```

   - API: `http://localhost:4000/api/v1/health`
   - Admin Web: `http://localhost:5173` (fixed port via Vite `strictPort`)

## Available Scripts

| Command                       | Description                                                               |
| ----------------------------- | ------------------------------------------------------------------------- |
| `npm run dev`                 | Run `apps/api` and `apps/admin-web` concurrently in dev mode              |
| `npm run lint`                | Run ESLint across all workspaces                                          |
| `npm run format:check`        | Check formatting with Prettier                                            |
| `npm test`                    | Run workspace unit test suites (no database required)                     |
| `npm run test:integration`    | Run API integration tests against the `*_test` database (runs migrations) |
| `npm run build`               | Build production bundles (`apps/admin-web`)                               |
| `npm run db:migrate`          | Run pending Sequelize migrations in `apps/api`                            |
| `npm run db:migrate:undo`     | Roll back the most recent Sequelize migration in `apps/api`               |
| `npm run db:migrate:undo:all` | Roll back all Sequelize migrations in `apps/api`                          |
| `npm run db:seed`             | Seed ~20 invented dev products (`NODE_ENV=production` refuses to run)     |
| `npm run db:seed:undo`        | Remove only seeded dev categories/products (preserves admin-created data) |
| `npm run db:test:create`      | Create the `*_test` PostgreSQL database if missing                        |
| `npm run admin:create`        | Interactively create an `admin` user via CLI (hidden password prompt)     |
