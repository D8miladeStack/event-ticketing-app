
import { listEvents } from '../api.js';
import { el, formatPrice } from '../ui.js';

const dateFormatter = new Intl.DateTimeFormat('en-NG', {
  dateStyle: 'medium',
  timeStyle: 'short'
});

function formatDate(value) {
  return dateFormatter.format(new Date(value));
}

function eventCard(event, index = 0) {
  const startingPrice = event.cheapestPriceCents === null
    ? 'No ticket tiers'
    : `From ${formatPrice(event.cheapestPriceCents)}`;

  const seatsText = event.seatsLeft === 1
    ? '1 seat left'
    : `${event.seatsLeft} seats left`;

  const artworkSymbols = ['✳', '✦', '◈'];
  const symbol = artworkSymbols[index % artworkSymbols.length];

  return el('article', {
    className: 'event-card'
  }, [
    el('div', {
      className: 'event-artwork',
      role: 'img',
      'aria-label': `Illustrated event artwork for ${event.title}`
    }, [
      el('span', {
        className: 'artwork-city'
      }, event.city),

      el('span', {
        className: 'artwork-symbol',
        'aria-hidden': 'true'
      }, symbol)
    ]),

    el('div', {
      className: 'event-card-body'
    }, [
      el('p', {
        className: 'event-date'
      }, formatDate(event.startsAt)),

      el('span', {
        className: 'event-category'
      }, event.category || 'Community'),

      el('h3', {
        className: 'event-card-title'
      }, [
        el('a', {
          href: `/event.html?id=${encodeURIComponent(event.id)}`
        }, event.title)
      ]),

      el('p', {
        className: 'event-location'
      }, `${event.venue} · ${event.city}`),

      el('p', {
        className: 'event-card-description'
      }, event.description || 'Join your community for a memorable local event.'),

      el('div', {
        className: 'event-card-bottom'
      }, [
        el('p', {
          className: 'event-price'
        }, startingPrice),

        el('p', {
          className: 'event-availability'
        }, seatsText)
      ])
    ])
  ]);
}

function criteriaFromForm(form) {
  const data = new FormData(form);
  const criteria = {};

  for (const key of ['q', 'city', 'from', 'to', 'maxPriceCents']) {
    const value = String(data.get(key) ?? '').trim();

    if (value !== '') {
      criteria[key] = value;
    }
  }

  criteria.onlyAvailable = data.has('onlyAvailable');

  return {
    criteria,
    sortBy: String(data.get('sort') ?? 'date')
  };
}

function showStatus(status, message, type = 'info') {
  status.hidden = !message;
  status.className = `feedback feedback-${type}`;
  status.textContent = message;
}

export async function initializeHome(root = document, {
  listEvents: fetchEvents = listEvents
} = {}) {
  const form = root.querySelector('#event-filters');
  const list = root.querySelector('#event-list');
  const status = root.querySelector('#event-status');
  const count = root.querySelector('#result-count');

  if (!form || !list || !status || !count) {
    return;
  }

  async function loadEvents(criteria = {}, sortBy = 'date') {
    list.setAttribute('aria-busy', 'true');

    list.replaceChildren(
      el('p', {
        className: 'loading-message'
      }, 'Finding exciting events for you…')
    );

    showStatus(status, '');
    count.textContent = '';

    try {
      const { events } = await fetchEvents(criteria, sortBy);

      list.replaceChildren(
        ...(
          events.length > 0
            ? events.map((event, index) => eventCard(event, index))
            : [
              el('div', {
                className: 'empty-state'
              }, [
                el('span', {
                  className: 'empty-mark',
                  'aria-hidden': 'true'
                }, '✳'),

                el('h3', {}, 'No events found'),

                el('p', {}, 'Try another search or adjust your filters to discover more events.')
              ])
            ]
        )
      );

      count.textContent = `${events.length} ${
        events.length === 1 ? 'event' : 'events'
      } to explore`;
    } catch (error) {
      list.replaceChildren();
      count.textContent = '';

      showStatus(
        status,
        error.message || 'Events could not be loaded. Please try again.',
        'error'
      );
    } finally {
      list.setAttribute('aria-busy', 'false');
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();

    const { criteria, sortBy } = criteriaFromForm(form);

    void loadEvents(criteria, sortBy);
  });

  form.addEventListener('reset', () => {
    window.setTimeout(() => {
      void loadEvents();
    }, 0);
  });

  await loadEvents();
}

if (typeof document !== 'undefined') {
  const homeRoot = document.querySelector('#event-filters');

  if (homeRoot) {
    void initializeHome(document);
  }
}
