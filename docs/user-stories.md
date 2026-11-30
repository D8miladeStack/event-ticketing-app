# Build 2 User Stories

These are the Build 2 domain-rule criteria implemented in this repository.
HTTP routes and screens for these stories are scheduled for later course builds;
the existing Build 1 API and client remain available and unchanged.

## S02: Create an event

- Given valid title, city, venue, and real ISO date, when an organizer creates
  an event, then a new draft is saved and hidden from public summaries.
- Given a missing title or city, or a date that is not real, when an event is
  created, then the operation fails with `VALIDATION` and stores nothing.

## S03: Add ticket tiers

- Given a draft event, when the organizer adds a named tier with a whole-cent
  price and positive integer capacity, then it starts with zero sold.
- Given a non-integer price or capacity below one, when a tier is added, then
  the operation fails with `VALIDATION`.
- Given an unknown event id, when a tier is added, then the operation fails
  with `NOT_FOUND`.

**Implementation assumption:** ticket tiers may be added only while an event
is a draft. Price is a non-negative whole number of cents; zero-price tiers are
allowed.

## S04: Publish and unpublish an event

The course Build 2 specification says the class must supply three criteria but
does not include the class-written criteria. The following explicit local
criteria were used instead:

- Given a draft event with at least one tier, when it is published, then it
  appears in public summaries.
- Given a draft event without tiers, when publication is attempted, then it
  fails with `INVALID_STATE` and remains hidden.
- Given a published event, when it is unpublished, then it is hidden from
  public summaries and new bookings are rejected until it is published again.

Unpublishing does not delete existing bookings or waitlist entries. When an
event is published again, each tier serves its queue from the head while the
head request fits the remaining capacity.

## S05: Search, filter, and sort published events

- Given published events, search matches title or venue without case
  sensitivity, and city matching is case-insensitive.
- Given a date range, its endpoints are inclusive; a date-only upper bound
  includes the whole date.
- Given a maximum price, events whose cheapest tier exceeds it and events with
  no tiers are excluded. Results can be sorted by cheapest tier price.
- Sorting by date places earlier calendar dates first and breaks same-day ties
  by title; availability sorts most seats first. Ties then use title and id.
- Invalid dates, fractional maximum prices, and unknown sort options fail with
  `VALIDATION`. Filtering and sorting never mutate the supplied list.

## S06: Book tickets from a tier

- Given a published event and sufficient inventory, a booking for 1–10 tickets
  is created in `pending` state with its total in whole cents.
- Given insufficient inventory, booking fails with `SOLD_OUT` and inventory
  does not change.
- Existing waitlist entries have priority over new direct bookings, including
  when the first request does not fit currently available seats.
- A quantity that is zero, negative, fractional, non-numeric, or greater than
  ten fails with `VALIDATION`.

## S16: Run automated tests

- Given the project, `npm test` runs the Node.js test suite and exits
  unsuccessfully when a test fails.
- GitHub Actions for every push is scheduled for Build 9 in the official
  backlog; no earlier CI workflow is implied by this Build 2 requirement.
