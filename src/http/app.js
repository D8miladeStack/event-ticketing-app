import { readFile, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DomainError } from '../domain/errors.js';
import { Router } from './router.js';
import { registerApiRoutes } from './apiRoutes.js';
import { clearSessionCookie, getSessionCookie } from './sessionCookie.js';
import { applySecurityHeaders } from './securityHeaders.js';
import { RateLimiter } from '../lib/rateLimit.js';

const DEFAULT_PUBLIC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../public');
const MAX_JSON_BODY_BYTES = 1024 * 1024;
const CONTENT_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.txt', 'text/plain; charset=utf-8']
]);

function sendJson(response, statusCode, data) {
  const body = JSON.stringify(data);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  response.end(body);
}

function statusForError(error) {
  if (!(error instanceof DomainError)) {
    return 500;
  }

  switch (error.code) {
    case 'VALIDATION':
    case 'INVALID_JSON':
      return 400;
    case 'UNAUTHENTICATED':
    case 'INVALID_CREDENTIALS':
      return 401;
    case 'EMAIL_TAKEN':
      return 409;
    case 'PAYMENT_DECLINED':
      return 402;
    case 'FORBIDDEN':
      return 403;
    case 'INVALID':
      return 400;
    case 'NOT_FOUND':
      return 404;
    case 'INVALID_STATE':
    case 'INVALID_TRANSITION':
    case 'SOLD_OUT':
    case 'NOT_SOLD_OUT':
    case 'ALREADY_ON_WAITLIST':
    case 'OFFER_EXPIRED':
    case 'BOOKING_EXPIRED':
    case 'EVENT_STARTED':
    case 'DUPLICATE':
      return 409;
    case 'METHOD_NOT_ALLOWED':
      return 405;
    case 'PAYLOAD_TOO_LARGE':
      return 413;
    default:
      return 500;
  }
}

function errorResponse(error) {
  const statusCode = statusForError(error);
  const isKnownDomainError = statusCode !== 500;
  return {
    statusCode,
    body: {
      error: {
        code: isKnownDomainError ? error.code : 'INTERNAL_ERROR',
        message: isKnownDomainError ? error.message : 'Internal server error.'
      }
    }
  };
}

async function readJsonBody(request) {
  const contentType = request.headers['content-type'] ?? '';
  if (!/^application\/(?:[\w.-]+\+)?json(?:\s*;|$)/i.test(contentType)) {
    return undefined;
  }

  const chunks = [];
  let length = 0;
  let tooLarge = false;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_JSON_BODY_BYTES) {
      tooLarge = true;
      continue;
    }
    if (!tooLarge) {
      chunks.push(chunk);
    }
  }

  if (tooLarge) {
    throw new DomainError('PAYLOAD_TOO_LARGE', 'Request body is too large.');
  }

  if (length === 0) {
    return undefined;
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new DomainError('INVALID_JSON', 'Malformed JSON request body.');
  }
}

function isWithinDirectory(root, candidate) {
  const relativePath = relative(root, candidate);
  return relativePath === '' ||
    (relativePath !== '..' &&
      !relativePath.startsWith(`..${sep}`) &&
      !isAbsolute(relativePath));
}

async function serveStaticFile(request, response, pathname, publicDir) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return false;
  }

  const root = await realpath(publicDir).catch((error) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      return null;
    }
    throw error;
  });
  if (root === null) {
    return false;
  }

  const candidate = resolve(root, `.${decodedPath}`);
  if (!isWithinDirectory(root, candidate)) {
    return false;
  }

  const filePath = await realpath(candidate).catch((error) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'EACCES') {
      return null;
    }
    throw error;
  });
  if (filePath === null || !isWithinDirectory(root, filePath)) {
    return false;
  }

  const fileInfo = await stat(filePath);
  if (!fileInfo.isFile()) {
    return false;
  }

  const content = await readFile(filePath);
  response.writeHead(200, {
    'Content-Type': CONTENT_TYPES.get(extname(filePath).toLowerCase()) ?? 'application/octet-stream',
    'Content-Length': content.length
  });
  response.end(request.method === 'HEAD' ? undefined : content);
  return true;
}

export function createApp({
  router = new Router(),
  publicDir = DEFAULT_PUBLIC_DIR,
  eventService,
  bookingService,
  authService,
  repository,
  tokenService,
  ticketTokenService,
  checkinService,
  waitlistService,
  seatService,
  secureCookies = false,
  rateLimiter = new RateLimiter()
} = {}) {
  if (!(router instanceof Router)) {
    throw new TypeError('The HTTP application requires a Router instance.');
  }
  if ((eventService && !bookingService) || (!eventService && bookingService)) {
    throw new TypeError('The HTTP application requires both API services.');
  }
  if ((eventService || bookingService) && (!authService || !repository || !tokenService)) {
    throw new TypeError('The HTTP application requires authentication dependencies.');
  }

  router.register('GET', '/health', ({ response }) => {
    sendJson(response, 200, { status: 'ok' });
  });
  if (eventService && bookingService) {
    registerApiRoutes(router, {
      eventService,
      bookingService,
      authService,
      repository,
      tokenService,
      ticketTokenService,
      checkinService,
      waitlistService,
      seatService,
      secureCookies,
      rateLimiter
    });
  }

  return async function handleRequest(request, response) {
    applySecurityHeaders(response);
    try {
      const url = new URL(request.url, 'http://localhost');
      // Check-in is IP-throttled here. Login attempts are rate-limited after
      // parsing the body and only remain counted when credentials are wrong.
      const rateLimitScope = request.method === 'POST' && url.pathname === '/api/checkin'
        ? 'checkin'
        : null;
      if (rateLimitScope) {
        const result = rateLimiter.consume(
          rateLimitScope,
          request.socket?.remoteAddress
        );
        if (!result.allowed) {
          request.resume();
          response.setHeader('Retry-After', String(result.retryAfterSeconds));
          sendJson(response, 429, {
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many attempts. Please wait before trying again.'
            }
          });
          return;
        }
      }
      const body = await readJsonBody(request);
      const route = router.match(request.method, url.pathname);

      if (route) {
        await route.handler({
          request,
          response,
          params: route.params,
          body,
          url
        });
        return;
      }

      if (router.hasPath(url.pathname)) {
        sendJson(response, 405, {
          error: {
            code: 'METHOD_NOT_ALLOWED',
            message: 'Method not allowed.'
          }
        });
        return;
      }

      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        sendJson(response, 404, {
          error: {
            code: 'NOT_FOUND',
            message: 'API route not found.'
          }
        });
        return;
      }

      if (request.method === 'GET' || request.method === 'HEAD') {
        const staticPathname = url.pathname === '/' ? '/index.html' : url.pathname;
        if (await serveStaticFile(request, response, staticPathname, publicDir)) {
          return;
        }
      } else {
        sendJson(response, 405, {
          error: {
            code: 'METHOD_NOT_ALLOWED',
            message: 'Method not allowed.'
          }
        });
        return;
      }

      sendJson(response, 404, {
        error: {
          code: 'NOT_FOUND',
          message: 'Resource not found.'
        }
      });
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }

      const result = errorResponse(error);
      if (result.statusCode === 401 && getSessionCookie(request) !== null) {
        clearSessionCookie(response, request, secureCookies);
      }
      if (result.statusCode === 500) {
        console.error('Unhandled HTTP application error:', error);
      }
      sendJson(response, result.statusCode, result.body);
    }
  };
}

export function createHttpServer(options) {
  return createServer(createApp(options));
}
