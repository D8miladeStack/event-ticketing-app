# Build 3 Architecture

## Layered architecture

```mermaid
flowchart TB
  routes[HTTP routes] --> services[Services]
  services --> domain[Domain rules]
  services --> repositories[Repositories]
  repositories --> data[(Data store)]
```

- HTTP routes may translate transport requests and responses and call services, but may not contain business rules or access repositories or storage directly.
- Services may coordinate domain rules and repositories, but may not depend on HTTP details or call routes.
- Domain rules may validate and apply business rules, but may not perform I/O or depend on services, repositories, or routes.
- Repositories may read and write data, but may not make business decisions or call services, domain rules, or routes.
- The data store may hold persisted data, but may not call repositories or any higher application layer.

The Build 3 server supplies a small HTTP router and health endpoint only; service
and repository modules have not been implemented. Build 2 domain inventory is
currently an in-memory store, while the existing Build 1 CLI/API continues to
use its JSON-file persistence.

## Data model

```mermaid
erDiagram
  EVENTS ||--o{ TICKET_TIERS : offers
  TICKET_TIERS ||--o{ BOOKINGS : reserves
  USERS ||..o{ BOOKINGS : "future association, not implemented"

  EVENTS {
    string id PK
    string title
    string city
    string venue
    string date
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
    string reference
    string event_id FK
    string tier_id FK
    integer quantity
    integer amount_cents
    string status
    string attendee_name
    datetime created_at
  }
  USERS {
    string id PK "not implemented"
    string name "not implemented"
    string email "not implemented"
  }
```

Events, tiers, and bookings correspond to the Build 2 domain store. A booking
currently carries an optional attendee name, not a user id; user identity and
its association to bookings are not implemented in this build.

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

`cancelled`, `refunded`, and `checked_in` are terminal states. No transitions
out of those states are permitted. The state machine validates transitions;
payment, refund, and check-in operations are not implemented by this server
skeleton.
