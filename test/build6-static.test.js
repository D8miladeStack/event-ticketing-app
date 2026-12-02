import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../src/server.js';

test('Build 6 serves the homepage at root and serves frontend modules and event page', async (t) => {
  const server = await startServer({
    port: 0,
    host: '127.0.0.1',
    logger: () => {},
    appOptions: {}
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const [rootResponse, indexResponse, eventResponse, moduleResponse, cssResponse] =
    await Promise.all([
      fetch(`${baseUrl}/`),
      fetch(`${baseUrl}/index.html`),
      fetch(`${baseUrl}/event.html`),
      fetch(`${baseUrl}/js/api.js`),
      fetch(`${baseUrl}/css/styles.css`)
    ]);

  assert.strictEqual(rootResponse.status, 200);
  assert.strictEqual(indexResponse.status, 200);
  assert.strictEqual(eventResponse.status, 200);
  assert.strictEqual(moduleResponse.status, 200);
  assert.strictEqual(cssResponse.status, 200);
  assert.match(rootResponse.headers.get('content-type'), /text\/html/);
  assert.match(moduleResponse.headers.get('content-type'), /javascript/);
  assert.match(cssResponse.headers.get('content-type'), /text\/css/);
  assert.strictEqual(await rootResponse.text(), await indexResponse.text());
  assert.match(await eventResponse.text(), /Event details \| Gather/);
});
