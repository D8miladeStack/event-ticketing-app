import { DomainError, validationError } from '../domain/errors.js';

function sendJson(response, statusCode, data) {
  const body = JSON.stringify(data);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  response.end(body);
}

function userIdFrom(request) {
  const userId = request.headers['x-user-id'];
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw new DomainError('UNAUTHENTICATED', 'A non-empty x-user-id header is required.');
  }
  return userId.trim();
}

function requireObject(body, label) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw validationError(`${label} must be a JSON object.`);
  }
  return body;
}

export function registerApiRoutes(router, { eventService, bookingService }) {
  if (!eventService || !bookingService) {
    throw new TypeError('API routes require event and booking services.');
  }

  router.register('POST', '/api/events', async ({ request, response, body }) => {
    const event = await eventService.createEvent(userIdFrom(request), body);
    sendJson(response, 201, { event });
  });

  router.register('POST', '/api/events/:id/tiers', async ({ request, response, params, body }) => {
    const tier = await eventService.addTicketTier(
      userIdFrom(request),
      params.id,
      body
    );
    sendJson(response, 201, { tier });
  });

  router.register('POST', '/api/events/:id/publish', async ({ request, response, params }) => {
    const event = await eventService.publishEvent(userIdFrom(request), params.id);
    sendJson(response, 200, { event });
  });

  router.register('POST', '/api/events/:id/unpublish', async ({ request, response, params }) => {
    const event = await eventService.unpublishEvent(userIdFrom(request), params.id);
    sendJson(response, 200, { event });
  });

  router.register('GET', '/api/events', async ({ response, url }) => {
    const events = await eventService.searchPublishedEvents(url.searchParams);
    sendJson(response, 200, { events });
  });

  router.register('GET', '/api/events/:id', async ({ request, response, params }) => {
    const event = await eventService.getEvent(
      params.id,
      request.headers['x-user-id']
    );
    sendJson(response, 200, { event });
  });

  router.register('POST', '/api/bookings', async ({ request, response, body }) => {
    const booking = await bookingService.createBooking(userIdFrom(request), body);
    sendJson(response, 201, { booking });
  });

  router.register('GET', '/api/bookings/:reference', async ({ request, response, params }) => {
    const booking = await bookingService.getBooking(
      userIdFrom(request),
      params.reference
    );
    sendJson(response, 200, { booking });
  });

  router.register('POST', '/api/bookings/:reference/pay', async ({ request, response, params, body }) => {
    const payment = requireObject(body, 'Payment');
    if (Object.hasOwn(payment, 'cardNumber')) {
      throw validationError('Card numbers are not accepted; provide a paymentToken.');
    }
    const booking = await bookingService.payBooking(
      userIdFrom(request),
      params.reference,
      payment.paymentToken
    );
    sendJson(response, 200, { booking });
  });

  router.register('POST', '/api/bookings/:reference/cancel', async ({ request, response, params }) => {
    const booking = await bookingService.cancelBooking(
      userIdFrom(request),
      params.reference
    );
    sendJson(response, 200, { booking });
  });

  return router;
}
