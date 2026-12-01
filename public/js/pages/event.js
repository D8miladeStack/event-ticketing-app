import { createBooking, getEvent, pay } from '../api.js';
import { el, formatPrice } from '../ui.js';

const dateFormatter = new Intl.DateTimeFormat('en-NG', {
  dateStyle: 'full',
  timeStyle: 'short'
});

export function remainingSeconds(holdExpiresAt, now = Date.now()) {
  const expiry = Date.parse(holdExpiresAt);
  if (!Number.isFinite(expiry)) {
    return 0;
  }
  return Math.max(0, Math.ceil((expiry - now) / 1000));
}

export function formatCountdown(holdExpiresAt, now = Date.now()) {
  const totalSeconds = remainingSeconds(holdExpiresAt, now);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function showStatus(element, message, type = 'info') {
  element.hidden = !message;
  element.className = `feedback feedback-${type}`;
  element.textContent = message;
}

function createDefinition(label, value) {
  return el('div', { className: 'detail-item' }, [
    el('dt', {}, label),
    el('dd', {}, value)
  ]);
}

function eventHeader(event) {
  return el('section', { className: 'event-hero', 'aria-labelledby': 'event-title' }, [
    el('div', { className: 'event-hero-artwork', role: 'img', 'aria-label': `Illustrated placeholder for ${event.title}` }, [
      el('span', { className: 'artwork-city' }, event.city),
      el('span', { className: 'artwork-symbol', 'aria-hidden': 'true' }, '✳')
    ]),
    el('div', { className: 'event-hero-copy' }, [
      el('p', { className: 'eyebrow' }, 'An upcoming gathering'),
      el('h1', { id: 'event-title' }, event.title),
      el('p', { className: 'event-description' }, event.description || 'Join your community for a memorable local event.'),
      el('dl', { className: 'event-details' }, [
        createDefinition('When', dateFormatter.format(new Date(event.startsAt))),
        createDefinition('Where', event.venue),
        createDefinition('City', event.city)
      ])
    ])
  ]);
}

function tierCard(tier, onBook) {
  const soldOut = tier.seatsLeft <= 0;
  const quantityId = `quantity-${tier.id}`;
  const status = el('p', {
    className: soldOut ? 'tier-status sold-out' : 'tier-status available'
  }, soldOut ? 'Sold out' : `${tier.seatsLeft} ${tier.seatsLeft === 1 ? 'seat' : 'seats'} left`);

  const form = el('form', {
    className: 'tier-booking-form',
    onSubmit: (event) => {
      event.preventDefault();
      void onBook(tier, quantity.value);
    }
  });
  const quantity = el('input', {
    id: quantityId,
    name: 'quantity',
    type: 'number',
    min: '1',
    max: String(Math.min(10, tier.seatsLeft)),
    step: '1',
    value: '1',
    required: true,
    disabled: soldOut,
    'aria-describedby': `${quantityId}-help`
  });
  form.append(
    el('div', { className: 'quantity-field' }, [
      el('label', { htmlFor: quantityId }, 'Quantity'),
      quantity,
      el('span', { id: `${quantityId}-help`, className: 'field-hint' }, `Limit ${Math.min(10, tier.seatsLeft)} per booking`)
    ]),
    el('button', {
      className: 'button button-primary',
      type: 'submit',
      disabled: soldOut
    }, soldOut ? 'Sold out' : 'Book tickets')
  );

  return el('article', {
    className: `tier-card${soldOut ? ' tier-card-sold-out' : ''}`
  }, [
    el('div', { className: 'tier-card-copy' }, [
      el('div', { className: 'tier-title-row' }, [
        el('h3', {}, tier.name),
        status
      ]),
      el('p', { className: 'tier-price' }, formatPrice(tier.priceCents))
    ]),
    form
  ]);
}

export async function initializeEventPage(root = document, location = window.location) {
  const pageStatus = root.querySelector('#page-status');
  const content = root.querySelector('#event-content');
  const detail = root.querySelector('#event-detail');
  const tierList = root.querySelector('#tier-list');
  const checkout = root.querySelector('#checkout');
  const eventId = new URLSearchParams(location.search).get('id');
  let eventRecord;
  let countdownTimer = null;
  let currentBooking = null;

  function stopCountdown() {
    if (countdownTimer !== null) {
      window.clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  async function refreshEvent() {
    const response = await getEvent(eventId);
    eventRecord = response.event;
    detail.replaceChildren(eventHeader(eventRecord));
    renderTiers();
  }

  function expireCheckout(
    countdown,
    paymentButton,
    tokenSelect,
    bookingBadge,
    paymentMessage
  ) {
    stopCountdown();
    if (currentBooking && currentBooking.status === 'pending') {
      currentBooking.status = 'expired';
    }
    countdown.textContent = '00:00';
    paymentButton.disabled = true;
    tokenSelect.disabled = true;
    bookingBadge.textContent = 'expired';
    bookingBadge.className = 'booking-badge status-expired';
    showStatus(paymentMessage, 'This ticket hold has expired. Please choose tickets again.', 'error');
    void refreshEvent().catch((error) => {
      showStatus(pageStatus, error.message || 'Event availability could not be refreshed.', 'error');
    });
  }

  function renderCheckout(booking) {
    stopCountdown();
    currentBooking = booking;
    const tier = eventRecord.tiers.find((record) => record.id === booking.tierId);
    const isPending = booking.status === 'pending';
    const expired = isPending && remainingSeconds(booking.holdExpiresAt) === 0;
    const paymentMessage = el('p', {
      className: 'feedback',
      role: 'status',
      'aria-live': 'polite',
      hidden: true
    });
    const countdown = el('strong', {
      className: 'countdown-value',
      'aria-live': 'off'
    }, formatCountdown(booking.holdExpiresAt));
    const bookingBadge = el('span', {
      className: `booking-badge status-${booking.status}`
    }, booking.status);
    const tokenId = 'mock-payment-token';
    const paymentButton = el('button', {
      className: 'button button-primary',
      type: 'submit',
      disabled: !isPending || expired
    }, 'Pay with mock card');
    const tokenSelect = el('select', {
      id: tokenId,
      name: 'paymentToken',
      required: true,
      disabled: !isPending || expired
    }, [
      el('option', { value: 'tok_success' }, 'Successful mock card'),
      el('option', { value: 'tok_declined' }, 'Declined mock card')
    ]);

    const paymentForm = el('form', {
      className: 'payment-form',
      onSubmit: async (submitEvent) => {
        submitEvent.preventDefault();
        if (!currentBooking || currentBooking.status !== 'pending') {
          return;
        }
        paymentButton.disabled = true;
        tokenSelect.disabled = true;
        showStatus(paymentMessage, 'Processing mock payment…');

        try {
          const result = await pay(currentBooking.reference, tokenSelect.value);
          currentBooking = result.booking;
          bookingBadge.textContent = currentBooking.status;
          bookingBadge.className = `booking-badge status-${currentBooking.status}`;
          countdown.textContent = 'Complete';
          stopCountdown();
          showStatus(
            paymentMessage,
            `Payment successful. Your booking reference is ${currentBooking.reference}.`,
            'success'
          );
        } catch (error) {
          if (remainingSeconds(currentBooking.holdExpiresAt) === 0) {
            expireCheckout(
              countdown,
              paymentButton,
              tokenSelect,
              bookingBadge,
              paymentMessage
            );
            return;
          }
          showStatus(
            paymentMessage,
            error.message || 'Payment could not be completed. Please try again.',
            'error'
          );
          paymentButton.disabled = false;
          tokenSelect.disabled = false;
        }
      }
    }, [
      el('div', { className: 'field' }, [
        el('label', { htmlFor: tokenId }, 'Choose a mock payment outcome'),
        tokenSelect
      ]),
      el('p', { className: 'checkout-note' }, 'Payment is simulated. No card numbers are requested or stored.'),
      paymentButton
    ]);

    checkout.hidden = false;
    checkout.replaceChildren(
      el('div', { className: 'checkout-heading' }, [
        el('div', {}, [
          el('p', { className: 'eyebrow' }, 'You’re almost there'),
          el('h2', { id: 'checkout-heading' }, 'Your checkout')
        ]),
        bookingBadge
      ]),
      el('dl', { className: 'checkout-details' }, [
        createDefinition('Event', eventRecord.title),
        createDefinition('Ticket tier', tier?.name ?? 'Ticket'),
        createDefinition('Quantity', String(booking.quantity)),
        createDefinition('Total', formatPrice(booking.amountCents)),
        createDefinition('Booking reference', booking.reference)
      ]),
      el('div', { className: 'hold-panel' }, [
        el('span', { className: 'hold-label' }, 'Seats held for'),
        countdown,
        el('span', { className: 'hold-caption' }, 'minutes : seconds')
      ]),
      paymentMessage,
      paymentForm
    );

    if (expired) {
      expireCheckout(
        countdown,
        paymentButton,
        tokenSelect,
        bookingBadge,
        paymentMessage
      );
    } else if (isPending) {
      countdownTimer = window.setInterval(() => {
        const seconds = remainingSeconds(booking.holdExpiresAt);
        countdown.textContent = formatCountdown(booking.holdExpiresAt);
        if (seconds === 0) {
          expireCheckout(
            countdown,
            paymentButton,
            tokenSelect,
            bookingBadge,
            paymentMessage
          );
        }
      }, 1000);
    } else {
      paymentButton.disabled = true;
      tokenSelect.disabled = true;
      countdown.textContent = booking.status === 'paid' ? 'Complete' : booking.status;
      showStatus(
        paymentMessage,
        booking.status === 'paid'
          ? `Payment successful. Your booking reference is ${booking.reference}.`
          : `This booking is ${booking.status} and cannot be paid.`,
        booking.status === 'paid' ? 'success' : 'error'
      );
    }
    checkout.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderTiers() {
    tierList.replaceChildren(...(
      eventRecord.tiers.length > 0
        ? eventRecord.tiers.map((tier) => tierCard(tier, async (selectedTier, rawQuantity) => {
          showStatus(pageStatus, '');
          const quantity = rawQuantity === '' ? 0 : Number(rawQuantity);
          try {
            const result = await createBooking({
              tierId: selectedTier.id,
              quantity
            });
            await refreshEvent();
            renderCheckout(result.booking);
          } catch (error) {
            showStatus(pageStatus, error.message || 'Booking could not be created.', 'error');
          }
        }))
        : [el('p', { className: 'empty-state' }, 'Ticket tiers are not available for this event.')]
    ));
  }

  if (!eventId) {
    showStatus(pageStatus, 'This event link is missing an event ID.', 'error');
    return;
  }

  showStatus(pageStatus, 'Loading event details…');
  try {
    await refreshEvent();
    document.title = `${eventRecord.title} | Gather`;
    content.hidden = false;
    pageStatus.hidden = true;
  } catch (error) {
    showStatus(
      pageStatus,
      error.code === 'NOT_FOUND'
        ? 'We could not find that event. It may have moved or is no longer published.'
        : error.message || 'Event details could not be loaded.',
      'error'
    );
  }
}

if (typeof document !== 'undefined') {
  const eventRoot = document.querySelector('#event-content');
  if (eventRoot) {
    void initializeEventPage(document);
  }
}
