import { validationError } from './errors.js';

const ISO_DATE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?)?$/;

export function parseIsoDate(value, label = 'Date', includeDateEnd = false) {
  if (typeof value !== 'string') {
    throw validationError(`${label} must be an ISO date string.`);
  }

  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) {
    throw validationError(`${label} must be an ISO date string.`);
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , zone] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = hourText === undefined ? 0 : Number(hourText);
  const minute = minuteText === undefined ? 0 : Number(minuteText);
  const second = secondText === undefined ? 0 : Number(secondText);
  const daysInMonth = [
    31,
    year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28,
    31, 30, 31, 30, 31, 31, 30, 31, 30, 31
  ][month - 1];

  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > (daysInMonth || 0) ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    (zone && zone !== 'Z' &&
      (Number(zone.slice(1, 3)) > 14 ||
        Number(zone.slice(4, 6)) > 59 ||
        (Number(zone.slice(1, 3)) === 14 && Number(zone.slice(4, 6)) !== 0)))
  ) {
    throw validationError(`${label} is not a real date.`);
  }

  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw validationError(`${label} is not a real date.`);
  }

  return includeDateEnd && hourText === undefined
    ? timestamp + 86_399_999
    : timestamp;
}
