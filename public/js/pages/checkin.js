import { checkInTicket, listStaffEvents } from '../api.js';
import { initializeSession } from '../session.js';
import { validateTicketQrToken } from '../qr.js';
import { el } from '../ui.js';

const dateFormatter = new Intl.DateTimeFormat('en-NG', {
  dateStyle: 'medium',
  timeStyle: 'short'
});

const CAMERA_ERROR_MESSAGES = Object.freeze({
  NotAllowedError: 'Camera permission was denied. You can use manual entry.',
  PermissionDeniedError: 'Camera permission was denied. You can use manual entry.',
  NotFoundError: 'No camera was found. You can use manual entry.',
  NotReadableError: 'The camera is already in use or could not be opened. You can use manual entry.',
  OverconstrainedError: 'The requested camera is unavailable. You can use manual entry.'
});

export class NativeQrScanner {
  #stream = null;
  #frame = null;
  #running = false;
  #detector = null;
  #lastToken = '';
  #lastDecodedAt = 0;
  #lastError = '';
  #lastErrorAt = 0;
  #scanInProgress = false;
  #generation = 0;

  constructor({
    video,
    mediaDevices = globalThis.navigator?.mediaDevices,
    detectorFactory = globalThis.BarcodeDetector,
    environment = globalThis,
    onDecode,
    onError = () => {}
  }) {
    if (!video) throw new TypeError('A scanner video element is required.');
    if (typeof onDecode !== 'function') throw new TypeError('A decode callback is required.');
    this.video = video;
    this.mediaDevices = mediaDevices;
    this.detectorFactory = detectorFactory;
    this.environment = environment;
    this.onDecode = onDecode;
    this.onError = onError;
  }

  get isRunning() {
    return this.#running;
  }

  get isSupported() {
    return Boolean(
      this.mediaDevices?.getUserMedia &&
      typeof this.detectorFactory === 'function' &&
      typeof this.environment.requestAnimationFrame === 'function' &&
      (this.environment.isSecureContext !== false)
    );
  }

  async start() {
    if (this.#running) return true;
    if (!this.isSupported) {
      this.onError('Camera QR scanning is unavailable in this browser or page context. Use manual ticket-code entry.');
      return false;
    }

    try {
      if (typeof this.detectorFactory.getSupportedFormats === 'function') {
        const formats = await this.detectorFactory.getSupportedFormats();
        if (!formats.includes('qr_code')) {
          throw new Error('This browser cannot detect QR codes. Use manual ticket-code entry.');
        }
      }

      this.#detector = new this.detectorFactory({ formats: ['qr_code'] });
      this.#stream = await this.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
      });
      this.video.srcObject = this.#stream;
      await this.video.play?.();
      this.#running = true;
      this.#generation += 1;
      this.#scheduleFrame(this.#generation);
      return true;
    } catch (error) {
      this.stop();
      const message = CAMERA_ERROR_MESSAGES[error?.name] ||
        error?.message ||
        'Camera initialization failed. Use manual ticket-code entry.';
      this.onError(message);
      return false;
    }
  }

  stop() {
    this.#running = false;
    this.#generation += 1;
    this.#scanInProgress = false;
    if (this.#frame !== null) {
      this.environment.cancelAnimationFrame?.(this.#frame);
      this.#frame = null;
    }
    for (const track of this.#stream?.getTracks?.() ?? []) {
      track.stop();
    }
    this.#stream = null;
    this.#detector = null;
    if ('srcObject' in this.video) this.video.srcObject = null;
  }

  destroy() {
    this.stop();
  }

  #scheduleFrame(generation) {
    if (!this.#running || generation !== this.#generation || this.#frame !== null) return;
    this.#frame = this.environment.requestAnimationFrame(() => {
      this.#frame = null;
      void this.#scanFrame(generation);
    });
  }

  #reportError(message) {
    const now = Date.now();
    if (message === this.#lastError && now - this.#lastErrorAt < 2000) return;
    this.#lastError = message;
    this.#lastErrorAt = now;
    this.onError(message);
  }

  async #scanFrame(generation) {
    if (!this.#running || generation !== this.#generation || this.#scanInProgress) return;
    this.#scanInProgress = true;
    try {
      if (this.video.readyState >= 2 && this.#detector) {
        const detections = await this.#detector.detect(this.video);
        if (!this.#running || generation !== this.#generation) return;
        for (const detection of detections) {
          const rawValue = typeof detection?.rawValue === 'string'
            ? detection.rawValue.trim()
            : '';
          try {
            const token = validateTicketQrToken(rawValue);
            const now = Date.now();
            if (token === this.#lastToken && now - this.#lastDecodedAt < 1500) continue;
            this.#lastToken = token;
            this.#lastDecodedAt = now;
            this.stop();
            this.onDecode(token);
            return;
          } catch {
            this.#reportError('Invalid QR data. Expected a signed ticket code.');
          }
        }
      }
    } catch (error) {
      if (this.#running) {
        this.#reportError(error?.message || 'The QR code could not be read.');
      }
    } finally {
      if (generation === this.#generation) {
        this.#scanInProgress = false;
        if (this.#running) this.#scheduleFrame(generation);
      }
    }
  }
}

function showStatus(element, message, type = 'info') {
  element.hidden = !message;
  element.className = `feedback feedback-${type}`;
  element.textContent = message;
}

function displayTime(value) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? dateFormatter.format(timestamp)
    : 'an unknown time';
}

export async function initializeCheckinPage(root = document, dependencies = {}) {
  const {
    initializeSession: loadSession = initializeSession,
    listStaffEvents: fetchEvents = listStaffEvents,
    checkInTicket: sendCheckIn = checkInTicket,
    createQrScanner = (options) => new NativeQrScanner(options)
  } = dependencies;

  const status = root.querySelector('#page-status');
  const form = root.querySelector('#checkin-form');
  const eventSelect = root.querySelector('#event-id');
  const tokenInput = root.querySelector('#ticket-token');
  const accountId = root.querySelector('#staff-account-id');
  const startScanner = root.querySelector('#start-scanner');
  const stopScanner = root.querySelector('#stop-scanner');
  const scannerStatus = root.querySelector('#scanner-status');
  const scannerPreview = root.querySelector('#scanner-preview');
  const scannerVideo = root.querySelector('#scanner-video');
  const manualButton = root.querySelector('#manual-checkin');
  let scanner = null;
  let requestPending = false;
  let destroyed = false;

  function hideCameraControls(message) {
    scanner?.stop();
    scannerPreview.hidden = true;
    startScanner.hidden = false;
    stopScanner.hidden = true;
    if (message) scannerStatus.textContent = message;
  }

  async function submitTicket(rawToken, method) {
    if (requestPending) return;
    const eventId = eventSelect.value;
    if (!eventId) {
      showStatus(status, 'Choose an assigned event before checking in.', 'error');
      return;
    }

    let token;
    try {
      token = validateTicketQrToken(rawToken.trim());
    } catch {
      showStatus(status, 'Enter or scan a valid signed ticket code.', 'error');
      return;
    }

    requestPending = true;
    manualButton.disabled = true;
    if (method === 'camera') hideCameraControls('QR code detected. Camera stopped while the ticket is checked.');
    showStatus(status, method === 'camera'
      ? 'QR code detected. Checking ticket…'
      : 'Checking ticket…');

    try {
      const result = await sendCheckIn(token, eventId);
      showStatus(
        status,
        `Admission confirmed. Checked in at ${displayTime(result.checkedInAt)}.`,
        'success'
      );
    } catch (error) {
      const checkedInAt = error.body?.error?.checkedInAt;
      if (error.code === 'DUPLICATE' && checkedInAt) {
        showStatus(
          status,
          `Duplicate scan. This ticket was first used at ${displayTime(checkedInAt)}.`,
          'error'
        );
      } else {
        showStatus(status, error.message || 'Ticket could not be checked in.', 'error');
      }
    } finally {
      requestPending = false;
      manualButton.disabled = false;
    }
  }

  const session = await loadSession();
  if (destroyed) return;
  if (session.status === 'error') {
    showStatus(status, 'Your account could not be verified. Reload and try again.', 'error');
    return;
  }
  if (!session.user) {
    showStatus(status, 'Log in with an authorized staff account to check in tickets.');
    status.append(' ', el('a', { href: '/login.html?returnTo=%2Fcheckin.html' }, 'Log in'));
    return;
  }
  if (session.user.role !== 'staff') {
    showStatus(status, 'Staff authorization is required to check in tickets.', 'error');
    return;
  }

  accountId.textContent = `Staff account ID: ${session.user.id}`;
  accountId.hidden = false;
  showStatus(status, 'Loading your assigned events…');
  try {
    const { events } = await fetchEvents();
    if (destroyed) return;
    if (events.length === 0) {
      showStatus(status, 'You are not assigned to any published events yet.');
      return;
    }

    eventSelect.replaceChildren(
      el('option', { value: '' }, 'Choose an event'),
      ...events.map((event) => el('option', {
        value: event.id
      }, `${event.title} · ${event.city}`))
    );
    form.hidden = false;
    showStatus(status, '');
  } catch (error) {
    showStatus(status, error.message || 'Assigned events could not be loaded.', 'error');
    return;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    await submitTicket(tokenInput.value, 'manual');
  });

  startScanner.addEventListener('click', async () => {
    if (requestPending) return;
    if (!eventSelect.value) {
      showStatus(status, 'Choose an assigned event before starting the camera.', 'error');
      return;
    }

    if (!scanner) {
      scanner = createQrScanner({
        video: scannerVideo,
        onDecode: (token) => void submitTicket(token, 'camera'),
        onError: (message) => {
          scannerStatus.textContent = message;
          showStatus(status, message, 'error');
        }
      });
    }

    startScanner.disabled = true;
    scannerStatus.textContent = 'Requesting camera access…';
    try {
      const started = await scanner.start();
      if (started) {
        scannerPreview.hidden = false;
        startScanner.hidden = true;
        stopScanner.hidden = false;
        scannerStatus.textContent = 'Camera active. Point it at the ticket QR code.';
      }
    } finally {
      startScanner.disabled = false;
    }
  });

  stopScanner.addEventListener('click', () => {
    hideCameraControls('Camera stopped. Manual entry is available.');
  });

  const cleanup = () => {
    destroyed = true;
    scanner?.destroy();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', cleanup, { once: true });
  }
  if (typeof root.addEventListener === 'function') {
    root.addEventListener('unload', cleanup, { once: true });
  }
}

if (typeof document !== 'undefined') {
  const form = document.querySelector('#checkin-form');
  if (form) {
    void initializeCheckinPage();
  }
}
