// A ZIP reader for the tests, written separately from the extension's writer
// so that the two cannot agree on a mistake.

import { crc32, inflateRawSync } from 'node:zlib';

/** Returns a Map of path -> Buffer, after checking every entry's CRC and size. */
export function readZip(bytes) {
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('not a ZIP file: no end record');

  const count = bytes.readUInt16LE(end + 10);
  const directorySize = bytes.readUInt32LE(end + 12);
  let cursor = bytes.readUInt32LE(end + 16);
  if (cursor + directorySize !== end)
    throw new Error('the ZIP directory is not where the end record says');

  const files = new Map();
  for (let i = 0; i < count; i += 1) {
    if (bytes.readUInt32LE(cursor) !== 0x02014b50) throw new Error(`bad directory entry ${i}`);
    const flags = bytes.readUInt16LE(cursor + 8);
    const method = bytes.readUInt16LE(cursor + 10);
    const expectedCrc = bytes.readUInt32LE(cursor + 16);
    const packedSize = bytes.readUInt32LE(cursor + 20);
    const size = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const commentLength = bytes.readUInt16LE(cursor + 32);
    const localOffset = bytes.readUInt32LE(cursor + 42);
    const name = bytes.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    cursor += 46 + nameLength + extraLength + commentLength;

    if ((flags & 0x0800) === 0) throw new Error(`${name}: the UTF-8 flag is not set`);
    if (bytes.readUInt32LE(localOffset) !== 0x04034b50)
      throw new Error(`${name}: bad local header`);
    const localName = bytes.readUInt16LE(localOffset + 26);
    const localExtra = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localName + localExtra;
    const packed = bytes.subarray(dataStart, dataStart + packedSize);

    let data;
    if (method === 0) data = Buffer.from(packed);
    else if (method === 8) data = inflateRawSync(packed);
    else throw new Error(`${name}: unsupported compression method ${method}`);

    if (data.length !== size) throw new Error(`${name}: size ${data.length}, expected ${size}`);
    if (crc32(data) !== expectedCrc) throw new Error(`${name}: CRC mismatch`);
    if (files.has(name)) throw new Error(`${name}: listed twice`);
    files.set(name, data);
  }
  return files;
}
