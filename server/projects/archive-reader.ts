import { createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import { fromBufferPromise, openPromise, type Entry, type ZipFile } from 'yauzl';

export const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
const MAX_METADATA_BYTES = 32 * 1024 * 1024;

export async function withArchive<T>(source: Buffer | string, read: (zip: ZipFile) => Promise<T>) {
  const size = typeof source === 'string' ? (await stat(source)).size : source.length;
  if (!size) throw new Error('Archive buffer is empty');
  if (size > MAX_ARCHIVE_BYTES) throw new Error('Archive exceeds maximum allowed size');
  const options = { autoClose: false, strictFileNames: true };
  const zip = typeof source === 'string'
    ? await openPromise(source, options)
    : await fromBufferPromise(source, options);
  try {
    return await read(zip);
  } finally {
    zip.close();
  }
}

export async function archiveEntries(zip: ZipFile) {
  const entries: Entry[] = [];
  let expanded = 0;
  let directoryBytes = 0;
  for await (const entry of zip.eachEntry()) {
    directoryBytes += entry.fileNameLength + entry.extraFieldLength + entry.fileCommentLength;
    expanded += entry.uncompressedSize;
    if (zip.entriesRead > 50_000 || directoryBytes > MAX_METADATA_BYTES || expanded > 4 * 1024 ** 3) {
      throw new Error('Archive exceeds extraction limits');
    }
    if (entry.fileName.endsWith('/') || /(?:^|\/)(?:thumbs\.db|desktop\.ini)$/i.test(entry.fileName) ||
        entry.fileName.split('/').some(p => p === '__MACOSX' || p === '.DS_Store')) continue;
    entries.push(entry);
  }
  if (!entries.length) throw new Error('Invalid OpenDesign TV archive: no files found');
  const prefix = entries.some(e => e.fileName === 'project.json') ? '' : entries[0].fileName.split('/')[0] + '/';
  const files = new Map<string, Entry>();
  for (const entry of entries) {
    if (!entry.fileName.startsWith(prefix)) throw new Error('Invalid OpenDesign TV archive: missing project.json');
    const name = entry.fileName.slice(prefix.length);
    // yauzl rejects absolute paths, backslashes and traversal before decoding.
    // Also reject NTFS streams, ambiguous aliases and special files.
    if (files.has(name) || /[:\0]/.test(name) || name.split('/').some(p => !p || /[. ]$/.test(p)) ||
        ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) {
      throw new Error('Unsafe path in archive: ' + name);
    }
    // Only this project may populate its URL-keyed cache, never an imported bundle.
    if (/^assets\/\.template-media(?:\/|$)/i.test(target)) continue;
    files.set(name, entry);
  }
  return files;
}

export async function readDocument(zip: ZipFile, entry: Entry) {
  if (entry.uncompressedSize > MAX_METADATA_BYTES) throw new Error('Archive document exceeds maximum allowed size');
  const bytes = await buffer(await zip.openReadStreamPromise(entry));
  if (crc32(bytes) !== entry.crc32) throw new Error('Corrupt archive document');
  return bytes;
}

export async function extractFile(zip: ZipFile, entry: Entry, target: string, signal?: AbortSignal) {
  let checksum = 0;
  await pipeline(await zip.openReadStreamPromise(entry), new Transform({
    transform(chunk, _, done) {
      checksum = crc32(chunk, checksum);
      done(null, chunk);
    },
  }), createWriteStream(target, { flags: 'wx' }), { signal });
  if (checksum !== entry.crc32) throw new Error('Corrupt archive asset');
}
