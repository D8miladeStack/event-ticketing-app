import { validationError } from './errors.js';

export function mergeSort(items, compare) {
  if (!Array.isArray(items)) {
    throw validationError('Items must be an array.');
  }
  if (typeof compare !== 'function') {
    throw validationError('A comparison function is required.');
  }
  if (items.length < 2) {
    return items.slice();
  }

  let source = items.slice();
  let target = new Array(source.length);

  for (let width = 1; width < source.length; width *= 2) {
    for (let start = 0; start < source.length; start += width * 2) {
      const middle = Math.min(start + width, source.length);
      const end = Math.min(start + width * 2, source.length);
      let left = start;
      let right = middle;
      let output = start;

      while (left < middle && right < end) {
        if (compare(source[left], source[right]) <= 0) {
          target[output++] = source[left++];
        } else {
          target[output++] = source[right++];
        }
      }
      while (left < middle) {
        target[output++] = source[left++];
      }
      while (right < end) {
        target[output++] = source[right++];
      }
    }

    [source, target] = [target, source];
  }

  return source;
}
