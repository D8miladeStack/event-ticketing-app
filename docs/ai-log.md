# AI Work Log

## Build 2 domain implementation

- The first date/price/availability sort test expected an unpublished draft
  event to appear in the default public summary. The test was corrected to
  request `publishedOnly: false`, matching the rule that drafts stay hidden.
- The initial waitlist path allowed a newly arriving attendee with a smaller
  request to book available seats while an earlier waitlist request remained
  blocked. Direct booking is now rejected while the queue is non-empty, and
  new requests can join behind the existing queue.
- The first queue implementation used an immutable local binding even though
  an empty queue must be initialized and stored. The binding was corrected
  before final validation.

The missing class-written S04 criteria were not present in the official Build 2
document. The explicit local assumptions are recorded in
[user-stories.md](./user-stories.md).

## Build 4 API implementation

- The first API integration review caught that malformed JSON still used the
  Build 3 `VALIDATION` code; the central HTTP parser now returns the required
  `INVALID_JSON` code and preserves the structured 400 response.
- Repeated payment requests could overlap while the asynchronous mock gateway
  was awaiting a result. Booking mutations are now serialized per reference so
  a successful payment cannot be charged twice and payment/cancellation cannot
  race into conflicting booking states.

## Build 5 transactions

- Repository transactions snapshot all five store collections, serialize
  concurrent transactions, and restore collection Map identities, nested data,
  booking indexes, and FIFO waitlists after failures.
- Booking and event service mutations now use repository transactions. Payment
  gateway I/O remains outside the global transaction lock because local rollback
  cannot reverse an external charge; production use requires idempotency and
  reconciliation.

## Build 6 mock frontend

- Copilot was asked to implement the Build 6 event-browsing and checkout
  experience in plain browser modules under `public/`, backed by mock data and
  without changing the existing React/Vite app or Build 1-5 backend.
- Copilot added a mock API, event fixtures, a safe DOM helper, browse and detail
  pages, responsive styles, a root static-file mapping, and focused tests.
- The first booking-hold implementation read the injected clock separately for
  `createdAt` and `holdExpiresAt`, which could make their difference vary by a
  millisecond. Booking creation now reads the clock once. A fixture and the fake
  DOM test harness were also adjusted so the tests exercise available inventory
  and browser input properties accurately.
- Verification completed: the full Node test suite passed (122 tests); the
  focused Build 6 tests passed (16 tests); browser-module syntax checks and
  `git diff --check` passed; local HTTP smoke checks returned the homepage,
  event page, mock API modules, and stylesheet successfully from the current
  checkout.

## Build 7 Phase 1 user storage and password security

- Copilot was asked to add secure user storage and password hashing without
  replacing the existing Map-backed repository or introducing a database.
- Changed `src/repositories/memory.js` to keep users and normalized-email
  lookups in private Maps, create unique IDs, reject duplicates and plaintext
  password fields, and return safe profiles for ID and email lookups. The user
  Maps participate in transaction snapshots and rollback.
- Added `src/lib/password.js` with asynchronous Node.js scrypt using a unique
  16-byte random salt per password, N=16384, r=8, p=1, and a 64-byte derived
  key. Encoded hashes include their algorithm parameters. Verification rejects
  malformed records and uses `timingSafeEqual`; no password or hash is logged.
- Added `test/build7-users.test.js` and `test/build7-password.test.js` for user
  creation, normalized and duplicate emails, safe lookups, unique IDs,
  transaction rollback and index consistency, salted hashes, verification,
  invalid inputs, and malformed records.
- Updated `docs/architecture.md` to describe the in-memory user store and
  transaction coverage. No authentication endpoints, JWTs, middleware, or
  frontend authentication were added in this phase.
- Focused Phase 1 tests passed (6 tests). The full suite, including existing
  regression tests, passed (128 tests: 122 existing plus 6 new Phase 1 tests).
- `node --check` passed for all changed JavaScript source and test files;
  `git diff --check` passed.
- The verified pre-Build 7 baseline was 122 passing tests; the Build 6 section's
  earlier count of 120 was corrected to match that baseline.

## Build 7 authentication and application integration

- Added an HS256 token service using Node.js crypto with a server-only secret,
  explicit algorithm and claim validation, expiration, and constant-time
  signature comparison. Added authentication and role guards that reload the
  current user before authorizing a request.
- Added signup, login, and current-user routes. Attendee signup is the public
  default; organizer signup requires a server-configured invitation that can
  be used once per server process. Staff signup also requires a distinct
  server-configured invitation; unrestricted role assignment is rejected.
  Login uses a dummy scrypt hash for unknown accounts and returns a uniform
  invalid-credentials response. No password hashes or salts are returned in
  profiles.
- Protected booking operations by attendee role and ownership, and event
  management by organizer role and ownership. Added attendee-owned booking
  and organizer-owned event list endpoints. The existing shared Map repository
  and Build 5 transaction boundaries remain in use.
- Switched the live `public/` frontend from mock data to same-origin `fetch`
  requests. The prior Build 6 mock API is preserved as `public/js/mockApi.js`
  for regression tests only. Added login, signup, My Tickets, and Organizer
  Dashboard pages with account, loading, empty, success, and error states.
  The JWT signing secret remained server-side.
- Removed the live frontend's decorative checkout timer because this backend
  does not enforce booking-hold expiry. The isolated Build 6 mock API retains
  its tested hold-expiry behavior.
- Updated the README, API examples, and architecture documentation for
  authentication, endpoint permissions, environment configuration, and the
  in-memory persistence and payment limitations.
- Added token, auth/authorization, and real frontend-to-backend API integration
  tests. `npm.cmd test` passed all 141 tests; `node --check` passed for all 47
  JavaScript files under `src/`, `public/`, and `test/`; `git diff --check`
  passed. Browser checks confirmed the homepage and login/signup pages load,
  and unauthenticated users see a login prompt rather than organizer controls.

## Build 7 session security hardening

- Replaced browser-readable `sessionStorage` bearer tokens with server-set
  HttpOnly, SameSite=Strict cookies. Signup and login no longer return token
  values in JSON. Cookie-authenticated writes require a matching Origin.
- Added token IDs and server-side revocation on logout. The browser now clears
  the session by calling the logout endpoint; a network failure is reported
  rather than presented as a successful server logout.
- Restricted the in-memory HTTP server to localhost. Remote access must use an
  HTTPS reverse proxy with `SECURE_COOKIES=true`; the app remains explicitly
  single-process for event and booking state.
- Added regression coverage for cookie flags, origin checks, logout revocation,
  Secure cookies behind a proxy, and rejection of non-loopback binds.
- Added distinct one-use staff invitation provisioning and concurrent duplicate
  signup coverage.
- Validation passed: `npm.cmd test` (150 passed, 0 failed), JavaScript syntax
  checks for `src/`, `public/`, and `test/`, and `git diff --check`.

## Build 7 SQLite authentication persistence

- Approved and implemented SQLite persistence for auth identity data after
  process-local identity, invitation, and token-revocation state was identified
  as insufficient across server restarts and repository instances.
- Added `src/repositories/sqliteAuthStore.js` for users, one-use invitation
  consumption, and revoked token IDs. Events and bookings remain in the
  existing Map-backed process-local store.
- Extended `MemoryRepository.withTransaction` to include SQLite writes and
  serialize same-process repository transactions by database path. SQLite
  `BEGIN IMMEDIATE`, `COMMIT`, and `ROLLBACK` keep auth writes atomic with
  repository callbacks. Cross-process writes rely on SQLite's busy timeout.
- `AUTH_DATABASE_PATH` controls the database location; the default is
  `data/build7-auth.sqlite`, which is ignored by Git. Closing a repository
  closes its SQLite auth store safely, including repeated close calls.
- Added focused SQLite tests for persistence across repository instances,
  normalized-email uniqueness, user rollback, token revocation
  persistence, and concurrent duplicate signups.
- SQLite is experimental in the installed Node.js runtime and emitted
  `ExperimentalWarning` during tests. The complete suite, syntax checks, and
  `git diff --check` must be rerun after this change.
