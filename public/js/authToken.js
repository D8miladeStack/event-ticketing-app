
const TOKEN_KEY = 'gather_access_token';

export function getAccessToken() {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setAccessToken(token) {
  if (typeof token !== 'string' || token.trim() === '') {
    throw new TypeError('A valid access token is required.');
  }

  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearAccessToken() {
  sessionStorage.removeItem(TOKEN_KEY);
}
