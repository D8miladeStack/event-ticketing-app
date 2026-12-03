# Build 5 Architecture

## Layered architecture

```mermaid
flowchart TB
  routes[HTTP routes and application] --> guards[Session and role guards]
  guards --> auth[Authentication service]
  routes --> services[Event and booking services]
  services --> domain[Domain rules]
  services --> repositories[In-memory repositories]
  services --> payment[Mock payment gateway]
  auth --> repositories
  auth --> passwords[Node.js scrypt]
  auth --> tokens[HS256 token service]
  repositories --> store[(Map-backed domain store)]
```

- HTTP routes may validate transport shape, extract identity, call services, and serialize responses; they may not implement business rules or access repositories or storage.
- Services may coordinate domain operations, repositories, and the payment gateway; they may not depend on HTTP request or response objects.
- Domain rules may validate and apply business rules; they may not perform I/O or depend on services, repositories, or routes.
- Repositories may access the in-memory store; they may not make business decisions or call services, domain rules, or routes.
- The Map-backed store holds process-local state and has no dependencies on higher layers.

The Build 4/7/8 HTTP server uses Node's built-in `http` module and the project's
router. The separate Build 1 Express server and its JSON-file persistence remain
unchanged. Event and booking state in the Build 4/5/7/8 repository remains
in-memory and resets when the process exits. Build 7 additionally persists
users and revoked token IDs in SQLite. Privileged invitation consumption remains
process-local.

## In-memory transactions

`MemoryRepository.withTransaction` serializes transaction callbacks for the
shared repository instance. It snapshots all domain-store collections,
including bookings, FIFO waitlists, active offers, and refund-attempt records,
and the repository-private user and email-index Maps before running a callback.
It restores their contents on failure while retaining the original Map
identities. Waitlists are rebuilt in their original FIFO order after a rollback.
Event creation, tier creation, publication changes, booking creation and
cancellation, offer acceptance/expiry, and payment-status persistence use this
boundary so changes to related records are committed or rolled back together.
The transaction lock is process-local and does not coordinate separate server
processes.

Payment and refund gateway I/O is deliberately outside the repository
transaction lock. Refund attempts use a stable booking-reference idempotency
key, and the mock gateway returns the original result for a repeated key and
amount. A successful external operation cannot be rolled back if saving local
state subsequently fails; the in-memory attempt record allows an in-process
refund retry but is not durable across restarts. A production integration
requires gateway-supported idempotency and reconciliation of uncertain
charges/refunds against durable booking records.

## Data model

```mermaid
erDiagram
  USERS ||--o{ EVENTS : organizes
  EVENTS ||--o{ TICKET_TIERS : offers
  TICKET_TIERS ||--o{ BOOKINGS : reserves
  USERS ||--o{ BOOKINGS : owns

  USERS {
    string id PK
    string email UK
    string role
    string password_hash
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

Build 7 stores users and normalized-email indexes in private repository Maps
and mirrors persistent auth records into them from SQLite. The SQLite store
persists users and revoked token IDs. Privileged invitation consumption is
process-local. Credential reads
are restricted to authentication code; public profile reads omit password
hashes and salts. Passwords are processed with asynchronous Node.js scrypt and
a unique random salt.

The authentication service issues signed HS256 tokens using a server-only
`JWT_SECRET` of at least 32 bytes. Tokens contain the user ID, role, issue time,
expiry, and a unique token ID; guards verify the signature and then load the
current user from the repository before applying role and ownership checks.
Public signup creates
attendees. Organizer signup requires the server-configured
`ORGANIZER_INVITE_CODE`, and staff signup requires the distinct
`STAFF_INVITE_CODE`; each can be used once per server process. The browser
receives the signed access token from signup/login, stores it in tab-scoped
`sessionStorage`, and sends it as `Authorization: Bearer <token>` on protected
requests. An HttpOnly, SameSite=Strict compatibility cookie is also set.
JavaScript-readable storage is vulnerable to token theft through XSS and is
not equivalent to HttpOnly-only storage. Logout revokes the active token until
expiry. Cookie-authenticated write requests must have a matching Origin. The
built-in server binds to localhost only; remote access requires an HTTPS
reverse proxy and `SECURE_COOKIES=true`. Client-side role checks only affect
presentation; API guards enforce permissions.

The user repository, email uniqueness index, and revocation list use SQLite for
Build 7 auth persistence. Privileged invite consumption and Build 8 event,
booking, waitlist, offer, and refund-attempt state remain process-local. Do not
run multiple instances behind a load balancer: SQLite is shared for identities,
revocations, ticket admissions, and staff assignments, while event inventory
and booking lifecycle state remain process-local.

Build 9 adds `ticket_admissions` and `staff_event_assignments` tables to the
same SQLite database. A paid booking is mirrored into `ticket_admissions`;
the row stores only its booking reference, event ID, admission status, and
check-in timestamp. Staff assignments are created by the owning organizer and
are checked server-side. This is a narrow durable admission record, not a
migration of event or booking persistence: the corresponding Map-backed
booking and event can disappear after a restart while their SQLite admission
and assignment rows remain. That persistence mismatch prevents treating this
coursework architecture as a production deployment.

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

`cancelled`, `refunded`, and `checked_in` are terminal states. Build 8 exposes
payment (`pending` to `paid`), pending cancellation (`pending` to `cancelled`),
and paid cancellation with a successful refund (`paid` to `refunded`). Timed
waitlist offers reserve inventory; accepting an offer creates a pending booking
with the configured payment hold, rather than marking it paid without a
payment operation. Offer and booking expirations release their reservations
and process the FIFO queue. Hold and offer durations are configurable with
`BOOKING_HOLD_MS` and `WAITLIST_OFFER_MS`; both default to 15 minutes.

Event/booking state, offers, refund attempts, and operation locks are
process-local. SQLite stores auth identity, token revocation, ticket admissions,
and staff assignments. Running multiple server processes can therefore split
ticket inventory and offers; the application must remain single-process until
shared durable storage and cross-process transaction/locking are introduced.

## Build 9 signed tickets and check-in

`TicketTokenService` signs a base64url payload with HMAC-SHA256 using the
separate, required `TICKET_SIGNING_SECRET`. It accepts only the booking
reference and issued-at timestamp, compares signatures with
`timingSafeEqual`, and rejects malformed, modified, or future-issued tokens.
The ticket token does not establish payment by itself: `BookingService`
issues one only to the booking owner after payment, and `CheckinService`
resolves the reference against the SQLite admission record and checks its
event, paid status, and staff assignment.

`SqliteAuthStore.atomicCheckIn` performs one conditional `UPDATE` requiring
the requested booking reference and event, `status = 'paid'`, and a null
check-in timestamp. A successful update stores the first check-in time;
subsequent scans read that time and return a duplicate result. The update runs
inside the existing SQLite `BEGIN IMMEDIATE` transaction. A process-local
operation lock additionally serializes ordinary service operations, but is
not the concurrency guarantee; the conditional SQLite update is tested using
two independent worker-thread database connections.

Booking and event lifecycle state still lives in Maps, so it is not atomically
or durably coupled to the SQLite admission mirror across process restarts or
multiple server instances. A future production design must persist the
booking lifecycle and admission state together and coordinate refunds,
cancellations, and check-in in shared transactions.

The HTTP layer applies a self-only CSP, `X-Content-Type-Options`, and
`Referrer-Policy` to static and API responses. Login and check-in limits use
the socket peer address and do not trust forwarded headers; counters are
process-local and reset on restart. The server must remain behind an explicitly
trusted proxy policy before any forwarded client address can be used.

The Build 9 attendee ticket page renders the signed ticket token as a QR
Code Model 2 symbol using the vendored `public/js/qr.js` module. The encoder
uses byte mode, error-correction level L, Reed-Solomon block encoding, format
and version information, and QR versions 1 through 10. The QR contains only
the signed ticket token; the attendee's name, email, and other personal data
are not encoded. An accessible manual-code disclosure remains available when
a scanner cannot be used.

The staff check-in page can use the browser `BarcodeDetector` API with
`getUserMedia` to read QR codes from the camera. Camera access starts only
when staff explicitly press the scanner button, requires a secure browser
context, and stops after a code is detected or the staff member stops the
scanner or leaves the page. Browsers without QR detection support, denied
camera permission, or missing cameras retain the manual signed-code workflow.
The browser scanner delegates image decoding to the native API; the vendored
module's matrix decoder validates generated QR matrices and is not a camera
image decoder. Browser support for `BarcodeDetector` varies, so manual entry
remains the compatibility fallback.

## Build 7 request flow

```mermaid
sequenceDiagram
  participant Caller
  participant HTTP as HTTP router
  participant Guard as Session and role guards
  participant Service
  participant Domain
  participant Repository
  participant Gateway as Mock payment gateway

  Caller->>HTTP: JSON request + same-origin session cookie
  HTTP->>Guard: Verify token, load current user, check role
  Guard-->>HTTP: Authenticated user identity
  HTTP->>Service: Parsed input + authenticated identity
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
