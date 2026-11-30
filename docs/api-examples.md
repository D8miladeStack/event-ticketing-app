# Build 4 API examples

Start the dependency-free Build 4 server:

```sh
npm start
```

It listens on `http://localhost:3000` by default. `PORT` may be set to a valid
port. Build 4 state is held in memory and is reset when the server restarts.
Until authentication is added in a later build, write operations use the
caller-supplied `x-user-id` header.

## Create an event

```sh
curl -s -X POST http://localhost:3000/api/events \
  -H 'content-type: application/json' -H 'x-user-id: org-1' \
  -d '{"title":"Lagos Tech Meetup","city":"Lagos","venue":"Landmark Centre","startsAt":"2027-12-05T17:00:00Z"}'
```

The response is `201` with a draft event. Copy its `id` for subsequent calls.

## Add a ticket tier and publish

```sh
curl -s -X POST http://localhost:3000/api/events/EVENT_ID/tiers \
  -H 'content-type: application/json' -H 'x-user-id: org-1' \
  -d '{"name":"General","priceCents":500000,"capacity":100}'

curl -s -X POST http://localhost:3000/api/events/EVENT_ID/publish \
  -H 'x-user-id: org-1'
```

Prices are whole cents (or kobo); a tier price of `500000` represents 5,000.00
in the chosen currency. A draft needs at least one tier before it can be
published. The organizer may take a published event off the public list:

```sh
curl -s -X POST http://localhost:3000/api/events/EVENT_ID/unpublish \
  -H 'x-user-id: org-1'
```

## Search and view events

```sh
curl -s 'http://localhost:3000/api/events?city=lagos&maxPriceCents=600000&sort=price'
curl -s http://localhost:3000/api/events/EVENT_ID
```

Search accepts optional `q`, `city`, `from`, `to`, `maxPriceCents`,
`onlyAvailable=true|false`, and `sort=date|price|availability` parameters.
Only published events appear in search. Viewing a published event is public.

## Book and view a booking

```sh
curl -s -X POST http://localhost:3000/api/bookings \
  -H 'content-type: application/json' -H 'x-user-id: ada' \
  -d '{"tierId":"TIER_ID","quantity":2}'

curl -s http://localhost:3000/api/bookings/BOOKING_REFERENCE \
  -H 'x-user-id: ada'
```

The booking is `pending` until payment is successful. Bookings are limited to
1 to 10 tickets and the response contains the whole-cent `amountCents` and a
booking `reference`.

## Pay and cancel

The mock gateway accepts tokens, not card numbers. `tok_declined` returns
`402 PAYMENT_DECLINED` and leaves the booking pending; `tok_success` marks it
paid. A successful booking cannot be charged again.

```sh
curl -s -X POST http://localhost:3000/api/bookings/BOOKING_REFERENCE/pay \
  -H 'content-type: application/json' -H 'x-user-id: ada' \
  -d '{"paymentToken":"tok_success"}'
```

An unpaid booking can be cancelled by its attendee; its seats are restored.
Cancelling a paid booking is rejected because refunds are outside Build 4.

```sh
curl -s -X POST http://localhost:3000/api/bookings/BOOKING_REFERENCE/cancel \
  -H 'x-user-id: ada'
```

## Error responses

Errors use the same JSON shape:

```json
{ "error": { "code": "SOLD_OUT", "message": "Not enough tickets are available." } }
```

The API uses `400` for invalid input or malformed JSON, `401` for a missing
`x-user-id`, `402` for a declined mock payment, `403` for ownership failures,
`404` for missing records/routes, `409` for inventory or state conflicts, and
`500` for unexpected internal errors. Unexpected errors do not expose stack
traces or internal details.
