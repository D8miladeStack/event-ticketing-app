import { isIP } from 'node:net';
import { createHttpServer } from './http/app.js';
import { config } from './config.js';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { MemoryRepository } from './repositories/memory.js';
import { EventService } from './services/eventService.js';
import { BookingService } from './services/bookingService.js';
import { createMockPaymentGateway } from './lib/mockPaymentGateway.js';
import { TokenService } from './lib/token.js';
import { AuthService } from './services/authService.js';

export function createApplicationOptions({
  jwtSecret = config.jwtSecret,
  organizerInviteCode = config.organizerInviteCode,
  staffInviteCode = config.staffInviteCode,
  secureCookies = config.secureCookies,
  authDatabasePath = config.authDatabasePath
} = {}) {
  const repository = new MemoryRepository({ authDatabasePath });
  const paymentGateway = createMockPaymentGateway();
  const tokenService = new TokenService({
    secret: jwtSecret,
    revocationStore: repository
  });
  const authService = new AuthService({
    repository,
    tokenService,
    organizerInviteCode,
    staffInviteCode
  });
  return {
    repository,
    tokenService,
    authService,
    eventService: new EventService({ repository }),
    bookingService: new BookingService({ repository, paymentGateway }),
    secureCookies
  };
}

export function startServer({
  port = config.port,
  host = config.host,
  logger = console.log,
  appOptions,
  jwtSecret = config.jwtSecret,
  organizerInviteCode = config.organizerInviteCode,
  staffInviteCode = config.staffInviteCode,
  secureCookies = config.secureCookies,
  authDatabasePath = config.authDatabasePath
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    return Promise.reject(new RangeError('Server port must be an integer from 0 to 65535.'));
  }
  if (!isLoopbackHost(host)) {
    return Promise.reject(new Error(
      'The in-memory Build 7 server must bind to localhost. Use an HTTPS reverse proxy for remote access.'
    ));
  }

  let resolvedAppOptions;
  try {
    const resolvedSecureCookies = appOptions && appOptions.secureCookies !== undefined
      ? appOptions.secureCookies
      : secureCookies;
    resolvedAppOptions = appOptions ?? createApplicationOptions({
      jwtSecret,
      organizerInviteCode,
      staffInviteCode,
      secureCookies: resolvedSecureCookies,
      authDatabasePath
    });
    resolvedAppOptions = {
      ...resolvedAppOptions,
      secureCookies: resolvedSecureCookies
    };
  } catch (error) {
    return Promise.reject(error);
  }

  const server = createHttpServer(resolvedAppOptions);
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
      const displayHost = host;
      logger(`Build 4 HTTP server listening on http://${displayHost}:${address.port}`);
      resolveServer(server);
    });
    server.once('close', () => {
      resolvedAppOptions.repository?.close();
    });
  });
}

function isLoopbackHost(host) {
  if (typeof host !== 'string') {
    return false;
  }

  const normalizedHost = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (normalizedHost === 'localhost' || normalizedHost === '::1') {
    return true;
  }

  return isIP(normalizedHost) === 4 && normalizedHost.startsWith('127.');
}

const isDirectExecution = process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isDirectExecution) {
  startServer().catch((error) => {
    console.error(`Unable to start HTTP server: ${error.message}`);
    process.exitCode = 1;
  });
}
