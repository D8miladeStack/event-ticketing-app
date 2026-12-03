const MAX_QR_BYTES = 271;
const BYTE_MODE = 0x4;

// Each block entry is [data codewords, error-correction codewords].
// Version 10-L has two short blocks followed by two long blocks.
const BLOCKS_LOW = Object.freeze({
  1: [[19, 7]],
  2: [[34, 10]],
  3: [[55, 15]],
  4: [[80, 20]],
  5: [[108, 26]],
  6: [[68, 18], [68, 18]],
  7: [[78, 20], [78, 20]],
  8: [[97, 24], [97, 24]],
  9: [[116, 30], [116, 30]],
  10: [[68, 18], [68, 18], [69, 18], [69, 18]]
});

const ALIGNMENT = Object.freeze({
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
  6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42],
  9: [6, 26, 46], 10: [6, 28, 50]
});

const EXPONENT = new Uint8Array(512);
const LOGARITHM = new Uint8Array(256);
let gfValue = 1;
for (let i = 0; i < 255; i += 1) {
  EXPONENT[i] = gfValue;
  LOGARITHM[gfValue] = i;
  gfValue = (gfValue << 1) ^ (gfValue & 0x80 ? 0x11d : 0);
}
for (let i = 255; i < EXPONENT.length; i += 1) {
  EXPONENT[i] = EXPONENT[i - 255];
}

function gfMultiply(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXPONENT[LOGARITHM[a] + LOGARITHM[b]];
}

function reedSolomonGenerator(degree) {
  let polynomial = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(polynomial.length + 1);
    for (let j = 0; j < polynomial.length; j += 1) {
      next[j] ^= polynomial[j];
      next[j + 1] ^= gfMultiply(polynomial[j], EXPONENT[i]);
    }
    polynomial = Array.from(next);
  }
  return polynomial;
}

function reedSolomonEncode(data, degree) {
  const generator = reedSolomonGenerator(degree);
  const remainder = new Uint8Array(degree);
  for (const byte of data) {
    const factor = byte ^ remainder[0];
    remainder.copyWithin(0, 1);
    remainder[degree - 1] = 0;
    for (let i = 0; i < degree; i += 1) {
      remainder[i] ^= gfMultiply(generator[i + 1], factor);
    }
  }
  return Array.from(remainder);
}

function reedSolomonCheck(codewords, degree) {
  const generator = reedSolomonGenerator(degree);
  const remainder = new Uint8Array(degree);
  for (const byte of codewords) {
    const factor = byte ^ remainder[0];
    remainder.copyWithin(0, 1);
    remainder[degree - 1] = 0;
    for (let i = 0; i < degree; i += 1) {
      remainder[i] ^= gfMultiply(generator[i + 1], factor);
    }
  }
  return remainder.every((byte) => byte === 0);
}

function appendBits(bits, value, length) {
  for (let i = length - 1; i >= 0; i -= 1) {
    bits.push((value >>> i) & 1);
  }
}

function formatBits(mask) {
  const data = (1 << 3) | mask; // Error-correction level L.
  let remainder = data;
  for (let i = 0; i < 10; i += 1) {
    remainder <<= 1;
    if (remainder & 0x400) remainder ^= 0x537;
  }
  return ((data << 10) | remainder) ^ 0x5412;
}

function versionBits(version) {
  let remainder = version;
  for (let i = 0; i < 12; i += 1) {
    remainder <<= 1;
    if (remainder & 0x1000) remainder ^= 0x1f25;
  }
  return (version << 12) | remainder;
}

function maskBit(mask, row, column) {
  switch (mask) {
    case 0: return (row + column) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return column % 3 === 0;
    case 3: return (row + column) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(column / 3)) % 2 === 0;
    case 5: return ((row * column) % 2 + (row * column) % 3) === 0;
    case 6: return (((row * column) % 2 + (row * column) % 3) % 2) === 0;
    default: return (((row * column) % 3 + (row + column) % 2) % 2) === 0;
  }
}

export function validateQrText(text) {
  if (typeof text !== 'string') throw new TypeError('QR text must be a string.');
  if (text.length === 0) throw new RangeError('QR text must not be empty.');
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > MAX_QR_BYTES) {
    throw new RangeError(`QR text exceeds the supported ${MAX_QR_BYTES}-byte capacity.`);
  }
  return bytes;
}

export function validateTicketQrToken(token) {
  if (typeof token !== 'string') throw new TypeError('A signed ticket token is required.');
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
    throw new TypeError('A valid signed ticket token is required.');
  }
  validateQrText(token);
  return token;
}

function blockSpecifications(version) {
  const groups = BLOCKS_LOW[version];
  if (!groups) throw new RangeError('Unsupported QR version.');
  return groups.map(([dataLength, ecLength]) => ({ dataLength, ecLength }));
}

function chooseVersion(byteLength) {
  for (let version = 1; version <= 10; version += 1) {
    const dataCapacity = blockSpecifications(version)
      .reduce((total, block) => total + block.dataLength, 0);
    const countBits = version < 10 ? 8 : 16;
    const requiredBits = 4 + countBits + byteLength * 8;
    if (requiredBits <= dataCapacity * 8) return version;
  }
  throw new RangeError('Text is too large for the supported QR versions.');
}

function reserveFinder(matrix, reserved, centerRow, centerColumn) {
  for (let dy = -4; dy <= 4; dy += 1) {
    for (let dx = -4; dx <= 4; dx += 1) {
      const row = centerRow + dy;
      const column = centerColumn + dx;
      if (row < 0 || row >= matrix.length || column < 0 || column >= matrix.length) continue;
      reserved[row][column] = true;
      const distance = Math.max(Math.abs(dy), Math.abs(dx));
      matrix[row][column] = distance === 0 || distance === 1 || distance === 3;
    }
  }
}

function reserveAlignment(matrix, reserved, centerRow, centerColumn) {
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const row = centerRow + dy;
      const column = centerColumn + dx;
      const distance = Math.max(Math.abs(dy), Math.abs(dx));
      reserved[row][column] = true;
      matrix[row][column] = distance !== 1;
    }
  }
}

function buildFunctionMatrix(version) {
  const size = 17 + version * 4;
  const matrix = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array(size).fill(false));

  reserveFinder(matrix, reserved, 3, 3);
  reserveFinder(matrix, reserved, 3, size - 4);
  reserveFinder(matrix, reserved, size - 4, 3);

  for (let i = 0; i < size; i += 1) {
    if (!reserved[6][i]) {
      reserved[6][i] = true;
      matrix[6][i] = i % 2 === 0;
    }
    if (!reserved[i][6]) {
      reserved[i][6] = true;
      matrix[i][6] = i % 2 === 0;
    }
  }

  for (const row of ALIGNMENT[version]) {
    for (const column of ALIGNMENT[version]) {
      if (!reserved[row][column]) reserveAlignment(matrix, reserved, row, column);
    }
  }

  const darkModuleRow = size - 8;
  matrix[darkModuleRow][8] = true;
  reserved[darkModuleRow][8] = true;

  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const row = Math.floor(i / 3);
      const column = size - 11 + (i % 3);
      const bit = Boolean((bits >>> i) & 1);
      matrix[row][column] = bit;
      matrix[column][row] = bit;
      reserved[row][column] = true;
      reserved[column][row] = true;
    }
  }

  return { size, matrix, reserved };
}

function reserveFormat(state) {
  const { size, reserved } = state;
  for (let i = 0; i < 9; i += 1) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }
  for (let i = size - 8; i < size; i += 1) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }
  reserved[size - 8][8] = true;
}

function setFormatInfo(state, mask) {
  reserveFormat(state);
  const { size, matrix } = state;
  const bits = formatBits(mask);
  for (let i = 0; i <= 5; i += 1) matrix[8][i] = Boolean((bits >>> i) & 1);
  matrix[8][7] = Boolean((bits >>> 6) & 1);
  matrix[8][8] = Boolean((bits >>> 7) & 1);
  matrix[7][8] = Boolean((bits >>> 8) & 1);
  for (let i = 9; i < 15; i += 1) {
    matrix[14 - i][8] = Boolean((bits >>> i) & 1);
  }
  for (let i = 0; i < 8; i += 1) {
    matrix[8][size - 1 - i] = Boolean((bits >>> i) & 1);
  }
  for (let i = 8; i < 15; i += 1) {
    matrix[size - 15 + i][8] = Boolean((bits >>> i) & 1);
  }
  matrix[size - 8][8] = true;
}

function encodeData(bytes, version) {
  const dataCapacity = blockSpecifications(version)
    .reduce((total, block) => total + block.dataLength, 0);
  const bits = [];
  appendBits(bits, BYTE_MODE, 4);
  appendBits(bits, bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) appendBits(bits, byte, 8);

  const capacityBits = dataCapacity * 8;
  appendBits(bits, 0, Math.min(4, capacityBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j += 1) value = (value << 1) | bits[i + j];
    codewords.push(value);
  }

  const padBytes = [0xec, 0x11];
  let padIndex = 0;
  while (codewords.length < dataCapacity) {
    codewords.push(padBytes[padIndex++ & 1]);
  }
  return codewords;
}

function splitAndInterleave(data, version) {
  const specifications = blockSpecifications(version);
  const dataBlocks = [];
  const errorBlocks = [];
  let offset = 0;

  for (const specification of specifications) {
    const block = data.slice(offset, offset + specification.dataLength);
    offset += specification.dataLength;
    dataBlocks.push(block);
    errorBlocks.push(reedSolomonEncode(block, specification.ecLength));
  }

  const result = [];
  const longestDataBlock = Math.max(...specifications.map((block) => block.dataLength));
  for (let column = 0; column < longestDataBlock; column += 1) {
    for (let block = 0; block < dataBlocks.length; block += 1) {
      if (column < dataBlocks[block].length) result.push(dataBlocks[block][column]);
    }
  }

  const ecLength = specifications[0].ecLength;
  for (let column = 0; column < ecLength; column += 1) {
    for (const block of errorBlocks) result.push(block[column]);
  }
  return result;
}

function drawData(state, codewords, mask) {
  const { size, matrix, reserved } = state;
  const bits = [];
  for (const byte of codewords) appendBits(bits, byte, 8);

  let bitIndex = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < size; vertical += 1) {
      const row = upward ? size - 1 - vertical : vertical;
      for (let dx = 0; dx < 2; dx += 1) {
        const column = right - dx;
        if (reserved[row][column]) continue;
        let bit = bitIndex < bits.length ? bits[bitIndex] === 1 : false;
        if (maskBit(mask, row, column)) bit = !bit;
        matrix[row][column] = bit;
        bitIndex += 1;
      }
    }
    upward = !upward;
  }
}

function linePenalty(line) {
  let score = 0;
  let runLength = 1;
  for (let i = 1; i < line.length; i += 1) {
    if (line[i] === line[i - 1]) {
      runLength += 1;
      if (runLength === 5) score += 3;
      else if (runLength > 5) score += 1;
    } else {
      runLength = 1;
    }
  }

  const patterns = [
    [true, false, true, true, true, false, true, false, false, false, false],
    [false, false, false, false, true, false, true, true, true, false, true]
  ];
  for (let i = 0; i <= line.length - 11; i += 1) {
    for (const pattern of patterns) {
      if (pattern.every((value, offset) => line[i + offset] === value)) score += 40;
    }
  }
  return score;
}

function penaltyScore(matrix) {
  const size = matrix.length;
  let score = 0;

  for (let row = 0; row < size; row += 1) {
    score += linePenalty(matrix[row]);
  }
  for (let column = 0; column < size; column += 1) {
    score += linePenalty(matrix.map((row) => row[column]));
  }

  for (let row = 0; row < size - 1; row += 1) {
    for (let column = 0; column < size - 1; column += 1) {
      const value = matrix[row][column];
      if (
        value === matrix[row][column + 1] &&
        value === matrix[row + 1][column] &&
        value === matrix[row + 1][column + 1]
      ) score += 3;
    }
  }

  let dark = 0;
  for (const row of matrix) {
    for (const value of row) if (value) dark += 1;
  }
  score += Math.floor(Math.abs((dark * 100 / (size * size)) - 50) / 5) * 10;
  return score;
}

export function createQrMatrix(input, options = {}) {
  const text = options.ticketToken
    ? validateTicketQrToken(input)
    : (typeof input === 'string' ? input : null);
  if (text === null) throw new TypeError('QR input must be a string.');

  const bytes = validateQrText(text);
  const version = chooseVersion(bytes.length);
  const data = encodeData(bytes, version);
  const codewords = splitAndInterleave(data, version);

  let best = null;
  for (let mask = 0; mask < 8; mask += 1) {
    const state = buildFunctionMatrix(version);
    setFormatInfo(state, mask);
    drawData(state, codewords, mask);
    const score = penaltyScore(state.matrix);
    if (!best || score < best.score) {
      best = {
        matrix: state.matrix,
        version,
        mask,
        score,
        errorCorrection: 'L',
        dimensions: state.size
      };
    }
  }
  return best;
}

function readFormatMask(matrix) {
  const size = matrix.length;
  for (let mask = 0; mask < 8; mask += 1) {
    const bits = formatBits(mask);
    let valid = true;
    for (let i = 0; i <= 5; i += 1) valid &&= matrix[8][i] === Boolean((bits >>> i) & 1);
    valid &&= matrix[8][7] === Boolean((bits >>> 6) & 1);
    valid &&= matrix[8][8] === Boolean((bits >>> 7) & 1);
    valid &&= matrix[7][8] === Boolean((bits >>> 8) & 1);
    for (let i = 9; i < 15; i += 1) {
      valid &&= matrix[14 - i][8] === Boolean((bits >>> i) & 1);
    }
    if (valid) return mask;
  }
  throw new TypeError('Invalid QR format information.');
}

function validateVersionInformation(matrix, version) {
  if (version < 7) return;
  const size = matrix.length;
  const expected = versionBits(version);
  for (let i = 0; i < 18; i += 1) {
    const row = Math.floor(i / 3);
    const column = size - 11 + (i % 3);
    const expectedBit = Boolean((expected >>> i) & 1);
    if (matrix[row][column] !== expectedBit || matrix[column][row] !== expectedBit) {
      throw new TypeError('Invalid QR version information.');
    }
  }
}

function readDataModules(matrix, reserved, mask) {
  const size = matrix.length;
  const bits = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < size; vertical += 1) {
      const row = upward ? size - 1 - vertical : vertical;
      for (let dx = 0; dx < 2; dx += 1) {
        const column = right - dx;
        if (reserved[row][column]) continue;
        let bit = matrix[row][column];
        if (maskBit(mask, row, column)) bit = !bit;
        bits.push(bit ? 1 : 0);
      }
    }
    upward = !upward;
  }
  return bits;
}

function bitsToBytes(bits, byteCount) {
  if (bits.length < byteCount * 8) throw new TypeError('QR data is incomplete.');
  const bytes = [];
  for (let i = 0; i < byteCount; i += 1) {
    let value = 0;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value << 1) | bits[i * 8 + bit];
    }
    bytes.push(value);
  }
  return bytes;
}

function deinterleaveCodewords(codewords, version) {
  const specifications = blockSpecifications(version);
  const dataBlocks = specifications.map(() => []);
  const errorBlocks = specifications.map(() => []);
  let offset = 0;
  const longestDataBlock = Math.max(...specifications.map((block) => block.dataLength));

  for (let column = 0; column < longestDataBlock; column += 1) {
    for (let block = 0; block < specifications.length; block += 1) {
      if (column < specifications[block].dataLength) {
        dataBlocks[block].push(codewords[offset++]);
      }
    }
  }

  const ecLength = specifications[0].ecLength;
  for (let column = 0; column < ecLength; column += 1) {
    for (let block = 0; block < specifications.length; block += 1) {
      errorBlocks[block].push(codewords[offset++]);
    }
  }
  if (offset !== codewords.length) throw new TypeError('QR codeword layout is invalid.');

  for (let block = 0; block < specifications.length; block += 1) {
    if (!reedSolomonCheck(
      dataBlocks[block].concat(errorBlocks[block]),
      specifications[block].ecLength
    )) {
      throw new TypeError('QR error-correction data is invalid.');
    }
  }
  return dataBlocks.flat();
}

export function decodeQrMatrix(resultOrMatrix) {
  const matrix = Array.isArray(resultOrMatrix) ? resultOrMatrix : resultOrMatrix?.matrix;
  if (!Array.isArray(matrix) || matrix.length < 21) throw new TypeError('Invalid QR matrix.');
  const size = matrix.length;
  if (matrix.some((row) => !Array.isArray(row) || row.length !== size ||
      row.some((value) => typeof value !== 'boolean'))) {
    throw new TypeError('QR matrix must be a square matrix of boolean modules.');
  }

  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || !BLOCKS_LOW[version]) {
    throw new TypeError('Unsupported QR version.');
  }
  validateVersionInformation(matrix, version);
  const mask = readFormatMask(matrix);
  const state = buildFunctionMatrix(version);
  reserveFormat(state);
  const bits = readDataModules(matrix, state.reserved, mask);
  const specifications = blockSpecifications(version);
  const dataCapacity = specifications.reduce((total, block) => total + block.dataLength, 0);
  const errorCapacity = specifications.reduce((total, block) => total + block.ecLength, 0);
  const interleaved = bitsToBytes(bits, dataCapacity + errorCapacity);
  const data = deinterleaveCodewords(interleaved, version);

  let position = 0;
  const read = (length) => {
    if (position + length > data.length * 8) throw new TypeError('QR payload is incomplete.');
    let value = 0;
    for (let i = 0; i < length; i += 1) {
      const byte = data[Math.floor(position / 8)];
      const bit = (byte >>> (7 - (position % 8))) & 1;
      value = (value << 1) | bit;
      position += 1;
    }
    return value;
  };

  if (read(4) !== BYTE_MODE) throw new TypeError('QR does not use supported byte mode.');
  const count = read(version < 10 ? 8 : 16);
  if (count > MAX_QR_BYTES || position + count * 8 > data.length * 8) {
    throw new TypeError('QR payload length is invalid.');
  }
  const bytes = [];
  for (let i = 0; i < count; i += 1) bytes.push(read(8));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
}

export function createQrCanvas(input, options = {}) {
  if (typeof document === 'undefined') {
    throw new TypeError('Canvas rendering requires a browser.');
  }
  const qr = createQrMatrix(input, options);
  const moduleSize = Number.isSafeInteger(options.moduleSize) && options.moduleSize > 0
    ? options.moduleSize
    : 5;
  const quietZone = Number.isSafeInteger(options.quietZone) && options.quietZone >= 4
    ? options.quietZone
    : 4;
  const size = (qr.dimensions + quietZone * 2) * moduleSize;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  canvas.className = 'ticket-qr';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', options.ariaLabel || 'Signed QR ticket');

  const context = canvas.getContext('2d');
  if (!context) throw new TypeError('Canvas rendering is unavailable.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, size, size);
  context.fillStyle = '#111';
  for (let row = 0; row < qr.dimensions; row += 1) {
    for (let column = 0; column < qr.dimensions; column += 1) {
      if (qr.matrix[row][column]) {
        context.fillRect(
          (column + quietZone) * moduleSize,
          (row + quietZone) * moduleSize,
          moduleSize,
          moduleSize
        );
      }
    }
  }
  return canvas;
}
