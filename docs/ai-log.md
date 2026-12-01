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
- Verification completed: the full Node test suite passed (120 tests); the
  focused Build 6 tests passed (16 tests); browser-module syntax checks and
  `git diff --check` passed; local HTTP smoke checks returned the homepage,
  event page, mock API modules, and stylesheet successfully from the current
  checkout.
