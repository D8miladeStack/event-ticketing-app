# Build 5 Architecture

## Layered architecture

```mermaid
flowchart TB
  routes[HTTP routes and application] --> services[Event and booking services]
  services --> domain[Domain rules]
  services --> repositories[In-memory repositories]
  services --> payment[Mock payment gateway]
  repositories --> store[(Map-backed domain store)]
```

- HTTP routes may validate transport shape, extract identity, call services, and serialize responses; they may not implement business rules or access repositories or storage.
- Services may coordinate domain operations, repositories, and the payment gateway; they may not depend on HTTP request or response objects.
- Domain rules may validate and apply business rules; they may not perform I/O or depend on services, repositories, or routes.
- Repositories may access the in-memory store; they may not make business decisions or call services, domain rules, or routes.
- The Map-backed store holds process-local state and has no dependencies on higher layers.

The Build 4 HTTP server uses Node's built-in `http` module and the project's
router. The separate Build 1 Express server and its JSON-file persistence remain
unchanged. Build 4/5 repositories are in-memory and reset when the process
exits.

## In-memory transactions

`MemoryRepository.withTransaction` serializes transaction callbacks for the
shared repository instance. It snapshots all store collections before running
a callback and restores their contents on failure while retaining the original
collection Maps. Waitlists are rebuilt in their original FIFO order after a
rollback. Event creation, tier creation, publication changes, booking creation
and cancellation, and payment-status persistence use this boundary so changes
to related records are committed or rolled back together. The transaction lock
is process-local and does not coordinate separate server processes.

Payment gateway I/O is deliberately outside this lock. A successful external
charge cannot be undone if saving the local paid status subsequently fails.
A production gateway integration should send an idempotency key tied to the
booking/payment attempt and reconcile gateway charges against local booking
statuses, including uncertain or interrupted outcomes.

## Data model

```mermaid
erDiagram
  USERS ||--o{ EVENTS : organizes
  EVENTS ||--o{ TICKET_TIERS : offers
  TICKET_TIERS ||--o{ BOOKINGS : reserves
  USERS ||--o{ BOOKINGS : owns

  USERS {
    string id PK "temporary x-user-id"
  }
  EVENTS {
    string id PK
    string organizer_id FK
    string title
    string city
    string venue
    datetime starts_at
    string status
  }
  TICKET_TIERS {
    string id PK
    string event_id FK
    string name
    integer price_cents
    integer capacity
    integer sold
  }
  BOOKINGS {
    string id PK
    string reference UK
    string event_id FK
    string tier_id FK
    string user_id FK
    integer quantity
    integer amount_cents
    string status
    datetime created_at
  }
```

The user identifiers are caller-supplied `x-user-id` values for temporary
ownership checks, not accounts; authentication and user management are not
implemented. Event and booking relationships are held in the existing domain
store, with repository methods providing asynchronous access.

## Booking lifecycle

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> paid
  pending --> cancelled
  paid --> checked_in
  paid --> refunded
  paid --> cancelled
  cancelled --> [*]
  refunded --> [*]
  checked_in --> [*]
```

`cancelled`, `refunded`, and `checked_in` are terminal states. Build 4 exposes
payment (`pending` to `paid`) and unpaid cancellation (`pending` to
`cancelled`); refund and check-in transitions exist in the domain state machine
but do not have API operations in this build. A paid booking cannot be
cancelled through the Build 4 API.

## Build 4 request flow

```mermaid
sequenceDiagram
  participant Caller
  participant HTTP as HTTP router
  participant Service
  participant Domain
  participant Repository
  participant Gateway as Mock payment gateway

  Caller->>HTTP: JSON request + x-user-id
  HTTP->>Service: Parsed input + caller identity
  alt Event, booking creation, or cancellation
    Service->>Repository: Begin transaction and read records
    Service->>Domain: Apply domain rule
    Service->>Repository: Save changes and commit, or roll back on failure
  else Payment
    Service->>Repository: Read booking without transaction
    Service->>Gateway: Charge request
    Gateway-->>Service: Mock payment result
    Service->>Repository: Begin transaction and save payment status
  end
  Service-->>HTTP: Result
  HTTP-->>Caller: Structured JSON response
```
