import { performance } from 'node:perf_hooks';

const recordCount = 10_000;
const lookupCount = 1_000;
const entries = Array.from({ length: recordCount }, (_, index) => [
  `REF-${String(index).padStart(8, '0')}`,
  { index }
]);
const records = new Map(entries);
const lookupKeys = Array.from(
  { length: lookupCount },
  (_, index) => entries[(index * 97) % recordCount][0]
);

let checksum = 0;
const mapStart = performance.now();
for (const key of lookupKeys) {
  checksum += records.get(key).index;
}
const mapMilliseconds = performance.now() - mapStart;

const arrayStart = performance.now();
for (const key of lookupKeys) {
  checksum += entries.find(([reference]) => reference === key)[1].index;
}
const arrayMilliseconds = performance.now() - arrayStart;

console.log(`Records: ${recordCount}; lookups: ${lookupCount}`);
console.log(`Map lookup: ${mapMilliseconds.toFixed(2)} ms`);
console.log(`Array scan: ${arrayMilliseconds.toFixed(2)} ms`);
console.log(`Checksum: ${checksum}`);
