import { cancelBooking, listMyBookings } from '../api.js';
import { initializeSession } from '../session.js';
import { el, formatPrice } from '../ui.js';

function showStatus(element, message, type = 'info') {
  element.hidden = !message;
  element.className = `feedback feedback-${type}`;
  element.textContent = message;
}

function bookingCard(booking, onCancel) {
  const card = el('article', { className: 'record-card' }, [
    el('div', { className: 'record-card-heading' }, [
      el('div', {}, [
        el('p', { className: 'eyebrow' }, booking.eventTitle),
        el('h2', { className: 'record-title' }, booking.tierName)
      ]),
      el('span', { className: `booking-badge status-${booking.status}` }, booking.status)
    ]),
    el('dl', { className: 'record-details' }, [
      el('div', { className: 'detail-item' }, [
        el('dt', {}, 'Reference'),
        el('dd', {}, booking.reference)
      ]),
      el('div', { className: 'detail-item' }, [
        el('dt', {}, 'Tickets'),
        el('dd', {}, String(booking.quantity))
      ]),
      el('div', { className: 'detail-item' }, [
        el('dt', {}, 'Total'),
        el('dd', {}, formatPrice(booking.amountCents))
      ])
    ])
  ]);
  if (booking.status === 'pending') {
    card.append(el('button', {
      className: 'button button-secondary',
      type: 'button',
      onClick: () => void onCancel(booking, card)
    }, 'Cancel booking'));
  }
  return card;
}

export async function initializeTicketsPage(root = document) {
  const status = root.querySelector('#page-status');
  const list = root.querySelector('#ticket-list');
  list.setAttribute('aria-busy', 'true');
  list.replaceChildren(el('p', { className: 'loading-message' }, 'Loading your tickets…'));

  const session = await initializeSession();
  if (session.status === 'error') {
    showStatus(status, 'Your account could not be verified. Check your connection and reload.', 'error');
    list.replaceChildren();
    list.setAttribute('aria-busy', 'false');
    return;
  }
  if (!session.user) {
    showStatus(status, 'Log in with an attendee account to view your tickets.', 'info');
    status.append(' ', el('a', { href: '/login.html?returnTo=%2Ftickets.html' }, 'Log in'));
    list.replaceChildren();
    list.setAttribute('aria-busy', 'false');
    return;
  }
  if (session.user.role !== 'attendee') {
    showStatus(status, 'My Tickets is available to attendee accounts.', 'error');
    list.replaceChildren();
    list.setAttribute('aria-busy', 'false');
    return;
  }

  async function loadBookings() {
    showStatus(status, 'Loading your tickets…');
    try {
      const { bookings } = await listMyBookings();
      if (bookings.length === 0) {
        showStatus(status, '');
        list.replaceChildren(el('div', { className: 'empty-state' }, [
          el('span', { className: 'empty-mark', 'aria-hidden': 'true' }, '○'),
          el('h2', {}, 'No bookings yet'),
          el('p', {}, 'Your tickets will appear here after you book an event.')
        ]));
        return;
      }
      list.replaceChildren(...bookings.map((booking) => bookingCard(
        booking,
        async (selected, card) => {
          const button = card.querySelector('button');
          button.disabled = true;
          showStatus(status, 'Cancelling booking…');
          try {
            await cancelBooking(selected.reference);
            showStatus(status, 'Booking cancelled.', 'success');
            await loadBookings();
          } catch (error) {
            showStatus(status, error.message || 'Booking could not be cancelled.', 'error');
            button.disabled = false;
          }
        }
      )));
      showStatus(status, '');
    } catch (error) {
      showStatus(status, error.message || 'Your tickets could not be loaded.', 'error');
      list.replaceChildren();
    } finally {
      list.setAttribute('aria-busy', 'false');
    }
  }

  await loadBookings();
}

if (typeof document !== 'undefined') {
  const list = document.querySelector('#ticket-list');
  if (list) {
    void initializeTicketsPage();
  }
}
