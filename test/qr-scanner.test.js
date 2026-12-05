import test from 'node:test';
import assert from 'node:assert/strict';
import { NativeQrScanner } from '../public/js/pages/checkin.js';

const environment = {
  isSecureContext: true,
  requestAnimationFrame: () => 1
};

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function scannerOptions(overrides = {}) {
  return {
    video: { srcObject: null },
    mediaDevices: { getUserMedia: async () => ({}) },
    environment,
    onDecode: () => {},
    onError: () => {},
    ...overrides
  };
}

test('camera scanner reports a missing camera and keeps manual entry available', async () => {
  const errors = [];
  class MissingCameraScanner {
    async start() {
      const error = new Error('No camera available');
      error.name = 'NotFoundError';
      throw error;
    }
    stop() {}
    destroy() {}
  }

  const scanner = new NativeQrScanner(scannerOptions({
    scannerLoader: async () => ({ default: MissingCameraScanner }),
    onError: (message) => errors.push(message)
  }));

  assert.equal(await scanner.start(), false);
  assert.match(errors[0], /no camera was found/i);
  assert.equal(scanner.isRunning, false);
});

test('camera scanner rejects an invalid QR payload without decoding it', async () => {
  const errors = [];
  const decoded = [];
  let fakeScanner;

  class FakeQrScanner {
    constructor(video, onDecode) {
      this.onDecode = onDecode;
      fakeScanner = this;
    }
    async start() {}
    stop() {}
    destroy() {}
  }

  const scanner = new NativeQrScanner(scannerOptions({
    scannerLoader: async () => ({ default: FakeQrScanner }),
    onDecode: (token) => decoded.push(token),
    onError: (message) => errors.push(message)
  }));

  assert.equal(await scanner.start(), true);
  fakeScanner.onDecode({ data: 'not-a-valid-gather-ticket' });
  assert.deepEqual(decoded, []);
  assert.match(errors[0], /not a valid gather signed admission ticket/i);
  scanner.destroy();
});

test('stopping while the QR decoder module is loading prevents camera startup', async () => {
  const moduleLoad = deferred();
  let constructed = 0;

  class FakeQrScanner {
    constructor() { constructed += 1; }
    async start() {}
    stop() {}
    destroy() {}
  }

  const scanner = new NativeQrScanner(scannerOptions({
    scannerLoader: () => moduleLoad.promise
  }));
  const starting = scanner.start();
  scanner.stop();
  moduleLoad.resolve({ default: FakeQrScanner });

  assert.equal(await starting, false);
  assert.equal(constructed, 0);
  assert.equal(scanner.isRunning, false);
});

test('stopping while camera startup is pending stops the stale scanner instance', async () => {
  const cameraStart = deferred();
  let fakeScanner;

  class PendingStartScanner {
    constructor() {
      this.stopped = false;
      fakeScanner = this;
    }
    start() { return cameraStart.promise; }
    stop() { this.stopped = true; }
    destroy() { this.stopped = true; }
  }

  const scanner = new NativeQrScanner(scannerOptions({
    scannerLoader: async () => ({ default: PendingStartScanner })
  }));
  const starting = scanner.start();

  // Allow the resolved module and constructor to run before cancelling startup.
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(fakeScanner);

  scanner.stop();
  cameraStart.resolve();

  assert.equal(await starting, false);
  assert.equal(fakeScanner.stopped, true);
  assert.equal(scanner.isRunning, false);
});

test('destroying while camera startup is pending prevents a stale scanner from running', async () => {
  const cameraStart = deferred();
  let fakeScanner;

  class PendingStartScanner {
    constructor() {
      this.stopped = false;
      fakeScanner = this;
    }
    start() { return cameraStart.promise; }
    stop() { this.stopped = true; }
    destroy() { this.stopped = true; }
  }

  const scanner = new NativeQrScanner(scannerOptions({
    scannerLoader: async () => ({ default: PendingStartScanner })
  }));
  const starting = scanner.start();

  await Promise.resolve();
  await Promise.resolve();
  assert.ok(fakeScanner);

  scanner.destroy();
  cameraStart.resolve();

  assert.equal(await starting, false);
  assert.equal(fakeScanner.stopped, true);
  assert.equal(scanner.isRunning, false);
});
