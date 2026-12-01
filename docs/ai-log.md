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
