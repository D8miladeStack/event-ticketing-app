import { createHttpServer } from './http/app.js';
import { config } from './config.js';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export function startServer({
  port = config.port,
  host,
  logger = console.log,
  appOptions
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    return Promise.reject(new RangeError('Server port must be an integer from 0 to 65535.'));
  }

  const server = createHttpServer(appOptions);
  return new Promise((resolveServer, rejectServer) => {
    let started = false;

    server.on('error', (error) => {
      if (!started) {
        rejectServer(error);
        return;
      }
      logger(`HTTP server error: ${error.message}`);
    });

    server.listen(port, host, () => {
      started = true;
      const address = server.address();
      const displayHost = host ?? 'localhost';
      logger(`Build 3 HTTP server listening on http://${displayHost}:${address.port}`);
      resolveServer(server);
    });
  });
}

const isDirectExecution = process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isDirectExecution) {
  startServer().catch((error) => {
    console.error(`Unable to start HTTP server: ${error.message}`);
    process.exitCode = 1;
  });
}
