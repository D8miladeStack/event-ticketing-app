import test from 'node:test';
import assert from 'node:assert/strict';
import { el, formatPrice } from '../public/js/ui.js';
import {
  formatCountdown,
  initializeEventPage,
  remainingSeconds
} from '../public/js/pages/event.js';
import { initializeTicketsPage } from '../public/js/pages/tickets.js';
import { initializeHome } from '../public/js/pages/home.js';
import { createMockApi } from '../public/js/mockApi.js';

class FakeNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.children = [];
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes) {
    this.children = nodes.map((node) =>
      node instanceof FakeNode ? node : new FakeText(String(node))
    );
  }

  set textContent(value) {
    this.children = value === '' ? [] : [new FakeText(String(value))];
  }

  get textContent() {
    return this.children.map((child) => child.textContent).join('');
  }
}

class FakeText extends FakeNode {
  constructor(value) {
    super(3);
    this.value = value;
  }

  get textContent() {
    return this.value;
  }
}

class FakeElement extends FakeNode {
  constructor(tagName) {
    super(1);
    this.tagName = tagName.toUpperCase();
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.listeners = new Map();
    this.className = '';
    this.type = '';
    this.disabled = false;
  }

  setAttribute(name, value) {
    this.attributes.set(name, value);
  }

  addEventListener(name, handler) {
    this.listeners.set(name, handler);
  }

  getContext(type) {
    if (type !== '2d') return null;
    return {
      fillStyle: '',
      fillRect() {}
    };
  }

  dispatch(name) {
    this.listeners.get(name)?.({ type: name, target: this });
  }

  querySelector(selector) {
    if (selector === 'button') {
      return this.children.find((child) =>
        child instanceof FakeElement && child.tagName === 'BUTTON'
      ) ?? null;
    }
    for (const child of this.children) {
      if (child instanceof FakeElement) {
        const result = child.querySelector(selector);
        if (result) return result;
      }
    }
    return null;
  }
}

function fakeRoot(elements) {
  return {
    querySelector(selector) {
      return elements.get(selector) ?? null;
    }
  };
}

function withFakeDocument(operation) {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement: (tagName) => new FakeElement(tagName),
    createTextNode: (value) => new FakeText(value)
  };
  try {
    operation();
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
}

async function withFakeDocumentAsync(operation) {
  const previousDocument = globalThis.document;
  globalThis.document = {
    title: '',
    createElement: (tagName) => new FakeElement(tagName),
    createTextNode: (value) => new FakeText(value)
  };
  try {
    await operation();
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
}

test('tickets page keeps active waitlist offers visible after bookings finish loading', async () => {
  await withFakeDocumentAsync(async () => {
    const status = new FakeElement('p');
    const list = new FakeElement('div');
    const root = fakeRoot(new Map([
      ['#page-status', status],
      ['#ticket-list', list]
    ]));

    await initializeTicketsPage(root, {
      initializeSession: async () => ({
        status: 'authenticated',
        user: { id: 'attendee-1', role: 'attendee' }
      }),
      listMyBookings: async () => ({
        bookings: [{
          reference: 'TKT-BOOKING',
          eventTitle: 'Future Event',
          tierName: 'General',
          quantity: 1,
          amountCents: 5000,
          status: 'paid'
        }]
      }),
      getBookingTicket: async (reference) => ({
        token: 'eyJib29raW5nUmVmZXJlbmNlIjoiVEtULUFCMjNDREVGIiwiaXNzdWVkYXQiOjE3OTY0MDAwMDB9.aBCdEfGh'
      }),
      listWaitlistOffers: async () => ({
        offers: [{
          id: 'offer-1',
          quantity: 1,
          expiresAt: new Date(Date.now() + 60_000).toISOString()
        }]
      })
    });

    assert.strictEqual(list.children.length, 2);
    assert.strictEqual(list.textContent.includes('Future Event'), true);
    assert.strictEqual(list.textContent.includes('Waitlist seat offer'), true);
    assert.strictEqual(list.textContent.includes('Accept offer'), true);
    assert.strictEqual(list.textContent.includes('eyJib29raW5nUmVmZXJlbmNlIjoiVEtULUFCMjNDREVGIiwiaXNzdWVkYXQiOjE3OTY0MDAwMDB9.aBCdEfGh'), true);
  });
});

test('active waitlist offer countdown updates each second and disables acceptance at expiry', async () => {
  const originalNow = Date.now;
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  let now = Date.parse('2027-01-01T00:00:00Z');
  const intervals = [];
  Date.now = () => now;
  globalThis.setInterval = (callback, delay) => {
    intervals.push({ callback, delay, unref() {} });
    return intervals[intervals.length - 1];
  };
  globalThis.clearInterval = () => {};
  try {
    await withFakeDocumentAsync(async () => {
      const status = new FakeElement('p');
      const list = new FakeElement('div');
      const root = fakeRoot(new Map([
        ['#page-status', status],
        ['#ticket-list', list]
      ]));
      await initializeTicketsPage(root, {
        initializeSession: async () => ({
          status: 'authenticated',
          user: { id: 'attendee-1', role: 'attendee' }
        }),
        listMyBookings: async () => ({ bookings: [] }),
        listWaitlistOffers: async () => ({
          offers: [{
            id: 'offer-countdown',
            quantity: 1,
            expiresAt: new Date(now + 2_000).toISOString()
          }]
        })
      });

      const card = list.children[0];
      const countdown = card.children[2];
      const acceptButton = card.children[3];
      assert.equal(countdown.textContent, 'Expires in 2 seconds.');
      assert.equal(intervals[0].delay, 1000);
      now += 1_000;
      intervals[0].callback();
      assert.equal(countdown.textContent, 'Expires in 1 second.');
      now += 1_000;
      intervals[0].callback();
      assert.equal(countdown.textContent, 'Expires in 0 seconds.');
      assert.equal(acceptButton.disabled, true);
    });
  } finally {
    Date.now = originalNow;
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
  }
});

test('Build 6 el creates elements with properties, attributes, and event handlers', () => {
  withFakeDocument(() => {
    let clicked = false;
    const button = el('button', {
      type: 'button',
      disabled: true,
      'aria-label': 'Save',
      onClick: () => {
        clicked = true;
      }
    }, 'Save');

    assert.strictEqual(button.tagName, 'BUTTON');
    assert.strictEqual(button.type, 'button');
    assert.strictEqual(button.disabled, true);
    assert.strictEqual(button.attributes.get('aria-label'), 'Save');
    assert.strictEqual(button.textContent, 'Save');
    button.dispatch('click');
    assert.strictEqual(clicked, true);
  });
});

test('Build 6 el appends nested elements and safe text without parsing markup', () => {
  withFakeDocument(() => {
    const nested = el('strong', {}, '<img src=x onerror=alert(1)>');
    const element = el('div', { class: 'message' }, [
      'Text ',
      [nested, null, undefined, false],
      42
    ]);

    assert.strictEqual(element.className, 'message');
    assert.strictEqual(element.children.length, 3);
    assert.strictEqual(element.textContent, 'Text <img src=x onerror=alert(1)>42');
    assert.strictEqual(nested.children.length, 1);
    assert.strictEqual(nested.children[0].nodeType, 3);
    assert.strictEqual(Object.hasOwn(element, 'innerHTML'), false);
  });
});

test('Build 6 formatPrice formats whole kobo without changing stored integers', () => {
  assert.strictEqual(formatPrice(250000), '₦2,500');
  assert.strictEqual(formatPrice(125050), '₦1,250.50');
  assert.strictEqual(formatPrice(0), '₦0');
  assert.throws(() => formatPrice(1.5), RangeError);
  assert.throws(() => formatPrice(-1), RangeError);
});

test('Build 6 countdown is calculated from expiry and clamps at zero', () => {
  const now = Date.parse('2026-12-01T00:00:00.000Z');
  const expiry = new Date(now + 61_000).toISOString();

  assert.strictEqual(remainingSeconds(expiry, now), 61);
  assert.strictEqual(formatCountdown(expiry, now), '01:01');
  assert.strictEqual(remainingSeconds(expiry, now + 61_000), 0);
  assert.strictEqual(formatCountdown(expiry, now + 61_000), '00:00');
  assert.strictEqual(remainingSeconds('invalid', now), 0);
});

test('Build 6 home page inserts event cards as elements', async () => {
  await withFakeDocumentAsync(async () => {
    const form = new FakeElement('form');
    const list = new FakeElement('div');
    const status = new FakeElement('p');
    const count = new FakeElement('p');
    const root = fakeRoot(new Map([
      ['#event-filters', form],
      ['#event-list', list],
      ['#event-status', status],
      ['#result-count', count]
    ]));

    const mockApi = createMockApi();
    await initializeHome(root, { listEvents: mockApi.listEvents });

    assert.strictEqual(list.children.length, 4);
    assert.ok(list.children.every((child) =>
      child instanceof FakeElement && child.tagName === 'ARTICLE'
    ));
    assert.strictEqual(count.textContent, '4 events to explore');
  });
});

test('Build 6 event page inserts ticket tiers as elements', async () => {
  await withFakeDocumentAsync(async () => {
    const pageStatus = new FakeElement('p');
    const content = new FakeElement('div');
    const detail = new FakeElement('div');
    const tierList = new FakeElement('div');
    const checkout = new FakeElement('section');
    const root = fakeRoot(new Map([
      ['#page-status', pageStatus],
      ['#event-content', content],
      ['#event-detail', detail],
      ['#tier-list', tierList],
      ['#checkout', checkout]
    ]));

    const mockApi = createMockApi();
    await initializeEventPage(
      root,
      { search: '?id=event-lagos-tech' },
      mockApi
    );

    assert.strictEqual(tierList.children.length, 2);
    assert.ok(tierList.children.every((child) =>
      child instanceof FakeElement && child.tagName === 'ARTICLE'
    ));
    assert.strictEqual(detail.children[0].tagName, 'SECTION');
  });
});
