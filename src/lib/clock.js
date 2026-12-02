export function createSystemClock() {
  return Object.freeze({
    now() {
      return Date.now();
    },
    isoNow() {
      return new Date(this.now()).toISOString();
    }
  });
}

export function createFixedClock(initialTime = Date.now()) {
  let currentTime = toMilliseconds(initialTime);
  if (!Number.isFinite(currentTime)) {
    throw new TypeError('Fixed clock time must be a valid date.');
  }
  return {
    now() {
      return currentTime;
    },
    isoNow() {
      return new Date(currentTime).toISOString();
    },
    set(time) {
      currentTime = toMilliseconds(time);
      if (!Number.isFinite(currentTime)) {
        throw new TypeError('Fixed clock time must be a valid date.');
      }
    },
    advance(milliseconds) {
      if (!Number.isSafeInteger(milliseconds)) {
        throw new TypeError('Clock advance must be a whole number of milliseconds.');
      }
      currentTime += milliseconds;
    }
  };
}

function toMilliseconds(time) {
  if (typeof time === 'number') {
    return time;
  }
  if (typeof time === 'string' || time instanceof Date) {
    const milliseconds = time instanceof Date
      ? time.getTime()
      : Date.parse(time);
    return milliseconds;
  }
  return Number.NaN;
}
