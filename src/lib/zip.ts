// A small ZIP writer for the site capture archive. Images are stored as they
// are (PNG and JPEG are already compressed) and text is deflated with the
// browser's own CompressionStream, so no library is needed.

const SIGNATURE_LOCAL = 0x04034b50;
const SIGNATURE_CENTRAL = 0x02014b50;
const SIGNATURE_END = 0x06054b50;

const VERSION_NEEDED = 20;
const VERSION_MADE_BY = 0x031e; // Unix, 3.0
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const UNIX_FILE_MODE = (0o100644 << 16) >>> 0;

// Without the ZIP64 extensions an archive tops out at 4 GiB and 65,535 files.
const MAX_OFFSET = 0xffffffff;
const MAX_ENTRIES = 0xffff;

const CRC_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let bit = 0; bit < 8; bit += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = (CRC_TABLE[(crc ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function deflateRaw(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function dosTimestamp(when: Date): { time: number; date: number } {
  // The format cannot express anything before 1980.
  const year = Math.max(1980, when.getFullYear());
  return {
    time: (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate(),
  };
}

export interface ZipAddOptions {
  /** Deflate the data. Leave off for content that is already compressed. */
  compress?: boolean;
  modified?: Date;
}

export class ZipWriter {
  private readonly parts: BlobPart[] = [];
  private readonly directory: Uint8Array<ArrayBuffer>[] = [];
  private readonly paths = new Set<string>();
  private offset = 0;

  /** Bytes written so far, not counting the directory at the end. */
  get size(): number {
    return this.offset;
  }

  get count(): number {
    return this.paths.size;
  }

  async add(
    path: string,
    data: Blob | Uint8Array | string,
    options: ZipAddOptions = {},
  ): Promise<void> {
    if (path.startsWith('/') || path.includes('\\') || path.split('/').includes('..')) {
      throw new Error(`unsafe path in archive: ${path}`);
    }
    if (this.paths.has(path)) {
      throw new Error(`duplicate path in archive: ${path}`);
    }
    if (this.paths.size >= MAX_ENTRIES) {
      throw new Error('too many files for one archive');
    }

    const raw =
      typeof data === 'string'
        ? new TextEncoder().encode(data)
        : data instanceof Blob
          ? new Uint8Array(await data.arrayBuffer())
          : new Uint8Array(data);
    const crc = crc32(raw);
    const packed = options.compress ? await deflateRaw(raw) : undefined;
    // Deflating can make tiny or incompressible data larger; keep the original then.
    const useDeflate = packed !== undefined && packed.length < raw.length;
    const body: Uint8Array<ArrayBuffer> | Blob = useDeflate
      ? packed
      : data instanceof Blob
        ? data
        : raw;
    const storedSize = useDeflate ? packed.length : raw.length;
    const method = useDeflate ? METHOD_DEFLATE : METHOD_STORE;

    const name = new TextEncoder().encode(path);
    const { time, date } = dosTimestamp(options.modified ?? new Date());

    if (this.offset + 30 + name.length + storedSize > MAX_OFFSET) {
      throw new Error('the archive would be larger than 4 GB');
    }

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, SIGNATURE_LOCAL, true);
    local.setUint16(4, VERSION_NEEDED, true);
    local.setUint16(6, FLAG_UTF8, true);
    local.setUint16(8, method, true);
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, storedSize, true);
    local.setUint32(22, raw.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, SIGNATURE_CENTRAL, true);
    central.setUint16(4, VERSION_MADE_BY, true);
    central.setUint16(6, VERSION_NEEDED, true);
    central.setUint16(8, FLAG_UTF8, true);
    central.setUint16(10, method, true);
    central.setUint16(12, time, true);
    central.setUint16(14, date, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, storedSize, true);
    central.setUint32(24, raw.length, true);
    central.setUint16(28, name.length, true);
    central.setUint32(38, UNIX_FILE_MODE, true);
    central.setUint32(42, this.offset, true);

    this.parts.push(local.buffer, name, body);
    this.directory.push(new Uint8Array(central.buffer), name);
    this.paths.add(path);
    this.offset += 30 + name.length + storedSize;
  }

  /** Writes the directory and returns the finished archive. */
  finish(): Blob {
    const directorySize = this.directory.reduce((sum, part) => sum + part.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, SIGNATURE_END, true);
    end.setUint16(8, this.paths.size, true);
    end.setUint16(10, this.paths.size, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.directory, end.buffer], { type: 'application/zip' });
  }
}
