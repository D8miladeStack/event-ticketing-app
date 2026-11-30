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
