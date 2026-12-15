import { inflateSync } from "node:zlib";

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const maxPixels = 4_194_304;
const allowedAncillary = new Map([["gAMA", 4], ["cHRM", 32], ["sRGB", 1], ["pHYs", 9]]);
// PNG uses the reflected IEEE CRC-32 polynomial. Keep support for Node 20.
const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc;
});

function crc32(bytes: Buffer) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff]!;
  return (crc ^ 0xffffffff) >>> 0;
}

export function isBridgePng(path: string) { return /\.png$/i.test(path); }

function check(value: unknown, reason: string): asserts value {
  if (!value) throw Error(`File Bridge: PNG ${reason}`);
}

/** Bounded screenshot subset. Accept color/scale hints and reject text, EXIF,
 * embedded profiles, animation and trailing or concealed compressed streams. */
export function verifyBridgePng(bytes: Buffer) {
  check(bytes.subarray(0, 8).equals(signature), "signature is invalid");
  const data: Buffer[] = [], ancillary = new Set<string>();
  let offset = 8, rowBytes = 0, height = 0, chunks = 0, ended = false;
  while (offset < bytes.length) {
    check(bytes.length - offset >= 12 && ++chunks <= 1024, "chunk inventory exceeds bounds");
    const size = bytes.readUInt32BE(offset), end = offset + 8 + size;
    check(end + 4 <= bytes.length, "chunk is truncated");
    const kind = bytes.toString("latin1", offset + 4, offset + 8), payload = bytes.subarray(offset + 8, end);
    check(crc32(bytes.subarray(offset + 4, end)) === bytes.readUInt32BE(end), "chunk checksum differs");
    offset = end + 4;
    if (chunks === 1) {
      check(kind === "IHDR" && size === 13, "header is invalid");
      const width = payload.readUInt32BE(0), channels = payload[9] === 2 ? 3 : payload[9] === 6 ? 4 : 0;
      height = payload.readUInt32BE(4);
      check(width && height && width <= Math.floor(maxPixels / height) && channels && payload[8] === 8 &&
        payload[10] === 0 && payload[11] === 0 && payload[12] === 0, "requires a non-interlaced 8-bit RGB or RGBA screenshot within the pixel limit");
      rowBytes = 1 + width * channels;
    } else if (kind === "IDAT") {
      data.push(payload);
    } else if (kind === "IEND") {
      check(!size && data.length && offset === bytes.length, "end or trailing bytes are invalid");
      ended = true;
      break;
    } else {
      check(!data.length && allowedAncillary.get(kind) === size && !ancillary.has(kind), "contains unsupported metadata or chunk order");
      ancillary.add(kind);
    }
  }
  check(ended, "end marker is missing");
  const compressed = Buffer.concat(data), expected = rowBytes * height;
  let decoded: { buffer: Buffer; engine: { bytesWritten: number } };
  try {
    // Node returns buffer and engine with info:true. bytesWritten counts input
    // consumed, so a valid zlib stream followed by hidden bytes is rejected.
    decoded = inflateSync(compressed, { maxOutputLength: expected, info: true }) as unknown as typeof decoded;
  } catch { throw Error("File Bridge: PNG image data is invalid or exceeds its pixel size"); }
  check(decoded.buffer.length === expected && decoded.engine.bytesWritten === compressed.length, "image data length or trailing bytes differ");
  for (let row = 0; row < expected; row += rowBytes) check(decoded.buffer[row]! <= 4, "row filter is invalid");
}
