import { DomainError, validationError } from '../domain/errors.js';
import { createGuards } from './guards.js';
import { clearSessionCookie, setSessionCookie } from './sessionCookie.js';

function sendJson(response, statusCode, data) {
  const body = JSON.stringify(data);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  response.end(body);
}

function requireObject(body, label) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw validationError(`${label} must be a JSON object.`);
  }
  return body;
}

export function registerApiRoutes(router, {
  eventService,
  bookingService,
  authService,
  repository,
  tokenService,
  ticketTokenService,
  checkinService,
  waitlistService,
  seatService,
  secureCookies = false,
  rateLimiter
}) {
  if (!eventService || !bookingService || !authService || !repository || !tokenService) {
    throw new TypeError('API routes require all application services and authentication dependencies.');
  }

  const { requireUser, optionalUser, requireRole } = createGuards({
    repository,
    tokenService,
    secureCookies
  });

  router.register('POST', '/api/auth/signup', async ({ request, response, body }) => {
    const result = await authService.signup(body);
    setSessionCookie(response, request, result.token, secureCookies);
    sendJson(response, 201, { token: result.token, user: result.user });
  });

  router.register('POST', '/api/auth/login', async ({ request, response, body }) => {
    const loginAttempt = rateLimiter?.beginLoginAttempt(
      request.socket?.remoteAddress,
      body?.email
    );

    if (loginAttempt && !loginAttempt.allowed) {
      response.setHeader('Retry-After', String(loginAttempt.retryAfterSeconds));
      sendJson(response, 429, {
        error: {
          code: 'RATE_LIMITED',
          message: `Too many unsuccessful sign-in attempts. Please try again in ${loginAttempt.retryAfterSeconds} seconds.`
        }
      });
      return;
    }

    try {
      const result = await authService.login(body);
      loginAttempt?.succeed();
      setSessionCookie(response, request, result.token, secureCookies);
      sendJson(response, 200, { token: result.token, user: result.user });
    } catch (error) {
      if (error?.code === 'INVALID_CREDENTIALS') {
        loginAttempt?.fail();
      } else {
        loginAttempt?.release();
      }
      throw error;
    }
  });

  router.register('POST', '/api/auth/logout', async ({ request, response }) => {
    await requireUser({ request });
    await tokenService.revoke(request.authenticatedToken);
    clearSessionCookie(response, request, secureCookies);
    sendJson(response, 200, { status: 'logged_out' });
  });

  router.register('GET', '/api/auth/me', async (context) => {
    const user = await requireUser(context);
    sendJson(context.response, 200, {
      user: await authService.getCurrentUser(user.id)
    });
  });

  router.register('POST', '/api/events', async ({ request, response, body }) => {
    const user = requireRole(await requireUser({ request }), 'organizer');
    const event = await eventService.createEvent(user.id, body);
    sendJson(response, 201, { event });
  });

  router.register('POST', '/api/events/:id/tiers', async ({ request, response, params, body }) => {
    const user = requireRole(await requireUser({ request }), 'organizer');
    const tier = await eventService.addTicketTier(
      user.id,
      params.id,
      body
    );
    sendJson(response, 201, { tier });
  });

  router.register('POST', '/api/events/:id/publish', async ({ request, response, params }) => {
    const user = requireRole(await requireUser({ request }), 'organizer');
    const event = await eventService.publishEvent(user.id, params.id);
    sendJson(response, 200, { event });
  });

  router.register('POST', '/api/events/:id/unpublish', async ({ request, response, params }) => {
    const user = requireRole(await requireUser({ request }), 'organizer');
    const event = await eventService.unpublishEvent(user.id, params.id);
    sendJson(response, 200, { event });
  });

  router.register('POST', '/api/events/:id/staff', async ({ request, response, params, body }) => {
    const user = requireRole(await requireUser({ request }), 'organizer');
    const assignment = requireObject(body, 'Staff assignment');
    const result = await eventService.assignStaffToEvent(
      user.id,
      params.id,
      assignment.staffUserId
    );
    sendJson(response, 201, { assignment: result });
  });

  router.register('GET', '/api/staff/events', async ({ request, response }) => {
    const user = requireRole(await requireUser({ request }), 'staff');
    const events = await eventService.listEventsForStaff(user.id);
    sendJson(response, 200, { events });
  });

  router.register('GET', '/api/events', async ({ response, url }) => {
    const events = await eventService.searchPublishedEvents(url.searchParams);
    sendJson(response, 200, { events });
  });

  router.register('GET', '/api/events/:id', async ({ request, response, params }) => {
    const user = await optionalUser({ request });
    const event = await eventService.getEvent(
      params.id,
      user?.id
    );
    sendJson(response, 200, { event });
  });

  router.register('POST', '/api/bookings', async ({ request, response, body }) => {
    const user = requireRole(await requireUser({ request }), 'attendee');
    const booking = await bookingService.createBooking(user.id, body);
    sendJson(response, 201, { booking });
  });

  router.register('GET', '/api/bookings', async (context) => {
    const user = requireRole(await requireUser(context), 'attendee');
    const bookings = await bookingService.listBookingsForUser(user.id);
    sendJson(context.response, 200, { bookings });
  });

  router.register('GET', '/api/organizer/events', async (context) => {
    const user = requireRole(await requireUser(context), 'organizer');
    const events = await eventService.listEventsForOrganizer(user.id);
    sendJson(context.response, 200, { events });
  });

  router.register('GET', '/api/bookings/:reference', async ({ request, response, params }) => {
    const user = requireRole(await requireUser({ request }), 'attendee');
    const booking = await bookingService.getBooking(
      user.id,
      params.reference
    );
    sendJson(response, 200, { booking });
  });

  if (ticketTokenService) {
    router.register('GET', '/api/bookings/:reference/ticket', async ({ request, response, params }) => {
      const user = requireRole(await requireUser({ request }), 'attendee');
      const ticket = await bookingService.getTicketToken(user.id, params.reference);
      sendJson(response, 200, ticket);
    });
  }

  router.register('POST', '/api/bookings/:reference/pay', async ({ request, response, params, body }) => {
    const user = requireRole(await requireUser({ request }), 'attendee');
    const payment = requireObject(body, 'Payment');
    if (Object.hasOwn(payment, 'cardNumber')) {
      throw validationError('Card numbers are not accepted; provide a paymentToken.');
    }
    const booking = await bookingService.payBooking(
      user.id,
      params.reference,
      payment.paymentToken
    );
    sendJson(response, 200, { booking });
  });

  router.register('POST', '/api/bookings/:reference/cancel', async ({ request, response, params }) => {
    const user = requireRole(await requireUser({ request }), 'attendee');
    const booking = await bookingService.cancelBooking(
      user.id,
      params.reference
    );
    sendJson(response, 200, {
      booking: booking.booking ?? booking,
      refund: booking.refund ?? null
    });
  });

  router.register('GET', '/api/bookings/:reference/refund-preview', async ({ request, response, params }) => {
    const user = requireRole(await requireUser({ request }), 'attendee');
    const preview = await bookingService.previewCancellation(user.id, params.reference);
    sendJson(response, 200, preview);
  });

  router.register('POST', '/api/waitlist', async ({ request, response, body }) => {
    const user = requireRole(await requireUser({ request }), 'attendee');
    const result = await waitlistService.join(user.id, requireObject(body, 'Waitlist'));
    sendJson(response, 201, { waitlistEntry: result.entry, position: result.position });
  });

  router.register('GET', '/api/waitlist/offers', async ({ request, response }) => {
    const user = requireRole(await requireUser({ request }), 'attendee');
    const offers = await seatService.listActiveOffersForUser(user.id);
    sendJson(response, 200, { offers });
  });

  router.register('POST', '/api/waitlist/offers/:id/accept', async ({ request, response, params }) => {
    const user = requireRole(await requireUser({ request }), 'attendee');
    const result = await seatService.accept(user.id, params.id);
    sendJson(response, 200, result);
  });

  if (checkinService) {
    router.register('POST', '/api/checkin', async ({ request, response, body }) => {
      const user = requireRole(await requireUser({ request }), 'staff');
      const result = await checkinService.checkIn(
        user.id,
        requireObject(body, 'Check-in')
      );
      if (result.duplicate) {
        sendJson(response, 409, {
          error: {
            code: 'DUPLICATE',
            message: 'This ticket was already checked in.',
            checkedInAt: result.checkedInAt
          }
        });
        return;
      }
      sendJson(response, 200, result);
    });
  }

  return router;
}
