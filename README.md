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
├── src/repositories/ # Build 4 asynchronous in-memory repositories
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

## Build 6 mock frontend

Build 6 adds a plain HTML, CSS, and browser JavaScript frontend under `public/`.
Run `npm start` and open `http://localhost:3000/` to browse the mock published
events, filter and sort listings, view ticket tiers, and try the booking and
checkout flow. The mock API and fixture data are in `public/js/api.js` and
`public/js/mockData.js`; no real backend or payment gateway is used. Checkout
holds tickets for ten minutes and displays the time remaining until that
booking's actual hold expiry. The React/Vite application under `client/` is
preserved but is not used by Build 6.

## Build 3 architecture and Build 4 API

The state-transition rules are in `src/domain/bookingStateMachine.js`. The
dependency-free Build 4 API uses the built-in HTTP server, router, in-memory
repositories, event and booking services, and a mock payment gateway; it does
not replace the existing Build 1 Express API. Its event and booking routes,
temporary `x-user-id` ownership checks, request/response examples, and error
codes are documented in [docs/api-examples.md](docs/api-examples.md). The Build
4 API's data is process-local and is not persistent. See
[docs/architecture.md](docs/architecture.md) for the layer boundaries, data
model, request flow, and booking lifecycle.