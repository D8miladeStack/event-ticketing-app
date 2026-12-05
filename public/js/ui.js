
function setElementProperty(element, key, value) {
  if (value === null || value === undefined) {
    return;
  }

  if (key === 'on' && typeof value === 'object') {
    for (const [eventName, handler] of Object.entries(value)) {
      if (typeof handler === 'function') {
        element.addEventListener(eventName, handler);
      }
    }

    return;
  }

  if (key.startsWith('on') && typeof value === 'function') {
    element.addEventListener(
      key.slice(2).toLowerCase(),
      value
    );

    return;
  }

  if (key === 'dataset' && typeof value === 'object') {
    for (const [dataKey, dataValue] of Object.entries(value)) {
      if (dataValue !== null && dataValue !== undefined) {
        element.dataset[dataKey] = String(dataValue);
      }
    }

    return;
  }

  if (key === 'style' && typeof value === 'object') {
    Object.assign(element.style, value);
    return;
  }

  if (key === 'class') {
    element.className = String(value);
    return;
  }

  if (key.startsWith('aria-') || key.startsWith('data-')) {
    element.setAttribute(key, String(value));
    return;
  }

  if (key in element) {
    element[key] = value;
  } else if (value === true) {
    element.setAttribute(key, '');
  } else if (value !== false) {
    element.setAttribute(key, String(value));
  }
}

function appendChild(element, child) {
  if (
    child === null ||
    child === undefined ||
    child === false ||
    child === true
  ) {
    return;
  }

  if (Array.isArray(child)) {
    for (const item of child) {
      appendChild(element, item);
    }

    return;
  }

  if (
    typeof child === 'object' &&
    typeof child.nodeType === 'number'
  ) {
    element.append(child);
    return;
  }

  element.append(document.createTextNode(String(child)));
}

export function el(tag, props = {}, children = []) {
  const element = document.createElement(tag);

  if (props !== null && typeof props === 'object') {
    for (const [key, value] of Object.entries(props)) {
      setElementProperty(element, key, value);
    }
  }

  appendChild(element, children);

  return element;
}

export function formatPrice(priceCents) {
  if (
    !Number.isSafeInteger(priceCents) ||
    priceCents < 0
  ) {
    throw new RangeError(
      'Price must be a non-negative whole number of cents.'
    );
  }

  const naira = Math.floor(priceCents / 100);
  const kobo = priceCents % 100;

  const formattedNaira = new Intl.NumberFormat('en-NG', {
    maximumFractionDigits: 0
  }).format(naira);

  return `₦${formattedNaira}${
    kobo === 0
      ? ''
      : `.${String(kobo).padStart(2, '0')}`
  }`;
}
