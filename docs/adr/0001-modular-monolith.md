# ADR 0001: Modular Monolith Architecture

- **Status**: Accepted
- **Date**: 2026-12-12

## Context

The Smart Self-Checkout and Digital Shopping System for Bhatbhateni Supermarket is a BSc (Hons) Computing final-year project prototype built by a single developer within an academic timeline. The system needs clear separation between domain capabilities (catalog, scanning/cart, IoT validation, sandbox payments, analytics) while keeping local development, database transactions, testing, and deployment straightforward.

## Decision

Adopt a **modular monolith** in a single repository managed with **npm workspaces** using **JavaScript (ES modules)**:

- `apps/api` hosts a single Express 5 REST API organized into feature modules under `src/modules/`, backed by a shared PostgreSQL 17 database accessed through Sequelize 6 with explicit migrations.
- `apps/admin-web` hosts the React + Vite + Tailwind CSS management dashboard.
- `tools/device-simulator` and `tests/load` live alongside the apps in the same repository for cohesive integration and evaluation.

## Alternatives Considered

1. **Microservices** (separate services and databases per domain): Rejected because distributed service discovery, inter-service networking, eventual consistency, and multi-container orchestration add substantial operational complexity without delivering proportional value for an academic prototype.
2. **Unstructured single-layer Express app** (flat `routes/` and `controllers/`): Rejected because cross-feature coupling grows quickly as scanning, validation, payment, and analytics modules are introduced.

## Consequences

- **Positive**:
  - Single-process debugging, unified linting/testing/CI, and ACID database transactions across modules.
  - Clear module boundaries under `apps/api/src/modules/` allow future extraction of high-throughput components if needed.
- **Negative / Trade-offs**:
  - Discipline is required to avoid bypassing module interfaces and reaching directly into another module's internals.
  - All API modules share the same Node.js process and scaling unit.
