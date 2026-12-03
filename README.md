# 🎫 Event Ticketing and Booking System

An interactive, command-line interface (CLI) event ticketing and booking system built with **Node.js** as a capstone project for **Digital Skillup Africa 2.0**. 

This application manages seat allocations, enforces venue capacity limits, generates unique booking reference codes, handles ticket cancellations, and features an **automated waitlist promotion queue** that instantly moves waitlisted attendees into confirmed slots when seats open up.

---

## ✨ Key Features

* **Interactive CLI Menu**: Built using Node.js native `readline/promises` module for smooth, continuous terminal navigation.
* **Object-Oriented Architecture**: Clean modular design utilizing ES Modules (`import`/`export`), JavaScript `class` syntax, and `Map` data structures for efficient state management.
* **Real-Time Capacity Management**: Validates requested seats against the venue's total capacity before confirming any booking.
* **Automated Waitlist & Promotion**: Automatically routes excess ticket requests to a waitlist queue. When a booking is canceled, the system automatically promotes the next person in line and issues them a fresh reference code.
* **Robust Error Handling**: Gracefully handles invalid reference codes, mistyped inputs, and out-of-bounds menu selections without crashing.

---

## 🚀 Project Structure

```text
event-ticketing-app/
├── booking.js        # Core domain logic (EventBookingSystem class, Maps, waitlist)
├── index.js          # Interactive CLI interface, menu loops, and user prompts
├── server.js         # Express API for status, booking, and cancellation
├── server.test.js    # Automated unit and HTTP integration tests
├── src/domain/       # Build 1/2 domain errors, ids, inventory, search, sorting
├── src/http/         # Node.js HTTP router, API routes, and application
├── src/services/     # Build 4 event and booking services
├── src/repositories/ # Build 4/7 repositories and SQLite auth persistence
├── src/lib/          # Build 4 mock payment gateway
├── src/server.js     # Built-in HTTP server entry point
├── src/config.js     # HTTP server configuration
├── test/             # Build 1/2 domain regression tests
├── scripts/          # Domain demo and lookup benchmark
├── ticketing-data.json # Local booking and waitlist persistence (ignored)
├── ticketing-data.example.json # Sanitized sample data
├── package.json      # Project metadata and ES module configuration
└── client/           # React and Vite frontend
```

## Running Build 1

Install the root and client dependencies with `npm install` in the repository
root and `npm install --prefix client` for the frontend.

- Start the CLI with `node index.js`.
- Start the API with `node server.js` (listens on port 5000).
- Start the Build 3 Node.js HTTP skeleton with `npm start` (port 3000 by
  default; set `PORT` to a valid port to override it). It serves `GET /health`
  and files from `public/` when that directory exists.
- Start the frontend with `npm run dev --prefix client`.
- Run backend tests with `node --test`.
- Run all tests with `npm test`.
- Run the domain demonstration with `npm run demo`.
- Compare map reference lookup with a linear array scan using `npm run benchmark`.
- Build the frontend with `npm.cmd run build --prefix client` and check it with
  `npm.cmd run lint --prefix client` on Windows.

The browser client calls the API at `http://localhost:5000`.

## Persistence scope

Build 1 persists data to the local `ticketing-data.json` file. Run only one
backend writer (the CLI or API server) against that file at a time; the frontend
does not access the file directly. JSON-file persistence does not coordinate
writes between multiple backend processes, so concurrent instances sharing the
same file can overwrite one another. No multi-process requirement appears in
the available project documentation. A future multi-process deployment
requires shared storage or write coordination.

The local `ticketing-data.json` file may contain attendee information and is
excluded from version control. Use `ticketing-data.example.json` for sanitized
sample data.

## Build 2 domain rules

The reusable domain modules in `src/domain/` add multi-event inventory,
ticket-tier booking, publication, pure event search/filtering, and stable
merge-sort behavior. The Build 4 REST API exposes these rules through services
and in-memory repositories; the API does not replace the existing single-event
Build 1 CLI/API or JSON persistence. See
[docs/user-stories.md](docs/user-stories.md) for Build 2 domain acceptance
criteria and the explicit S04 assumptions.
The [AI work log](docs/ai-log.md) records issues caught and corrected during
implementation.

## Build 5 transaction boundaries

The Build 5 in-memory repository serializes service transactions and restores
all store collections if a transaction fails. Booking creation, cancellation,
and payment-state updates, along with event and ticket-tier mutations, use
these transactions. Payment gateway requests remain outside the transaction:
an in-memory rollback cannot reverse an external charge. A production payment
integration needs idempotent charge requests and reconciliation for charges
whose local status update fails. These transactions coordinate only within one
process; they do not provide persistence or multi-process locking.

## Build 6 frontend and Build 7 authentication

The plain HTML, CSS, and browser JavaScript frontend under `public/` is served
at `http://localhost:3000/`. It browses published events and supports booking,
mock checkout, login, attendee tickets, and organizer event management through
the same-origin API. The previous Build 6 mock API remains in
`public/js/mockApi.js` for regression tests only; the live frontend does not
fall back to mock data. The React/Vite application under `client/` is preserved
and is not part of this frontend.

The Build 7 API requires a server-only `JWT_SECRET` containing at least 32
bytes. Set it before starting `npm start`; optionally set
`ORGANIZER_INVITE_CODE` to provision the single organizer account for the
current server process. Set `STAFF_INVITE_CODE` to enable one staff account
for a course demonstration. Public signup creates attendees by default;
organizer and staff signup require their distinct one-use server-configured
invitation codes. Signup and login return the signed access token and also set
an HttpOnly, SameSite=Strict compatibility cookie. The browser keeps the token
in tab-scoped `sessionStorage` and sends it as a Bearer authorization header.
Because JavaScript can read `sessionStorage`, XSS could steal this token; this
is a coursework trade-off, not equivalent to HttpOnly-only token storage.
Logout revokes the active token. See
[docs/api-examples.md](docs/api-examples.md) for setup and endpoint examples.

Build 7 users and revoked token IDs are persisted in the built-in Node.js
SQLite auth store. Build 9 also persists ticket-admission state and
event-to-staff assignments in that SQLite database. Privileged invitations
are one-use per server process.
Events, bookings, waitlists, timed offers, and refund attempts remain in the
existing Map-backed, process-local repository and reset when the server
restarts. Passwords are stored as salted scrypt hashes. This is suitable for
the course demonstration, not a load-balanced deployment. The Build 7
server binds to `localhost` only so its plain-HTTP development listener is not
exposed to the network. For remote access, place it behind an HTTPS reverse
proxy, keep the Node listener on loopback, and set `SECURE_COOKIES=true`.
Production use also requires durable shared storage, key rotation, and a real
payment integration.

Build 8 booking holds and waitlist-offer windows default to 15 minutes. Set
`BOOKING_HOLD_MS` or `WAITLIST_OFFER_MS` to a non-negative whole number of
milliseconds to change either duration. Booking holds, offers, and refunds
remain in process-local memory; these settings do not make a multi-process
deployment safe.

## Build 9 signed ticket and staff check-in

The Build 9 API requires both `JWT_SECRET` and a separate
`TICKET_SIGNING_SECRET`, each containing at least 32 bytes. There are no
production defaults; use unique random values from a deployment secret store.
See [.env.example](.env.example) for variable names and placeholder values.
Paid bookings can retrieve a signed code containing only the booking reference
and issue time. Staff accounts must be assigned to an event by its organizer.
Check-in verifies the signature, event assignment, and paid ticket record, then
uses a conditional SQLite update to admit a ticket only once. Login and
check-in attempts are limited per socket peer IP; limits are process-local.

The attendee page renders a QR code containing only the signed ticket token;
the staff check-in page can scan it with the browser's native `BarcodeDetector`
API. Camera access requires HTTPS or localhost, browser camera permission, and
support for QR detection. Where native QR detection is unavailable, staff can
paste or enter the signed ticket code manually. The implementation and its
UTF-8, capacity, and scanner lifecycle tests are in `public/js/qr.js`,
`public/js/pages/tickets.js`, `public/js/pages/checkin.js`, and
`test/build9.test.js`. See [docs/security-checklist.md](docs/security-checklist.md)
for security controls and deployment limitations.

## Build 3 architecture and Build 4/7 API

The state-transition rules are in `src/domain/bookingStateMachine.js`. The
Build 4/7 API uses the built-in HTTP server, router, shared repository,
event, booking and authentication services, and a mock payment
gateway; it does not replace the existing Build 1 Express API. HttpOnly
cookie sessions and server-side role/ownership checks protect booking and
organizer routes. Request/response examples and error codes are documented in
[docs/api-examples.md](docs/api-examples.md). Auth users and revoked tokens
persist in SQLite; privileged invite consumption is process-local, and event
and booking data remains
process-local. See
[docs/architecture.md](docs/architecture.md) for the layer boundaries, data
model, request flow, and booking lifecycle.