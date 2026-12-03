import {
  acceptWaitlistOffer,
  cancelBooking,
  getBookingTicket,
  listMyBookings,
  listWaitlistOffers,
  previewCancellation
} from '../api.js';
import { initializeSession } from '../session.js';
import { el, formatPrice } from '../ui.js';
import { createQrCanvas, validateTicketQrToken } from '../qr.js';

function showStatus(element, message, type = 'info') {
  element.hidden = !message;
  element.className = `feedback feedback-${type}`;
  element.textContent = message;
}

function bookingCard(booking, onCancel, ticket = null) {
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
  if (booking.status === 'paid' && ticket?.token) {
    const qrSection = el('section', {
      className: 'ticket-access',
      'aria-label': 'Paid admission QR ticket'
    }, [
      el('p', { className: 'field-hint' }, 'Generating QR ticket…')
    ]);
    card.append(qrSection);
    try {
      validateTicketQrToken(ticket.token);
      const qrCanvas = createQrCanvas(ticket.token, {
        ticketToken: true,
        moduleSize: 5,
        quietZone: 4,
        ariaLabel: `QR ticket for booking ${booking.reference}`
      });
      qrSection.replaceChildren(
        el('p', { className: 'field-hint' }, 'QR admission ticket'),
        qrCanvas,
        el('details', { className: 'ticket-code-details' }, [
          el('summary', {}, 'Show signed manual ticket code'),
          el('code', {
            className: 'ticket-token',
            'aria-label': `Signed ticket code for booking ${booking.reference}`
          }, ticket.token)
        ])
      );
    } catch (error) {
      qrSection.replaceChildren(el('p', {
        className: 'feedback feedback-error',
        role: 'status'
      }, error?.message || 'Your QR ticket could not be generated.'));
    }
  } else if (booking.status === 'paid' && ticket?.error) {
    card.append(el('p', {
      className: 'feedback feedback-error',
      role: 'status'
    }, ticket.error));
  }
  if (booking.status === 'pending' || booking.status === 'paid') {
    card.append(el('button', {
      className: 'button button-secondary',
      type: 'button',
      onClick: () => void onCancel(booking, card)
    }, 'Cancel booking'));
  }
  return card;
}

export async function initializeTicketsPage(root = document, dependencies = {}) {
  const {
    initializeSession: initializeCurrentSession = initializeSession,
    listMyBookings: fetchBookings = listMyBookings,
    getBookingTicket: fetchBookingTicket = getBookingTicket,
    listWaitlistOffers: fetchOffers = listWaitlistOffers,
    acceptWaitlistOffer: sendOfferAcceptance = acceptWaitlistOffer,
    cancelBooking: sendCancellation = cancelBooking,
    previewCancellation: fetchCancellationPreview = previewCancellation
  } = dependencies;

  const status = root.querySelector('#page-status');
  const list = root.querySelector('#ticket-list');
  let countdownTimers = [];
  list.setAttribute('aria-busy', 'true');
  list.replaceChildren(el('p', { className: 'loading-message' }, 'Loading your tickets…'));

  const session = await initializeCurrentSession();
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
    for (const timer of countdownTimers) {
      clearInterval(timer);
    }
    countdownTimers = [];
    showStatus(status, 'Loading your tickets…');
    try {
      const { bookings } = await fetchBookings();
      let offers = [];
      let offerError = null;
      try {
        ({ offers } = await fetchOffers());
      } catch (error) {
        offerError = error;
      }

      if (bookings.length === 0 && offers.length === 0) {
        showStatus(
          status,
          offerError ? (offerError.message || 'Waitlist offers could not be loaded.') : '',
          offerError ? 'error' : 'info'
        );
        list.replaceChildren(el('div', { className: 'empty-state' }, [
          el('span', { className: 'empty-mark', 'aria-hidden': 'true' }, '○'),
          el('h2', {}, 'No bookings yet'),
          el('p', {}, 'Your tickets will appear here after you book an event.')
        ]));
        return;
      }
      const content = await Promise.all(bookings.map(async (booking) => {
        let ticket = null;
        if (booking.status === 'paid') {
          try {
            ticket = await fetchBookingTicket(booking.reference);
          } catch (error) {
            ticket = { error: error.message || 'Ticket code could not be loaded.' };
          }
        }
        return bookingCard(booking, async (selected, card) => {
          const button = card.querySelector('button');
          let expectedRefund = 'No payment refund will be issued.';
          if (selected.status === 'paid') {
            try {
              const preview = await fetchCancellationPreview(selected.reference);
              expectedRefund = `Expected refund: ${formatPrice(preview.refundCents)} (${preview.refundPercent}%).`;
            } catch (error) {
              showStatus(status, error.message || 'Refund details could not be calculated.', 'error');
              return;
            }
          }
          if (!window.confirm(`Cancel this booking?\n${expectedRefund}`)) {
            return;
          }
          button.disabled = true;
          showStatus(status, 'Cancelling booking…');
          try {
            const result = await sendCancellation(selected.reference);
            const refundMessage = result.refund
              ? ` Refund: ${formatPrice(result.refund.refundCents)} (${result.refund.refundPercent}%).`
              : '';
            showStatus(status, `Booking cancelled.${refundMessage}`, 'success');
            await loadBookings();
          } catch (error) {
            showStatus(status, error.message || 'Booking could not be cancelled.', 'error');
            button.disabled = false;
          }
        }, ticket);
      }));

      for (const offer of offers) {
        const countdown = el('p', {}, '');
        const button = el('button', { className: 'button button-primary', type: 'button' }, 'Accept offer');
        const card = el('article', { className: 'record-card' }, [
          el('h2', { className: 'record-title' }, 'Waitlist seat offer'),
          el('p', {}, `Quantity: ${offer.quantity}. `),
          countdown,
          button
        ]);
        const updateCountdown = () => {
          const seconds = Math.max(0, Math.ceil((Date.parse(offer.expiresAt) - Date.now()) / 1000));
          const unit = seconds === 1 ? 'second' : 'seconds';
          countdown.textContent = `Expires in ${seconds} ${unit}.`;
          if (seconds === 0) {
            button.disabled = true;
          }
        };
        updateCountdown();
        const countdownTimer = setInterval(updateCountdown, 1000);
        countdownTimers.push(countdownTimer);
        if (typeof countdownTimer === 'object' && typeof countdownTimer.unref === 'function') {
          countdownTimer.unref();
        }
        button.addEventListener('click', async () => {
          try {
            const result = await sendOfferAcceptance(offer.id);
            showStatus(status, `Offer accepted. Booking reference ${result.booking.reference}.`, 'success');
            await loadBookings();
          } catch (error) {
            showStatus(status, error.message || 'Offer could not be accepted.', 'error');
            await loadBookings();
          }
        });
        content.push(card);
      }

      list.replaceChildren(...content);
      showStatus(
        status,
        offerError ? (offerError.message || 'Waitlist offers could not be loaded.') : '',
        offerError ? 'error' : 'info'
      );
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
