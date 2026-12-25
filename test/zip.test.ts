import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readZip } from '../scripts/lib/read-zip.mjs';
import { ZipWriter, crc32 } from '../src/lib/zip.ts';

async function bytesOf(blob: Blob): Promise<Buffer> {
  return Buffer.from(await blob.arrayBuffer());
}

test('the checksum matches the standard test value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
});

test('an archive reads back exactly as it was written', async () => {
  const text = '# Title\n\n' + 'The same line again and again.\n'.repeat(200);
  const binary = new Uint8Array(5000).map((_, index) => (index * 31 + 7) % 256);
  const zip = new ZipWriter();
  await zip.add('site/README.md', text, { compress: true });
  await zip.add('site/pages/001-home/full.png', new Blob([binary]));
  await zip.add('site/pages/002-日本語/page.md', 'こんにちは', { compress: true });
  await zip.add('site/empty.txt', '');
  assert.equal(zip.count, 4);

  const blob = zip.finish();
  assert.equal(blob.type, 'application/zip');
  // readZip checks every entry's size and checksum on the way.
  const files = readZip(await bytesOf(blob));
  assert.deepEqual(
    [...files.keys()],
    [
      'site/README.md',
      'site/pages/001-home/full.png',
      'site/pages/002-日本語/page.md',
      'site/empty.txt',
    ],
  );
  assert.equal(files.get('site/README.md').toString('utf8'), text);
  assert.deepEqual(new Uint8Array(files.get('site/pages/001-home/full.png')), binary);
  assert.equal(files.get('site/pages/002-日本語/page.md').toString('utf8'), 'こんにちは');
  assert.equal(files.get('site/empty.txt').length, 0);
});

test('text is compressed and images are stored as they are', async () => {
  const text = 'The same line again and again.\n'.repeat(500);
  const compressed = new ZipWriter();
  await compressed.add('a.md', text, { compress: true });
  const stored = new ZipWriter();
  await stored.add('a.md', text);
  assert.ok(compressed.size < stored.size / 10, `${compressed.size} vs ${stored.size}`);
  assert.equal(stored.size, 30 + 'a.md'.length + text.length);
});

test('paths that could escape the folder, or repeat, are refused', async () => {
  const zip = new ZipWriter();
  await zip.add('a/b.txt', 'x');
  await assert.rejects(zip.add('a/b.txt', 'y'), /duplicate path/);
  await assert.rejects(zip.add('/etc/passwd', 'y'), /unsafe path/);
  await assert.rejects(zip.add('a/../../b.txt', 'y'), /unsafe path/);
  await assert.rejects(zip.add('a\\b.txt', 'y'), /unsafe path/);
  assert.equal(zip.count, 1);
});
