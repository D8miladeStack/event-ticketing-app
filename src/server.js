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
import { TicketTokenService } from './lib/ticketToken.js';
import { AuthService } from './services/authService.js';
import { CheckinService } from './services/checkinService.js';
import { createSystemClock } from './lib/clock.js';
import { WaitlistService } from './services/waitlistService.js';
import { SeatService } from './services/seatService.js';
import { MaintenanceJob } from './jobs/maintenance.js';
import { OperationLock } from './lib/operationLock.js';
import { seedDemoEvents as seedDemoEventCatalog } from './seed/demoEvents.js';

export function createApplicationOptions({
  jwtSecret = config.jwtSecret,
  organizerInviteCode = config.organizerInviteCode,
  staffInviteCode = config.staffInviteCode,
  ticketSigningSecret = config.ticketSigningSecret,
  secureCookies = config.secureCookies,
  authDatabasePath = config.authDatabasePath,
  bookingHoldMs = config.bookingHoldMs,
  waitlistOfferMs = config.waitlistOfferMs
} = {}) {
  const repository = new MemoryRepository({ authDatabasePath });
  const paymentGateway = createMockPaymentGateway();
  const clock = createSystemClock();
  const tokenService = new TokenService({
    secret: jwtSecret,
    revocationStore: repository
  });
  const ticketTokenService = new TicketTokenService({
    secret: ticketSigningSecret,
    loginSecret: jwtSecret,
    clock: () => clock.now()
  });
  const authService = new AuthService({
    repository,
    tokenService,
    organizerInviteCode,
    staffInviteCode
  });
  const operationLock = new OperationLock();
  const waitlistService = new WaitlistService({ repository, clock });
  const seatService = new SeatService({
    repository,
    clock,
    bookingHoldMs,
    offerDurationMs: waitlistOfferMs
  });
  const maintenance = new MaintenanceJob({
    repository,
    seatService,
    clock,
    holdMs: bookingHoldMs,
    operationLock
  });
  return {
    repository,
    tokenService,
    authService,
    eventService: new EventService({
      repository,
      clock,
      holdMs: bookingHoldMs
    }),
    bookingService: new BookingService({
      repository,
      paymentGateway,
      clock,
      seatService,
      holdMs: bookingHoldMs,
      operationLock,
      ticketTokenService
    }),
    ticketTokenService,
    checkinService: new CheckinService({
      repository,
      ticketTokenService,
      clock,
      operationLock
    }),
    waitlistService,
    seatService,
    maintenance,
    clock,
    secureCookies
  };
}

export async function startServer({
  port = config.port,
  host = config.host,
  logger = console.log,
  appOptions,
  jwtSecret = config.jwtSecret,
  organizerInviteCode = config.organizerInviteCode,
  staffInviteCode = config.staffInviteCode,
  ticketSigningSecret = config.ticketSigningSecret,
  secureCookies = config.secureCookies,
  authDatabasePath = config.authDatabasePath,
  bookingHoldMs = config.bookingHoldMs,
  waitlistOfferMs = config.waitlistOfferMs,
  seedDemoEvents = false
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError('Server port must be an integer from 0 to 65535.');
  }
  if (!isLoopbackHost(host)) {
    throw new Error(
      'The in-memory Build 7 server must bind to localhost. Use an HTTPS reverse proxy for remote access.'
    );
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
      ticketSigningSecret,
      secureCookies: resolvedSecureCookies,
      authDatabasePath,
      bookingHoldMs,
      waitlistOfferMs
    });
    resolvedAppOptions = {
      ...resolvedAppOptions,
      secureCookies: resolvedSecureCookies
    };
  } catch (error) {
    throw error;
  }

  if (seedDemoEvents) {
    try {
      const result = await seedDemoEventCatalog(
        resolvedAppOptions.eventService,
        resolvedAppOptions.repository
      );
      if (result.seeded) {
        logger(`Seeded ${result.count} published demo events.`);
      }
    } catch (error) {
      resolvedAppOptions.repository?.close();
      throw error;
    }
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
      const maintenance = resolvedAppOptions.maintenance;
      if (maintenance) {
        let maintenanceTimer;
        let closing = false;
        maintenanceTimer = setInterval(() => {
          if (closing) return;
          Promise.resolve(maintenance.run()).catch((error) => {
            logger(`Maintenance job failed: ${error.message}`);
          });
        }, 60 * 1000);
        maintenanceTimer.unref?.();
        server.once('close', () => {
          closing = true;
          clearInterval(maintenanceTimer);
        });
      }
     logger(`Gather server listening on http://${displayHost}:${address.port}`);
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
  startServer({ seedDemoEvents: true }).catch((error) => {
    console.error(`Unable to start HTTP server: ${error.message}`);
    process.exitCode = 1;
  });
}
