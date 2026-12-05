import { checkInTicket, listStaffEvents } from '../api.js';
import { initializeSession } from '../session.js';
import { validateTicketQrToken } from '../qr.js';
import { el } from '../ui.js';

const dateFormatter = new Intl.DateTimeFormat('en-NG', {
  dateStyle: 'medium',
  timeStyle: 'short'
});

const CAMERA_ERROR_MESSAGES = Object.freeze({
  NotAllowedError: 'Camera permission was denied. Allow camera access in your browser settings, then try again.',
  PermissionDeniedError: 'Camera permission was denied. Allow camera access in your browser settings, then try again.',
  NotFoundError: 'No camera was found on this device. You can use manual entry.',
  NotReadableError: 'The camera is already in use or could not be opened. Close other camera apps and try again.',
  OverconstrainedError: 'The requested camera is unavailable. Try another camera or use manual entry.'
});

/**
 * Browser-compatible camera scanner. qr-scanner uses BarcodeDetector where
 * available and its bundled worker decoder where it is not. The decoder is
 * loaded only after staff chooses Start Camera Scanner, so manual check-in
 * remains available even if the optional scanner assets have not been set up.
 */
export class NativeQrScanner {
  #scanner = null;
  #running = false;
  #generation = 0;

  constructor({
    video,
    mediaDevices = globalThis.navigator?.mediaDevices,
    environment = globalThis,
    scannerLoader = () => import('../vendor/qr-scanner.min.js'),
    onDecode,
    onError = () => {}
  }) {
    if (!video) throw new TypeError('A scanner video element is required.');
    if (typeof onDecode !== 'function') throw new TypeError('A decode callback is required.');
    if (typeof scannerLoader !== 'function') throw new TypeError('A QR scanner loader is required.');
    this.video = video;
    this.mediaDevices = mediaDevices;
    this.environment = environment;
    this.scannerLoader = scannerLoader;
    this.onDecode = onDecode;
    this.onError = onError;
  }

  get isRunning() {
    return this.#running;
  }

  get isSupported() {
    return Boolean(
      this.mediaDevices?.getUserMedia &&
      typeof this.environment.requestAnimationFrame === 'function' &&
      this.environment.isSecureContext !== false
    );
  }

  async start() {
    if (this.#running) return true;
    if (!this.isSupported) {
      this.onError(
        'Camera access is unavailable. Open Gather on localhost or HTTPS, allow camera permission, or use manual ticket-code entry.'
      );
      return false;
    }

    const generation = ++this.#generation;
    try {
      const scannerModule = await this.scannerLoader();
      // Stop/destroy may be called while the optional decoder module is loading.
      // Do not create a camera scanner after that request has been cancelled.
      if (generation !== this.#generation) return false;

      const QrScanner = scannerModule?.default ?? scannerModule?.QrScanner;
      if (typeof QrScanner !== 'function') {
        throw new Error('The QR scanner module did not load correctly.');
      }

      this.#scanner = new QrScanner(
        this.video,
        (result) => {
          if (generation !== this.#generation) return;
          const rawValue = typeof result === 'string'
            ? result
            : typeof result?.data === 'string'
              ? result.data
              : '';
          try {
            const token = validateTicketQrToken(rawValue.trim());
            this.stop();
            this.onDecode(token);
          } catch {
            this.onError('QR code detected, but it is not a valid Gather signed admission ticket. Keep the camera pointed at a valid ticket QR code.');
          }
        },
        {
          preferredCamera: 'environment',
          maxScansPerSecond: 12,
          returnDetailedScanResult: true,
          onDecodeError: () => {}
        }
      );

      const activeScanner = this.#scanner;
      await activeScanner.start();
      if (generation !== this.#generation || activeScanner !== this.#scanner) {
        // A stop/destroy can happen while the scanner's camera startup is pending.
        // Explicitly stop the stale instance before allowing this start to finish.
        activeScanner.stop();
        if (this.#scanner === activeScanner) this.#scanner = null;
        return false;
      }
      this.#running = true;
      return true;
    } catch (error) {
      // A rejected startup after cancellation belongs to the cancelled request;
      // it must not stop a newer scanner or surface a stale camera error.
      if (generation !== this.#generation) return false;
      this.stop();
      const message = CAMERA_ERROR_MESSAGES[error?.name] ||
        (typeof error === 'string' ? error : error?.message) ||
        'Camera initialization failed. Check browser camera permission or use manual ticket-code entry.';
      const actionableMessage = /qr-scanner\.min\.js|failed to fetch dynamically imported module|cannot find module/i.test(String(error?.message || error))
        ? 'The QR scanner files are not installed yet. Run .\\scripts\\install-qr-scanner.ps1 from the Gather project folder, then reload this page.'
        : message;
      this.onError(actionableMessage);
      return false;
    }
  }

  stop() {
    this.#generation += 1;
    this.#running = false;
    this.#scanner?.stop();
  }

  destroy() {
    this.#generation += 1;
    this.#running = false;
    this.#scanner?.destroy();
    this.#scanner = null;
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
  let scannerStartGeneration = 0;

  function hideCameraControls(message) {
    // Invalidates any start handler still waiting for decoder/camera startup.
    scannerStartGeneration += 1;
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
    const startGeneration = ++scannerStartGeneration;
    // Reveal the preview before requesting permission so the video is not
    // initialized inside a hidden container (notably important on Safari).
    scannerPreview.hidden = false;
    startScanner.hidden = true;
    stopScanner.hidden = false;
    scannerStatus.textContent = 'Requesting camera access…';
    try {
      const started = await scanner.start();
      if (destroyed || startGeneration !== scannerStartGeneration) return;
      if (started) {
        scannerStatus.textContent = 'Camera active. Point it at the attendee ticket QR code.';
      } else {
        scannerPreview.hidden = true;
        startScanner.hidden = false;
        stopScanner.hidden = true;
      }
    } finally {
      if (!destroyed && startGeneration === scannerStartGeneration) {
        startScanner.disabled = false;
      }
    }
  });

  stopScanner.addEventListener('click', () => {
    hideCameraControls('Camera stopped. Manual entry is available.');
  });

  const cleanup = () => {
    destroyed = true;
    scannerStartGeneration += 1;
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
