import { deflateSync } from "node:zlib";

function chunk(name: string, data: Buffer) {
  const typeAndData = Buffer.concat([Buffer.from(name), data]);
  const length = Buffer.alloc(4), crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  let checksum = 0xffffffff;
  for (const byte of typeAndData) {
    checksum ^= byte;
    for (let bit = 0; bit < 8; bit++) checksum = (checksum >>> 1) ^ (checksum & 1 ? 0xedb88320 : 0);
  }
  crc.writeUInt32BE((checksum ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, typeAndData, crc]);
}

export function tinyBridgePng(options: { width?: number; filter?: number; metadata?: boolean; hidden?: boolean } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(options.width ?? 1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8; header[9] = 6;
  const compressed = deflateSync(Buffer.from([options.filter ?? 0, 30, 80, 180, 255]));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    ...(options.metadata ? [chunk("tEXt", Buffer.from("Comment\0private fixture"))] : []),
    chunk("IDAT", options.hidden ? Buffer.concat([compressed, Buffer.from("extra bytes")]) : compressed), chunk("IEND", Buffer.alloc(0))]);
}
