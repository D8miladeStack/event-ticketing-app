import { resolve } from 'node:path';

export function parsePort(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) {
    return 3000;
  }

  const port = Number(value.trim());
  return Number.isInteger(port) && port >= 1 && port <= 65535
    ? port
    : 3000;
}

export function getConfig(environment = process.env) {
  const host = typeof environment.HOST === 'string' && environment.HOST.trim() !== ''
    ? environment.HOST.trim()
    : 'localhost';
  const authDatabasePath =
    typeof environment.AUTH_DATABASE_PATH === 'string' &&
    environment.AUTH_DATABASE_PATH.trim() !== ''
      ? environment.AUTH_DATABASE_PATH.trim()
      : resolve(process.cwd(), 'data', 'build7-auth.sqlite');
  return {
    port: parsePort(environment.PORT),
    host,
    secureCookies: environment.SECURE_COOKIES === 'true',
    jwtSecret: environment.JWT_SECRET,
    organizerInviteCode: environment.ORGANIZER_INVITE_CODE,
    staffInviteCode: environment.STAFF_INVITE_CODE,
    authDatabasePath
  };
}

export const config = Object.freeze(getConfig());
