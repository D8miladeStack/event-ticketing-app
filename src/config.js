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
  return {
    port: parsePort(environment.PORT)
  };
}

export const config = Object.freeze(getConfig());
