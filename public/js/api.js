import { getAccessToken } from './authToken.js';

export class ApiError extends Error {
  constructor(code, message, status = 0, body = null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.body = body ?? { error: { code, message } };
  }
}

function notifySessionExpired() {
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('gather:session-expired'));
  }
}

export async function apiRequest(path, {
  method = 'GET',
  body,
  authenticated = true
} = {}) {
  const headers = { Accept: 'application/json' };

  if (authenticated) {
    const token = getAccessToken();

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
  } catch {
    throw new ApiError(
      'NETWORK_ERROR',
      'The server could not be reached. Check your connection and try again.'
    );
  }

  let data;
  try {
    data = response.status === 204 ? {} : await response.json();
  } catch {
    throw new ApiError(
      'INVALID_RESPONSE',
      'The server returned an invalid response.',
      response.status
    );
  }

  if (!response.ok) {
    const code = data?.error?.code ?? 'REQUEST_FAILED';
    const message = data?.error?.message ?? 'The request could not be completed.';
    if (authenticated && response.status === 401) {
      notifySessionExpired();
    }
    throw new ApiError(code, message, response.status, data);
  }

  return data;
}

function eventQuery(criteria = {}, sortBy = 'date') {
  const query = new URLSearchParams();
  for (const key of ['q', 'city', 'from', 'to', 'maxPriceCents']) {
    if (criteria[key] !== undefined && criteria[key] !== '') {
      query.set(key, String(criteria[key]));
    }
  }
  if (criteria.onlyAvailable !== undefined) {
    query.set('onlyAvailable', String(criteria.onlyAvailable));
  }
  query.set('sort', sortBy);
  return query.toString();
}

export function listEvents(criteria = {}, sortBy = 'date') {
  return apiRequest(`/api/events?${eventQuery(criteria, sortBy)}`, {
    authenticated: false
  });
}

export function getEvent(eventId) {
  return apiRequest(`/api/events/${encodeURIComponent(eventId)}`);
}

export function createBooking(input) {
  return apiRequest('/api/bookings', { method: 'POST', body: input });
}

export function pay(reference, paymentToken) {
  return apiRequest(
    `/api/bookings/${encodeURIComponent(reference)}/pay`,
    { method: 'POST', body: { paymentToken } }
  );
}

export function cancelBooking(reference) {
  return apiRequest(
    `/api/bookings/${encodeURIComponent(reference)}/cancel`,
    { method: 'POST' }
  );
}

export function previewCancellation(reference) {
  return apiRequest(
    `/api/bookings/${encodeURIComponent(reference)}/refund-preview`
  );
}

export function joinWaitlist(tierId, quantity = 1) {
  return apiRequest('/api/waitlist', {
    method: 'POST',
    body: { tierId, quantity }
  });
}

export function listWaitlistOffers() {
  return apiRequest('/api/waitlist/offers');
}

export function acceptWaitlistOffer(offerId) {
  return apiRequest(`/api/waitlist/offers/${encodeURIComponent(offerId)}/accept`, {
    method: 'POST'
  });
}

export function signup(input) {
  return apiRequest('/api/auth/signup', {
    method: 'POST',
    body: input,
    authenticated: false
  });
}

export function login(input) {
  return apiRequest('/api/auth/login', {
    method: 'POST',
    body: input,
    authenticated: false
  });
}

export function logout() {
  return apiRequest('/api/auth/logout', { method: 'POST' });
}

export function getCurrentUser() {
  return apiRequest('/api/auth/me');
}

export function listMyBookings() {
  return apiRequest('/api/bookings');
}

export function getBookingTicket(reference) {
  return apiRequest(`/api/bookings/${encodeURIComponent(reference)}/ticket`);
}

export function checkInTicket(token, eventId) {
  return apiRequest('/api/checkin', {
    method: 'POST',
    body: { token, eventId }
  });
}

export function listStaffEvents() {
  return apiRequest('/api/staff/events');
}

export function listOrganizerEvents() {
  return apiRequest('/api/organizer/events');
}

export function createEvent(input) {
  return apiRequest('/api/events', { method: 'POST', body: input });
}

export function addTicketTier(eventId, input) {
  return apiRequest(`/api/events/${encodeURIComponent(eventId)}/tiers`, {
    method: 'POST',
    body: input
  });
}

export function publishEvent(eventId) {
  return apiRequest(`/api/events/${encodeURIComponent(eventId)}/publish`, {
    method: 'POST'
  });
}

export function unpublishEvent(eventId) {
  return apiRequest(`/api/events/${encodeURIComponent(eventId)}/unpublish`, {
    method: 'POST'
  });
}

export function assignStaffToEvent(eventId, staffUserId) {
  return apiRequest(`/api/events/${encodeURIComponent(eventId)}/staff`, {
    method: 'POST',
    body: { staffUserId }
  });
}
