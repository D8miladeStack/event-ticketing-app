import { DomainError } from '../domain/errors.js';
import { getSessionCookie } from './sessionCookie.js';

function unauthenticated() {
  return new DomainError('UNAUTHENTICATED', 'A valid authentication session is required.');
}

function requireSameOrigin(request, secureCookies) {
  const origin = request.headers.origin;
  const host = request.headers.host;
  const secure = Boolean(secureCookies || request.socket?.encrypted);
  if (
    typeof origin !== 'string' ||
    typeof host !== 'string' ||
    origin !== `${secure ? 'https' : 'http'}://${host}`
  ) {
    throw new DomainError('FORBIDDEN', 'Cross-origin requests are not allowed.');
  }
}

export function createGuards({ repository, tokenService, secureCookies = false } = {}) {
  if (!repository || !tokenService) {
    throw new TypeError('Authentication guards require a repository and token service.');
  }

  async function requireUser({ request }) {
    const authorization = request.headers.authorization;
    let token;
    let cookieAuthenticated = false;
    if (authorization !== undefined) {
      if (typeof authorization !== 'string') {
        throw unauthenticated();
      }
      const match = /^Bearer[ \t]+([^\s]+)$/i.exec(authorization);
      if (!match) {
        throw unauthenticated();
      }
      token = match[1];
    } else {
      token = getSessionCookie(request);
      cookieAuthenticated = token !== null;
      if (!token) {
        throw unauthenticated();
      }
    }

    if (
      cookieAuthenticated &&
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())
    ) {
      requireSameOrigin(request, secureCookies);
    }

    const claims = tokenService.verify(token);
    const user = await repository.getUserById(claims.userId);
    if (!user || user.role !== claims.role) {
      throw unauthenticated();
    }

    request.authenticatedUser = user;
    request.authenticatedToken = token;
    return user;
  }

  async function optionalUser(context) {
    const authorization = context.request.headers.authorization;
    if (
      authorization === undefined &&
      getSessionCookie(context.request) === null
    ) {
      return null;
    }
    return requireUser(context);
  }

  function requireRole(user, ...roles) {
    if (!user) {
      throw unauthenticated();
    }
    if (!roles.includes(user.role)) {
      throw new DomainError('FORBIDDEN', 'You are not allowed to perform this operation.');
    }
    return user;
  }

  return { requireUser, optionalUser, requireRole };
}
