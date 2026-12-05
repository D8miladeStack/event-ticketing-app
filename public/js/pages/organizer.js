import {
  addTicketTier,
  assignStaffToEvent,
  createEvent,
  listOrganizerEvents,
  publishEvent,
  unpublishEvent
} from '../api.js';
import { initializeSession } from '../session.js';
import { el, formatPrice } from '../ui.js';

function showStatus(element, message, type = 'info') {
  element.hidden = !message;
  element.className = `feedback feedback-${type}`;
  element.textContent = message;
}

function tierSummary(tier) {
  return el('li', { className: 'tier-summary' }, [
    el('strong', {}, tier.name),
    el('span', {}, `${formatPrice(tier.priceCents)} · ${tier.sold}/${tier.capacity} sold`)
  ]);
}

function eventCard(event, { onTier, onPublish, onUnpublish, onAssignStaff }) {
  const card = el('article', { className: 'record-card organizer-event' }, [
    el('div', { className: 'record-card-heading' }, [
      el('div', {}, [
        el('p', { className: 'eyebrow' }, `${event.city} · ${event.venue}`),
        el('h2', { className: 'record-title' }, event.title)
      ]),
      el('span', { className: `booking-badge status-${event.status}` }, event.status)
    ]),
    el('p', { className: 'event-date' }, new Date(event.startsAt).toLocaleString()),
    el('ul', { className: 'tier-summary-list' }, event.tiers.map(tierSummary))
  ]);

  if (event.status === 'draft') {
    const tierForm = el('form', { className: 'dashboard-form tier-create-form' });
    const tierNameId = `tier-name-${event.id}`;
    const tierPriceId = `tier-price-${event.id}`;
    const tierCapacityId = `tier-capacity-${event.id}`;
    const name = el('input', {
      id: tierNameId,
      name: 'name',
      required: true
    });
    const price = el('input', {
      id: tierPriceId,
      name: 'priceCents',
      type: 'number',
      min: '0',
      step: '1',
      required: true
    });
    const capacity = el('input', {
      id: tierCapacityId,
      name: 'capacity',
      type: 'number',
      min: '1',
      step: '1',
      required: true
    });
    tierForm.append(
      el('div', { className: 'field' }, [
        el('label', { htmlFor: tierNameId }, 'Tier name'),
        name
      ]),
      el('div', { className: 'field' }, [
        el('label', { htmlFor: tierPriceId }, 'Price (kobo)'),
        price
      ]),
      el('div', { className: 'field' }, [
        el('label', { htmlFor: tierCapacityId }, 'Capacity'),
        capacity
      ]),
      el('button', { className: 'button button-secondary', type: 'submit' }, 'Add tier')
    );
    tierForm.addEventListener('submit', (eventObject) => {
      eventObject.preventDefault();
      void onTier(event, tierForm);
    });
    card.append(tierForm);
    if (event.tiers.length > 0) {
      card.append(el('button', {
        className: 'button button-primary',
        type: 'button',
        onClick: () => void onPublish(event)
      }, 'Publish event'));
    }
  } else {
    card.append(el('button', {
      className: 'button button-secondary',
      type: 'button',
      onClick: () => void onUnpublish(event)
    }, 'Unpublish event'));
  }

  const staffForm = el('form', { className: 'dashboard-form tier-create-form' });
  const staffInputId = `staff-account-${event.id}`;
  const staffUserId = el('input', {
    id: staffInputId,
    name: 'staffUserId',
    type: 'text',
    required: true,
    autocomplete: 'off'
  });
  staffForm.append(
    el('div', { className: 'field' }, [
      el('label', { htmlFor: staffInputId }, 'Staff account ID'),
      staffUserId
    ]),
    el('button', {
      className: 'button button-secondary',
      type: 'submit'
    }, 'Assign staff')
  );
  staffForm.addEventListener('submit', (eventObject) => {
    eventObject.preventDefault();
    void onAssignStaff(event, staffForm);
  });
  card.append(staffForm);
  return card;
}

export async function initializeOrganizerPage(root = document) {
  const status = root.querySelector('#page-status');
  const form = root.querySelector('#event-form');
  const list = root.querySelector('#event-list');
  const createSection = root.querySelector('#create-event-section');
  const eventsSection = root.querySelector('#organizer-events-section');
  const organizerIdPanel = root.querySelector('#organizer-id-panel');
  const organizerIdValue = root.querySelector('#organizer-id-value');
  const copyOrganizerIdButton = root.querySelector('#copy-organizer-id');

  showStatus(status, 'Checking your organizer account…');
  const session = await initializeSession();
  if (session.status === 'error') {
    showStatus(status, 'Your account could not be verified. Check your connection and reload.', 'error');
    return;
  }
  if (!session.user) {
    showStatus(status, 'Log in with an organizer account to manage events.', 'info');
    status.append(' ', el('a', { href: '/login.html?returnTo=%2Forganizer.html' }, 'Log in'));
    return;
  }
  if (session.user.role !== 'organizer') {
    showStatus(status, 'Organizer tools require an organizer account.', 'error');
    return;
  }

  status.hidden = true;
  createSection.hidden = false;
  eventsSection.hidden = false;

  if (organizerIdPanel && organizerIdValue && session.user.id) {
    organizerIdValue.textContent = session.user.id;
    organizerIdPanel.hidden = false;
    copyOrganizerIdButton?.addEventListener('click', async () => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(session.user.id);
        } else {
          const temporaryInput = document.createElement('textarea');
          temporaryInput.value = session.user.id;
          temporaryInput.setAttribute('readonly', '');
          temporaryInput.style.position = 'absolute';
          temporaryInput.style.left = '-9999px';
          document.body.append(temporaryInput);
          temporaryInput.select();
          const copied = document.execCommand('copy');
          temporaryInput.remove();
          if (!copied) throw new Error('Copy is not available in this browser.');
        }
        showStatus(status, 'Your Organizer ID has been copied.', 'success');
      } catch (error) {
        showStatus(status, error.message || 'Your Organizer ID could not be copied.', 'error');
      }
    });
  }

  async function loadEvents() {
    list.setAttribute('aria-busy', 'true');
    list.replaceChildren(el('p', { className: 'loading-message' }, 'Loading your events…'));
    try {
      const { events } = await listOrganizerEvents();
      if (events.length === 0) {
        list.replaceChildren(el('div', { className: 'empty-state' }, [
          el('span', { className: 'empty-mark', 'aria-hidden': 'true' }, '○'),
          el('h3', {}, 'No events yet'),
          el('p', {}, 'Create a draft above to start planning.')
        ]));
        return;
      }
      list.replaceChildren(...events.map((event) => eventCard(event, {
        onTier: async (selectedEvent, tierForm) => {
          const data = new FormData(tierForm);
          const button = tierForm.querySelector('button');
          button.disabled = true;
          showStatus(status, 'Adding ticket tier…');
          try {
            await addTicketTier(selectedEvent.id, {
              name: String(data.get('name') ?? '').trim(),
              priceCents: Number(data.get('priceCents')),
              capacity: Number(data.get('capacity'))
            });
            showStatus(status, 'Ticket tier added.', 'success');
            await loadEvents();
          } catch (error) {
            showStatus(status, error.message || 'Ticket tier could not be added.', 'error');
            button.disabled = false;
          }
        },
        onPublish: async (selectedEvent) => {
          showStatus(status, 'Publishing event…');
          try {
            await publishEvent(selectedEvent.id);
            showStatus(status, 'Event published.', 'success');
            await loadEvents();
          } catch (error) {
            showStatus(status, error.message || 'Event could not be published.', 'error');
          }
        },
        onUnpublish: async (selectedEvent) => {
          showStatus(status, 'Unpublishing event…');
          try {
            await unpublishEvent(selectedEvent.id);
            showStatus(status, 'Event unpublished.', 'success');
            await loadEvents();
          } catch (error) {
            showStatus(status, error.message || 'Event could not be unpublished.', 'error');
          }
        },
        onAssignStaff: async (selectedEvent, staffForm) => {
          const data = new FormData(staffForm);
          const button = staffForm.querySelector('button');
          button.disabled = true;
          showStatus(status, 'Assigning staff to event…');
          try {
            await assignStaffToEvent(
              selectedEvent.id,
              String(data.get('staffUserId') ?? '').trim()
            );
            staffForm.reset();
            showStatus(status, 'Staff member assigned to this event.', 'success');
          } catch (error) {
            showStatus(status, error.message || 'Staff member could not be assigned.', 'error');
          } finally {
            button.disabled = false;
          }
        }
      })));
    } catch (error) {
      showStatus(status, error.message || 'Your events could not be loaded.', 'error');
      list.replaceChildren();
    } finally {
      list.setAttribute('aria-busy', 'false');
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    showStatus(status, 'Saving draft event…');
    try {
      await createEvent({
        title: String(data.get('title') ?? '').trim(),
        category: String(data.get('category') ?? '').trim(),
        description: String(data.get('description') ?? '').trim(),
        city: String(data.get('city') ?? '').trim(),
        venue: String(data.get('venue') ?? '').trim(),
        startsAt: String(data.get('startsAt') ?? '')
      });
      form.reset();
      showStatus(status, 'Draft event created.', 'success');
      await loadEvents();
    } catch (error) {
      showStatus(status, error.message || 'Event could not be created.', 'error');
    } finally {
      button.disabled = false;
    }
  });

  await loadEvents();
}

if (typeof document !== 'undefined') {
  const form = document.querySelector('#event-form');
  if (form) {
    void initializeOrganizerPage();
  }
}
