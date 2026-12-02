# Build 7 API examples

The Build 7 API runs on the built-in Node.js HTTP server at
`http://localhost:3000`, bound to loopback only. It uses SQLite for users
and revoked tokens. Privileged invitation consumption is process-local.
Events and bookings remain in the
shared in-memory repository and reset whenever the process restarts. Use one
process only for course demonstrations. For remote browser access, terminate TLS at an
HTTPS reverse proxy and set `SECURE_COOKIES=true`; keep this server on
loopback.

Set `JWT_SECRET` to a server-only value of at least 32 bytes before starting
`npm start`. Set `ORGANIZER_INVITE_CODE` if the course demonstration needs an
organizer account. The code is accepted only by organizer signup and only once
per server process. Public signup creates attendees by default; staff signup
requires the separate `STAFF_INVITE_CODE`. Organizer and staff invitations can
each be used once per server process. The browser session is an HttpOnly,
SameSite=Strict cookie.
Cookie-authenticated write requests require a matching `Origin` header.

## Sign up and authenticate

Attendee signup:

```sh
curl -s -X POST http://localhost:3000/api/auth/signup \
  -c "$HOME/attendee.cookies" \
  -H 'content-type: application/json' \
  -d '{"email":"attendee@example.test","password":"correct horse battery"}'
```

Organizer signup requires the server-configured invitation:

```sh
curl -s -X POST http://localhost:3000/api/auth/signup \
  -c "$HOME/organizer.cookies" \
  -H 'content-type: application/json' \
  -d '{"email":"organizer@example.test","password":"correct horse battery","role":"organizer","organizerInviteCode":"YOUR_SERVER_CONFIGURED_CODE"}'
```

Staff signup requires `STAFF_INVITE_CODE` and is also single-use per process:

```sh
curl -s -X POST http://localhost:3000/api/auth/signup \
  -c "$HOME/staff.cookies" \
  -H 'content-type: application/json' \
  -d '{"email":"staff@example.test","password":"correct horse battery","role":"staff","staffInviteCode":"YOUR_SERVER_CONFIGURED_STAFF_CODE"}'
```

Signup and login return the signed `token` and safe `user` profile, and also
set the HttpOnly compatibility cookie. The frontend stores the token in
tab-scoped `sessionStorage` and sends it as a Bearer token. JavaScript can read
this storage, so an XSS vulnerability could expose the token; the approach is
not equivalent to HttpOnly-only token storage.

```sh
curl -s -X POST http://localhost:3000/api/auth/login \
  -b "$HOME/attendee.cookies" -c "$HOME/attendee.cookies" \
  -H 'content-type: application/json' \
  -d '{"email":"attendee@example.test","password":"correct horse battery"}'
```

Use the cookie jar for compatibility, or send the access token using the
`Authorization` header. Never send the JWT signing secret to a browser or
client request:

```sh
curl -s http://localhost:3000/api/auth/me \
  -b "$HOME/attendee.cookies"
```

Logout revokes the token and clears the cookie:

```sh
curl -s -X POST http://localhost:3000/api/auth/logout \
  -b "$HOME/attendee.cookies" -c "$HOME/attendee.cookies" \
  -H 'Origin: http://localhost:3000'
```

## Endpoint authorization

| Endpoint | Authentication | Permitted role | Ownership restriction |
| --- | --- | --- | --- |
| `GET /health` | None | Any | None |
| `POST /api/auth/signup` | None | Attendee; organizer/staff with distinct invite | Email unique; each invite is single-use per process |
| `POST /api/auth/login` | None | Any registered role | Valid credentials required |
| `POST /api/auth/logout` | Bearer token or HttpOnly session cookie | Any authenticated role | Revokes the current token |
| `GET /api/auth/me` | Bearer token or HttpOnly session cookie | Any authenticated role | Token user must still exist |
| `GET /api/events` | None | Any | Published events only |
| `GET /api/events/:id` | Optional Bearer token or cookie | Any | Published events public; drafts visible only to owning organizer |
| `POST /api/events` | Bearer token or cookie | Organizer | New event is assigned to authenticated organizer |
| `POST /api/events/:id/tiers` | Bearer token or cookie | Organizer | Must own the event |
| `POST /api/events/:id/publish` | Bearer token or cookie | Organizer | Must own the event |
| `POST /api/events/:id/unpublish` | Bearer token or cookie | Organizer | Must own the event |
| `GET /api/organizer/events` | Bearer token or cookie | Organizer | Returns only the authenticated organizer's events |
| `POST /api/bookings` | Bearer token or cookie | Attendee | Booking is assigned to authenticated attendee |
| `GET /api/bookings` | Bearer token or cookie | Attendee | Returns only the authenticated attendee's bookings |
| `GET /api/bookings/:reference` | Bearer token or cookie | Attendee | Must own the booking |
| `POST /api/bookings/:reference/pay` | Bearer token or cookie | Attendee | Must own the booking |
| `POST /api/bookings/:reference/cancel` | Bearer token or cookie | Attendee | Must own the booking |

## Create, configure, and publish an event

Use the organizer cookie saved during signup or login:

```sh
curl -s -X POST http://localhost:3000/api/events \
  -b "$HOME/organizer.cookies" \
  -H 'Origin: http://localhost:3000' \
  -H 'content-type: application/json' \
  -d '{"title":"Lagos Tech Meetup","city":"Lagos","venue":"Landmark Centre","startsAt":"2027-12-05T17:00:00Z"}'

curl -s -X POST http://localhost:3000/api/events/EVENT_ID/tiers \
  -b "$HOME/organizer.cookies" \
  -H 'Origin: http://localhost:3000' \
  -H 'content-type: application/json' \
  -d '{"name":"General","priceCents":500000,"capacity":100}'

curl -s -X POST http://localhost:3000/api/events/EVENT_ID/publish \
  -b "$HOME/organizer.cookies" \
  -H 'Origin: http://localhost:3000'
```

Prices are whole cents (or kobo); `500000` represents 5,000.00 in the chosen
currency. A draft needs at least one tier before publication. An organizer can
unpublish an owned event:

```sh
curl -s -X POST http://localhost:3000/api/events/EVENT_ID/unpublish \
  -b "$HOME/organizer.cookies" \
  -H 'Origin: http://localhost:3000'
```

## Search, view, book, and manage tickets

Published event search and detail are public:

```sh
curl -s 'http://localhost:3000/api/events?city=lagos&maxPriceCents=600000&sort=price'
curl -s http://localhost:3000/api/events/EVENT_ID
```

Search accepts optional `q`, `city`, `from`, `to`, `maxPriceCents`,
`onlyAvailable=true|false`, and `sort=date|price|availability` parameters.
Only published events appear in search.

Create a booking and list the authenticated attendee's bookings:

```sh
curl -s -X POST http://localhost:3000/api/bookings \
  -b "$HOME/attendee.cookies" \
  -H 'Origin: http://localhost:3000' \
  -H 'content-type: application/json' \
  -d '{"tierId":"TIER_ID","quantity":2}'

curl -s http://localhost:3000/api/bookings \
  -b "$HOME/attendee.cookies"

curl -s http://localhost:3000/api/bookings/BOOKING_REFERENCE \
  -b "$HOME/attendee.cookies"
```

Bookings are limited to 1 to 10 tickets and begin `pending`. The response
includes whole-cent `amountCents` and a booking `reference`. The mock payment
gateway accepts tokens, not card numbers: `tok_declined` declines and leaves
the booking pending; `tok_success` marks it paid.

```sh
curl -s -X POST http://localhost:3000/api/bookings/BOOKING_REFERENCE/pay \
  -b "$HOME/attendee.cookies" \
  -H 'Origin: http://localhost:3000' \
  -H 'content-type: application/json' \
  -d '{"paymentToken":"tok_success"}'

curl -s -X POST http://localhost:3000/api/bookings/BOOKING_REFERENCE/cancel \
  -b "$HOME/attendee.cookies" \
  -H 'Origin: http://localhost:3000'
```

An unpaid booking can be cancelled by its owner and its seats are restored.
Paid-booking refunds are outside this build. The current mock backend does not
implement server-enforced booking-hold expiry.

## Error responses

Errors use a consistent JSON shape:

```json
{ "error": { "code": "FORBIDDEN", "message": "You do not own this event." } }
```

The API uses `400` for invalid input or malformed JSON, `401` for missing,
invalid, revoked, or expired sessions, `403` for role, ownership, or cross-origin
failures, `404` for missing records/routes, `409` for conflicts such as
duplicate email or inventory/state conflicts, and `500` for unexpected internal errors.
Unexpected errors do not expose stack traces or internal details.
