export const SESSION_COOKIE_NAME = 'gather.session';

function isSecureRequest(request, secureCookies) {
  return Boolean(secureCookies || request.socket?.encrypted);
}

export function getSessionCookie(request) {
  const cookieHeader = request.headers.cookie;
  if (typeof cookieHeader !== 'string') {
    return null;
  }

  const matchingCookies = cookieHeader
    .split(';')
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie.startsWith(`${SESSION_COOKIE_NAME}=`));

  if (matchingCookies.length === 0) {
    return null;
  }
  if (matchingCookies.length !== 1) {
    return '';
  }

  return matchingCookies[0].slice(SESSION_COOKIE_NAME.length + 1);
}

export function setSessionCookie(response, request, token, secureCookies = false) {
  const attributes = [
    `${SESSION_COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict'
  ];
  if (isSecureRequest(request, secureCookies)) {
    attributes.push('Secure');
  }
  response.setHeader('Set-Cookie', attributes.join('; '));
}

export function clearSessionCookie(response, request, secureCookies = false) {
  const attributes = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT'
  ];
  if (isSecureRequest(request, secureCookies)) {
    attributes.push('Secure');
  }
  response.setHeader('Set-Cookie', attributes.join('; '));
}
