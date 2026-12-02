function normalizePath(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/')) {
    throw new TypeError('Route paths must be absolute URL paths.');
  }

  return pathname.split('/').filter(Boolean);
}

function decodePathname(pathname) {
  try {
    return normalizePath(pathname).map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }
}

function compileRoute(pathname) {
  const segments = normalizePath(pathname);
  const parameterNames = [];

  for (const segment of segments) {
    if (segment.startsWith(':')) {
      const name = segment.slice(1);
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name) || parameterNames.includes(name)) {
        throw new TypeError(`Invalid route parameter in "${pathname}".`);
      }
      parameterNames.push(name);
    }
  }

  return { segments, parameterNames };
}

export class Router {
  constructor() {
    this.routes = [];
  }

  register(method, pathname, handler) {
    if (typeof method !== 'string' || method.trim() === '') {
      throw new TypeError('A route method is required.');
    }
    if (typeof handler !== 'function') {
      throw new TypeError('A route handler must be a function.');
    }

    const route = compileRoute(pathname);
    this.routes.push({
      method: method.toUpperCase(),
      pathname,
      handler,
      ...route
    });
    return this;
  }

  match(method, pathname) {
    if (typeof method !== 'string') {
      return null;
    }
    const requestSegments = decodePathname(pathname);
    if (requestSegments === null) {
      return null;
    }

    for (const route of this.routes) {
      if (
        route.method !== method.toUpperCase() ||
        route.segments.length !== requestSegments.length
      ) {
        continue;
      }

      const params = {};
      let matches = true;
      let parameterIndex = 0;

      for (let index = 0; index < route.segments.length; index++) {
        const routeSegment = route.segments[index];
        const requestSegment = requestSegments[index];
        if (routeSegment.startsWith(':')) {
          params[route.parameterNames[parameterIndex++]] = requestSegment;
        } else if (routeSegment !== requestSegment) {
          matches = false;
          break;
        }
      }

      if (matches) {
        return { handler: route.handler, params };
      }
    }

    return null;
  }

  hasPath(pathname) {
    const requestSegments = decodePathname(pathname);
    if (requestSegments === null) {
      return false;
    }
    return this.routes.some((route) =>
      route.segments.length === requestSegments.length &&
      route.segments.every((segment, index) =>
        segment.startsWith(':') || segment === requestSegments[index]
      )
    );
  }
}
