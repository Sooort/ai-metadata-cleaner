import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { buildZip, cleanImageBytes, crc32, detectFormat } from '../www/src/cleaner.js';

const enc = new TextEncoder();

function concatBytes(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function makePngChunk(type, data) {
  const typeBytes = enc.encode(type);
  const len = data.length;
  const buf = new Uint8Array(12 + len);
  buf[0] = (len >>> 24) & 0xff;
  buf[1] = (len >>> 16) & 0xff;
  buf[2] = (len >>> 8) & 0xff;
  buf[3] = len & 0xff;
  buf.set(typeBytes, 4);
  buf.set(data, 8);
  const crc = crc32(buf.subarray(4, 8 + len));
  buf[8 + len] = (crc >>> 24) & 0xff;
  buf[9 + len] = (crc >>> 16) & 0xff;
  buf[10 + len] = (crc >>> 8) & 0xff;
  buf[11 + len] = crc & 0xff;
  return buf;
}

function parsePngChunks(bytes) {
  const chunks = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const len =
      ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>>
      0;
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const data = bytes.subarray(offset + 8, offset + 8 + len);
    const storedCrc =
      ((bytes[offset + 8 + len] << 24) |
        (bytes[offset + 9 + len] << 16) |
        (bytes[offset + 10 + len] << 8) |
        bytes[offset + 11 + len]) >>>
      0;
    const actualCrc = crc32(bytes.subarray(offset + 4, offset + 8 + len));
    chunks.push({ type, data, validCrc: storedCrc === actualCrc });
    offset += 12 + len;
    if (type === 'IEND') break;
  }
  return chunks;
}

function makeJpegSegment(marker, payload) {
  const totalLen = payload.length + 2;
  const out = new Uint8Array(2 + totalLen);
  out[0] = 0xff;
  out[1] = marker;
  out[2] = (totalLen >>> 8) & 0xff;
  out[3] = totalLen & 0xff;
  out.set(payload, 4);
  return out;
}

function makeWebpChunk(fourcc, payload) {
  const padded = payload.length + (payload.length & 1);
  const out = new Uint8Array(8 + padded);
  out.set(enc.encode(fourcc), 0);
  const len = payload.length;
  out[4] = len & 0xff;
  out[5] = (len >>> 8) & 0xff;
  out[6] = (len >>> 16) & 0xff;
  out[7] = (len >>> 24) & 0xff;
  out.set(payload, 8);
  return out;
}

function makeWebpContainer(chunks) {
  const body = concatBytes(chunks);
  const out = new Uint8Array(12 + body.length);
  out.set(enc.encode('RIFF'), 0);
  const riffSize = 4 + body.length;
  out[4] = riffSize & 0xff;
  out[5] = (riffSize >>> 8) & 0xff;
  out[6] = (riffSize >>> 16) & 0xff;
  out[7] = (riffSize >>> 24) & 0xff;
  out.set(enc.encode('WEBP'), 8);
  out.set(body, 12);
  return out;
}

test('PNG: strips AI/C2PA/EXIF/text chunks while preserving pixel and color chunks byte-for-byte', async () => {
  const pngSig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  const srgbData = new Uint8Array([0]);
  const iccpData = enc.encode('sRGB\0\0fake-icc');
  const idatData = new Uint8Array([0x78, 0x9c, 0x63, 0x60, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]);

  const ihdr = makePngChunk('IHDR', ihdrData);
  const srgb = makePngChunk('sRGB', srgbData);
  const iccp = makePngChunk('iCCP', iccpData);
  const idat = makePngChunk('IDAT', idatData);
  const iend = makePngChunk('IEND', new Uint8Array(0));

  const textPrompt = makePngChunk(
    'tEXt',
    enc.encode('parameters\0cyberpunk city, Steps: 20, CFG scale: 7')
  );
  const ztxtPrompt = makePngChunk(
    'zTXt',
    concatBytes([enc.encode('prompt\0\0'), zlib.deflateSync(enc.encode('{"class_type":"KSampler"}'))])
  );
  const itxtXmp = makePngChunk(
    'iTXt',
    enc.encode(
      'XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta><DigitalSourceType>trainedAlgorithmicMedia</DigitalSourceType></x:xmpmeta>'
    )
  );
  const exifChunk = makePngChunk('eXIf', enc.encode('MM\0*\0\0\0\x08'));
  const c2paChunk = makePngChunk('caBX', enc.encode('jumb-c2pa-manifest'));
  const timeChunk = makePngChunk('tIME', new Uint8Array([7, 234, 12, 13, 10, 0, 0]));
  const trailingJunk = enc.encode('TRAILING_SECRET');

  const dirtyPng = concatBytes([
    pngSig,
    ihdr,
    srgb,
    iccp,
    textPrompt,
    ztxtPrompt,
    itxtXmp,
    exifChunk,
    c2paChunk,
    timeChunk,
    idat,
    iend,
    trailingJunk,
  ]);

  assert.equal(detectFormat(dirtyPng), 'png');

  const result = await cleanImageBytes(dirtyPng);
  assert.equal(result.format, 'png');
  assert.equal(result.removedItems.length, 7);
  assert.ok(result.bytesRemoved > 100);

  const expectedClean = concatBytes([pngSig, ihdr, srgb, iccp, idat, iend]);
  assert.deepEqual(result.cleanedBytes, expectedClean);

  const parsed = parsePngChunks(result.cleanedBytes);
  assert.deepEqual(
    parsed.map((c) => c.type),
    ['IHDR', 'sRGB', 'iCCP', 'IDAT', 'IEND']
  );
  assert.ok(parsed.every((c) => c.validCrc));

  // Idempotent on second pass
  const secondPass = await cleanImageBytes(result.cleanedBytes);
  assert.equal(secondPass.removedItems.length, 0);
  assert.deepEqual(secondPass.cleanedBytes, result.cleanedBytes);
});

test('JPEG: strips EXIF/XMP/C2PA/IPTC/COM/MPF while preserving scan data, DQT, DHT, JFIF, ICC, Adobe byte-for-byte', async () => {
  const soi = new Uint8Array([0xff, 0xd8]);
  const app0 = makeJpegSegment(0xe0, enc.encode('JFIF\0\x01\x01\x00\x00\x01\x00\x01\x00\x00'));
  const app1Exif = makeJpegSegment(0xe1, enc.encode('Exif\0\0II*\0GPS_SECRET'));
  const app1Xmp = makeJpegSegment(
    0xe1,
    enc.encode('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>trainedAlgorithmicMedia</x:xmpmeta>')
  );
  const app2Icc = makeJpegSegment(0xe2, enc.encode('ICC_PROFILE\0\x01\x01icc-data'));
  const app2Mpf = makeJpegSegment(0xe2, enc.encode('MPF\0fake-mpf-thumbnail'));
  const app11C2pa = makeJpegSegment(0xeb, enc.encode('JPjumb-c2pa-content-credentials'));
  const app13Iptc = makeJpegSegment(0xed, enc.encode('Photoshop 3.0\0iptc-data'));
  const app14Adobe = makeJpegSegment(0xee, enc.encode('Adobe\0\x64\x00\x00\x00\x00\x01'));
  const comAi = makeJpegSegment(0xfe, enc.encode('Negative prompt: blurry, CFG scale: 7'));
  const dqt = makeJpegSegment(0xdb, new Uint8Array([0, 16, 11, 10, 16]));
  const sof0 = makeJpegSegment(0xc0, new Uint8Array([8, 0, 1, 0, 1, 1, 1, 0x11, 0]));
  const dht = makeJpegSegment(0xc4, new Uint8Array([0, 0, 1, 5, 1, 1, 1]));
  // SOS header + entropy data containing FF 00 byte-stuffing and FF D0 RST0 marker
  const sosHeader = makeJpegSegment(0xda, new Uint8Array([1, 1, 0, 0, 63, 0]));
  const scanData = new Uint8Array([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0x78]);
  const eoi = new Uint8Array([0xff, 0xd9]);
  const postEoi = enc.encode('POST_EOI_DATA');

  const dirtyJpeg = concatBytes([
    soi,
    app0,
    app1Exif,
    app1Xmp,
    app2Icc,
    app2Mpf,
    app11C2pa,
    app13Iptc,
    app14Adobe,
    comAi,
    dqt,
    sof0,
    dht,
    sosHeader,
    scanData,
    eoi,
    postEoi,
  ]);

  assert.equal(detectFormat(dirtyJpeg), 'jpeg');

  const result = await cleanImageBytes(dirtyJpeg);
  assert.equal(result.format, 'jpeg');
  assert.equal(result.removedItems.length, 7);

  const expectedClean = concatBytes([
    soi,
    app0,
    app2Icc,
    app14Adobe,
    dqt,
    sof0,
    dht,
    sosHeader,
    scanData,
    eoi,
  ]);
  assert.deepEqual(result.cleanedBytes, expectedClean);

  const secondPass = await cleanImageBytes(result.cleanedBytes);
  assert.equal(secondPass.removedItems.length, 0);
  assert.deepEqual(secondPass.cleanedBytes, result.cleanedBytes);
});

test('WebP: strips EXIF and XMP, updates VP8X flags when ICCP/ALPH remain, and updates RIFF size', async () => {
  // VP8X flags: ICCP (0x20) | ALPH (0x10) | EXIF (0x08) | XMP (0x04) = 0x3C
  const vp8xPayload = new Uint8Array(10);
  vp8xPayload[0] = 0x3c;
  const vp8x = makeWebpChunk('VP8X', vp8xPayload);
  const iccp = makeWebpChunk('ICCP', enc.encode('icc'));
  const alph = makeWebpChunk('ALPH', new Uint8Array([0x00, 0x01]));
  const vp8 = makeWebpChunk('VP8 ', new Uint8Array([0x9d, 0x01, 0x2a, 1, 0, 1, 0]));
  const exif = makeWebpChunk('EXIF', enc.encode('Exif\0\0GPS'));
  const xmp = makeWebpChunk('XMP ', enc.encode('<x:xmpmeta>c2pa</x:xmpmeta>'));

  const dirtyWebp = makeWebpContainer([vp8x, iccp, alph, vp8, exif, xmp]);
  assert.equal(detectFormat(dirtyWebp), 'webp');

  const result = await cleanImageBytes(dirtyWebp);
  assert.equal(result.format, 'webp');
  assert.equal(result.removedItems.length, 2);

  // Verify VP8X flags cleared EXIF/XMP (0x3c -> 0x30)
  const out = result.cleanedBytes;
  assert.equal(out[20], 0x30);

  // Verify RIFF size field matches actual length - 8
  const riffSize =
    (out[4] | (out[5] << 8) | (out[6] << 16) | (out[7] << 24)) >>> 0;
  assert.equal(riffSize, out.length - 8);

  const expectedVp8x = makeWebpChunk('VP8X', new Uint8Array([0x30, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  assert.deepEqual(out, makeWebpContainer([expectedVp8x, iccp, alph, vp8]));
});

test('WebP: drops unnecessary VP8X when only EXIF/XMP flags were set', async () => {
  const vp8xPayload = new Uint8Array(10);
  vp8xPayload[0] = 0x0c; // Only EXIF + XMP
  const vp8x = makeWebpChunk('VP8X', vp8xPayload);
  const vp8l = makeWebpChunk('VP8L', new Uint8Array([0x2f, 0x00, 0x00, 0x00, 0x00]));
  const exif = makeWebpChunk('EXIF', enc.encode('Exif'));

  const dirtyWebp = makeWebpContainer([vp8x, vp8l, exif]);
  const result = await cleanImageBytes(dirtyWebp);

  assert.deepEqual(result.cleanedBytes, makeWebpContainer([vp8l]));
});

test('Unsupported format throws a clean error', async () => {
  await assert.rejects(
    () => cleanImageBytes(enc.encode('not an image file at all')),
    /Unsupported format/
  );
});

test('buildZip creates valid STORE ZIP archive with local, central, and EOCD headers', () => {
  const zip = buildZip([
    { name: 'a.png', data: enc.encode('hello') },
    { name: 'b.jpg', data: enc.encode('world!') },
  ]);

  // Local header signature PK\x03\x04
  assert.deepEqual(Array.from(zip.subarray(0, 4)), [0x50, 0x4b, 0x03, 0x04]);
  // EOCD signature PK\x05\x06 at end (last 22 bytes)
  const eocdOff = zip.length - 22;
  assert.deepEqual(Array.from(zip.subarray(eocdOff, eocdOff + 4)), [0x50, 0x4b, 0x05, 0x06]);
  // Total entries = 2
  assert.equal(zip[eocdOff + 10], 2);
});
