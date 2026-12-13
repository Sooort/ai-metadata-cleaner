/**
 * Lossless binary metadata cleaner for PNG, JPEG, and WebP images.
 * Strips AI signatures (C2PA/JUMBF, IPTC, XMP, prompts/workflows) and
 * privacy metadata (EXIF, GPS, device info, comments, timestamps) without
 * decoding or re-encoding image pixel data.
 */

const textDecoder = new TextDecoder('utf-8', { fatal: false });
const textEncoder = new TextEncoder();

// --- CRC32 (shared by PNG verification & ZIP builder) ---
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// --- Binary helpers ---
function readUint32BE(buf, offset) {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function readUint32LE(buf, offset) {
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

function writeUint32LE(buf, offset, val) {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
  buf[offset + 2] = (val >>> 16) & 0xff;
  buf[offset + 3] = (val >>> 24) & 0xff;
}

function writeUint16LE(buf, offset, val) {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
}

function readAscii(buf, start, end) {
  let s = '';
  const limit = Math.min(buf.length, end);
  for (let i = start; i < limit; i++) {
    s += String.fromCharCode(buf[i]);
  }
  return s;
}

function concatUint8Arrays(arrays) {
  let total = 0;
  for (const arr of arrays) total += arr.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

function matchesBytes(buf, offset, sig) {
  if (offset + sig.length > buf.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (buf[offset + i] !== sig[i]) return false;
  }
  return true;
}

async function tryInflateZlib(bytes) {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const chunks = [];
    const reader = ds.readable.getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    return concatUint8Arrays(chunks);
  } catch {
    return null;
  }
}

function summarizeText(str, maxLen = 140) {
  const clean = str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? clean.slice(0, maxLen) + '...' : clean;
}

function classifyXmlOrTextPayload(text) {
  const lower = text.toLowerCase();
  const tags = [];
  if (lower.includes('c2pa') || lower.includes('jumbf') || lower.includes('contentcredentials')) {
    tags.push('C2PA / Content Credentials');
  }
  if (lower.includes('trainedalgorithmicmedia') || lower.includes('digitalsourcetype')) {
    tags.push('IPTC AI Source Type');
  }
  if (lower.includes('com.adobe.xmp') || lower.includes('<x:xmpmeta')) {
    tags.push('XMP');
  }
  if (
    lower.includes('negative prompt') ||
    lower.includes('cfg scale') ||
    lower.includes('sampler') ||
    lower.includes('"class_type"') ||
    lower.includes('comfyui') ||
    lower.includes('stable diffusion') ||
    lower.includes('midjourney') ||
    lower.includes('dall-e') ||
    lower.includes('openai')
  ) {
    tags.push('AI Generation Metadata');
  }
  return tags;
}

// --- Format detection ---
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function detectFormat(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return null;
  if (matchesBytes(bytes, 0, PNG_SIG)) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpeg';
  if (
    readAscii(bytes, 0, 4) === 'RIFF' &&
    readAscii(bytes, 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

// --- PNG Cleaner ---
const PNG_STRIP_CHUNKS = new Set([
  'tEXt',
  'zTXt',
  'iTXt',
  'eXIf',
  'caBX',
  'tIME',
  'dSIG',
]);

async function describePngRemovedChunk(type, data) {
  if (type === 'caBX') {
    return {
      label: 'PNG caBX (C2PA / Content Credentials)',
      category: 'ai',
      bytes: data.length + 12,
      preview: 'Cryptographic C2PA JUMBF provenance box',
    };
  }
  if (type === 'eXIf') {
    const preview = summarizeText(textDecoder.decode(data));
    return {
      label: 'PNG eXIf (EXIF Metadata)',
      category: 'exif',
      bytes: data.length + 12,
      preview: preview || 'Embedded EXIF block (camera, GPS, software, timestamps)',
    };
  }
  if (type === 'tIME') {
    return {
      label: 'PNG tIME (Modification Timestamp)',
      category: 'privacy',
      bytes: data.length + 12,
      preview: 'Last modified date/time record',
    };
  }
  if (type === 'dSIG') {
    return {
      label: 'PNG dSIG (Digital Signature)',
      category: 'ai',
      bytes: data.length + 12,
      preview: 'Embedded digital signature chunk',
    };
  }

  // Textual chunks: tEXt, zTXt, iTXt
  const nulIdx = data.indexOf(0);
  const keyword = nulIdx >= 0 ? readAscii(data, 0, nulIdx) : '(unknown)';
  let valueText = '';

  if (type === 'tEXt' && nulIdx >= 0) {
    valueText = textDecoder.decode(data.subarray(nulIdx + 1));
  } else if (type === 'zTXt' && nulIdx >= 0 && nulIdx + 2 <= data.length) {
    const inflated = await tryInflateZlib(data.subarray(nulIdx + 2));
    valueText = inflated ? textDecoder.decode(inflated) : '[compressed text]';
  } else if (type === 'iTXt' && nulIdx >= 0) {
    // keyword \0 compressionFlag(1) compressionMethod(1) langTag\0 translatedKeyword\0 text
    let pos = nulIdx + 1;
    const compFlag = data[pos] ?? 0;
    pos += 2;
    const langEnd = data.indexOf(0, pos);
    pos = langEnd >= 0 ? langEnd + 1 : data.length;
    const transEnd = data.indexOf(0, pos);
    pos = transEnd >= 0 ? transEnd + 1 : data.length;
    const raw = data.subarray(pos);
    if (compFlag === 1) {
      const inflated = await tryInflateZlib(raw);
      valueText = inflated ? textDecoder.decode(inflated) : '[compressed UTF-8 text]';
    } else {
      valueText = textDecoder.decode(raw);
    }
  }

  const tags = classifyXmlOrTextPayload(`${keyword} ${valueText}`);
  const isAi =
    tags.length > 0 ||
    /^(parameters|prompt|workflow|generation_data|dream|comment|description|software|source)$/i.test(
      keyword
    );

  return {
    label: `PNG ${type} (${keyword})`,
    category: isAi ? 'ai' : 'metadata',
    bytes: data.length + 12,
    preview: summarizeText(valueText) || `Text chunk "${keyword}"`,
  };
}

async function cleanPng(bytes) {
  if (!matchesBytes(bytes, 0, PNG_SIG)) {
    throw new Error('Invalid PNG signature.');
  }

  const keptParts = [bytes.subarray(0, 8)];
  const removedItems = [];
  const keptChunks = [];
  let offset = 8;
  let sawIend = false;

  while (offset + 12 <= bytes.length) {
    const length = readUint32BE(bytes, offset);
    const totalChunkLen = 12 + length;
    if (offset + totalChunkLen > bytes.length) {
      throw new Error('Truncated PNG chunk encountered.');
    }

    const type = readAscii(bytes, offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const fullChunk = bytes.subarray(offset, offset + totalChunkLen);

    if (PNG_STRIP_CHUNKS.has(type)) {
      removedItems.push(await describePngRemovedChunk(type, data));
    } else {
      keptParts.push(fullChunk);
      keptChunks.push(type);
    }

    offset += totalChunkLen;
    if (type === 'IEND') {
      sawIend = true;
      break;
    }
  }

  if (!sawIend) {
    throw new Error('Incomplete PNG file (missing IEND chunk).');
  }

  // Trailing bytes after IEND (sometimes used for steganographic/appended payloads)
  if (offset < bytes.length) {
    removedItems.push({
      label: 'Trailing Post-IEND Data',
      category: 'privacy',
      bytes: bytes.length - offset,
      preview: 'Extra bytes appended after PNG IEND marker',
    });
  }

  const cleanedBytes = concatUint8Arrays(keptParts);
  return {
    cleanedBytes,
    format: 'png',
    removedItems,
    keptSummary: `Preserved pixel & color chunks (${[...new Set(keptChunks)].join(', ')})`,
    warnings: [],
  };
}

// --- JPEG Cleaner ---
const JPEG_MARKER_NAMES = {
  0xe1: 'APP1 (EXIF / XMP)',
  0xe2: 'APP2 (Extended / MPF)',
  0xe3: 'APP3',
  0xe4: 'APP4',
  0xe5: 'APP5',
  0xe6: 'APP6',
  0xe7: 'APP7',
  0xe8: 'APP8',
  0xe9: 'APP9',
  0xea: 'APP10',
  0xeb: 'APP11 (JUMBF / C2PA)',
  0xec: 'APP12 (Ducky / Picture Info)',
  0xed: 'APP13 (IPTC / Photoshop)',
  0xef: 'APP15',
  0xfe: 'COM (Comment)',
};

function describeJpegRemovedSegment(marker, payload, segmentLength) {
  const baseLabel = JPEG_MARKER_NAMES[marker] || `Marker 0xFF${marker.toString(16).toUpperCase()}`;
  const asciiHead = readAscii(payload, 0, Math.min(payload.length, 48));
  const decoded = textDecoder.decode(payload.subarray(0, Math.min(payload.length, 4096)));

  let label = `JPEG ${baseLabel}`;
  let category = 'metadata';
  let preview = '';

  if (marker === 0xe1) {
    if (asciiHead.startsWith('Exif\0\0')) {
      label = 'JPEG APP1 (EXIF Metadata)';
      category = 'exif';
      preview = 'Camera, device, software, timestamps, or GPS tags';
    } else if (asciiHead.startsWith('http://ns.adobe.com/xap/1.0/')) {
      label = 'JPEG APP1 (XMP / AI Tags)';
      const tags = classifyXmlOrTextPayload(decoded);
      category = tags.length > 0 ? 'ai' : 'metadata';
      preview = tags.length > 0 ? tags.join(', ') : summarizeText(decoded);
    } else if (asciiHead.startsWith('http://ns.adobe.com/xmp/extension/')) {
      label = 'JPEG APP1 (Extended XMP)';
      category = 'metadata';
      preview = 'Extended XMP metadata block';
    }
  } else if (marker === 0xeb) {
    if (decoded.includes('jumb') || decoded.includes('c2pa')) {
      label = 'JPEG APP11 (C2PA / JUMBF Credentials)';
      category = 'ai';
      preview = 'Content Credentials provenance manifest';
    }
  } else if (marker === 0xed) {
    category = 'exif';
    preview = 'Photoshop IRB / IPTC metadata';
  } else if (marker === 0xfe) {
    const commentText = summarizeText(textDecoder.decode(payload));
    const tags = classifyXmlOrTextPayload(commentText);
    category = tags.length > 0 ? 'ai' : 'metadata';
    preview = commentText || 'Embedded JPEG comment';
  } else {
    preview = summarizeText(decoded) || 'Ancillary application metadata segment';
  }

  return {
    label,
    category,
    bytes: segmentLength,
    preview,
  };
}

function shouldKeepJpegSegment(marker, payload) {
  // Essential image decoding / color transform segments
  if (
    marker === 0xe0 || // APP0 (JFIF/JFXX)
    marker === 0xee || // APP14 (Adobe color transform)
    marker === 0xdb || // DQT
    marker === 0xc4 || // DHT
    marker === 0xcc || // DAC
    marker === 0xdd || // DRI
    (marker >= 0xc0 && marker <= 0xcf) // SOFn
  ) {
    return true;
  }
  // Keep APP2 only when it carries ICC color profile so colors stay exact
  if (marker === 0xe2) {
    return readAscii(payload, 0, 12) === 'ICC_PROFILE\0';
  }
  return false;
}

function cleanJpeg(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error('Invalid JPEG signature.');
  }

  const keptParts = [bytes.subarray(0, 2)]; // SOI
  const removedItems = [];
  const warnings = [];
  let offset = 2;
  let sawSos = false;
  let sawEoi = false;

  while (offset < bytes.length) {
    // Skip any non-marker padding until 0xFF
    if (bytes[offset] !== 0xff) {
      throw new Error(`Unexpected byte in JPEG header at offset ${offset}.`);
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) break;

    const marker = bytes[offset];
    offset++;

    // EOI (End of Image)
    if (marker === 0xd9) {
      keptParts.push(new Uint8Array([0xff, 0xd9]));
      sawEoi = true;
      break;
    }

    // Standalone markers without length (RST0-7, TEM, SOI)
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01 || marker === 0x00) {
      keptParts.push(new Uint8Array([0xff, marker]));
      continue;
    }

    if (offset + 2 > bytes.length) {
      throw new Error('Truncated JPEG segment length.');
    }

    const segPayloadLenWithLenField = (bytes[offset] << 8) | bytes[offset + 1];
    if (segPayloadLenWithLenField < 2 || offset + segPayloadLenWithLenField > bytes.length) {
      throw new Error(`Invalid JPEG segment length for marker 0xFF${marker.toString(16)}.`);
    }

    const segStart = offset - 2;
    const segEnd = offset + segPayloadLenWithLenField;
    const payload = bytes.subarray(offset + 2, segEnd);

    if (marker === 0xda) {
      // SOS (Start of Scan): copy SOS header + entropy-coded scan stream byte-for-byte
      sawSos = true;
      let scanPos = segEnd;
      while (scanPos < bytes.length) {
        if (bytes[scanPos] === 0xff) {
          // Look ahead past any fill 0xFF bytes
          let nextPos = scanPos + 1;
          while (nextPos < bytes.length && bytes[nextPos] === 0xff) {
            nextPos++;
          }
          if (nextPos >= bytes.length) {
            scanPos = bytes.length;
            break;
          }
          const nextMarker = bytes[nextPos];
          // 0x00 is byte-stuffed 0xFF inside entropy data; 0xD0-0xD7 are RSTn markers inside scan
          if (nextMarker === 0x00 || (nextMarker >= 0xd0 && nextMarker <= 0xd7)) {
            scanPos = nextPos + 1;
            continue;
          }
          // Real marker reached (usually EOI 0xD9 or another SOS 0xDA for progressive JPEG)
          break;
        }
        scanPos++;
      }

      keptParts.push(bytes.subarray(segStart, scanPos));
      offset = scanPos;
      continue;
    }

    if (shouldKeepJpegSegment(marker, payload)) {
      keptParts.push(bytes.subarray(segStart, segEnd));
    } else {
      removedItems.push(describeJpegRemovedSegment(marker, payload, segEnd - segStart));
    }

    offset = segEnd;
  }

  if (!sawSos) {
    throw new Error('Incomplete JPEG file (missing Start of Scan).');
  }
  if (!sawEoi) {
    keptParts.push(new Uint8Array([0xff, 0xd9]));
    warnings.push('Original JPEG was missing EOI marker; appended standard EOI.');
  } else if (offset < bytes.length) {
    removedItems.push({
      label: 'Trailing Post-EOI Data',
      category: 'privacy',
      bytes: bytes.length - offset,
      preview: 'Extra bytes appended after JPEG EOI marker (e.g., embedded thumbnail or payload)',
    });
  }

  return {
    cleanedBytes: concatUint8Arrays(keptParts),
    format: 'jpeg',
    removedItems,
    keptSummary: 'Preserved DCT scan stream, quantization & Huffman tables, ICC/JFIF/Adobe headers',
    warnings,
  };
}

// --- WebP Cleaner ---
const WEBP_STRIP_CHUNKS = new Set(['EXIF', 'XMP ', 'C2PA', 'JUMB']);

function describeWebpRemovedChunk(fourcc, payload) {
  const decoded = textDecoder.decode(payload.subarray(0, Math.min(payload.length, 4096)));
  if (fourcc === 'EXIF') {
    return {
      label: 'WebP EXIF Chunk',
      category: 'exif',
      bytes: payload.length + 8,
      preview: 'Camera, GPS, device, and software EXIF tags',
    };
  }
  if (fourcc === 'XMP ') {
    const tags = classifyXmlOrTextPayload(decoded);
    return {
      label: 'WebP XMP Chunk',
      category: tags.length > 0 ? 'ai' : 'metadata',
      bytes: payload.length + 8,
      preview: tags.length > 0 ? tags.join(', ') : summarizeText(decoded) || 'Embedded XMP metadata',
    };
  }
  return {
    label: `WebP ${fourcc.trim()} Chunk`,
    category: 'ai',
    bytes: payload.length + 8,
    preview: 'Content Credentials / ancillary metadata chunk',
  };
}

function cleanWebp(bytes) {
  if (
    bytes.length < 12 ||
    readAscii(bytes, 0, 4) !== 'RIFF' ||
    readAscii(bytes, 8, 12) !== 'WEBP'
  ) {
    throw new Error('Invalid WebP RIFF header.');
  }

  const chunks = [];
  const removedItems = [];
  const keptChunkIds = [];
  let offset = 12;

  while (offset + 8 <= bytes.length) {
    const fourcc = readAscii(bytes, offset, offset + 4);
    const size = readUint32LE(bytes, offset + 4);
    const paddedSize = size + (size & 1);
    const chunkEnd = offset + 8 + paddedSize;

    if (offset + 8 + size > bytes.length) {
      throw new Error(`Truncated WebP chunk "${fourcc}".`);
    }

    // Copy chunk bytes (ensuring even padding if input omitted trailing pad on last chunk)
    const payload = bytes.subarray(offset + 8, offset + 8 + size);
    if (WEBP_STRIP_CHUNKS.has(fourcc)) {
      removedItems.push(describeWebpRemovedChunk(fourcc, payload));
    } else {
      const chunkBuf = new Uint8Array(8 + paddedSize);
      chunkBuf.set(bytes.subarray(offset, offset + 8), 0);
      chunkBuf.set(payload, 8);
      chunks.push({ fourcc, buf: chunkBuf });
      keptChunkIds.push(fourcc.trim());
    }

    offset = Math.min(chunkEnd, bytes.length);
  }

  // Update VP8X flags if present (clear EXIF=0x08 and XMP=0x04 bits)
  const vp8xIndex = chunks.findIndex((c) => c.fourcc === 'VP8X');
  if (vp8xIndex !== -1) {
    const vp8x = chunks[vp8xIndex].buf;
    if (vp8x.length >= 18) {
      // Flags are at payload byte 0 (chunk byte 8), clear XMP (0x04) and EXIF (0x08)
      const updatedFlags = vp8x[8] & ~0x0c;
      vp8x[8] = updatedFlags;

      // If no extended features remain (no ICCP/ALPH/ANIM) and simple VP8/VP8L exists,
      // drop VP8X so the output is a clean Simple WebP container.
      const hasSimpleBitstream = chunks.some((c) => c.fourcc === 'VP8 ' || c.fourcc === 'VP8L');
      if (updatedFlags === 0 && hasSimpleBitstream && chunks.length === 2) {
        chunks.splice(vp8xIndex, 1);
      }
    }
  }

  const body = concatUint8Arrays(chunks.map((c) => c.buf));
  const cleanedBytes = new Uint8Array(12 + body.length);
  cleanedBytes.set(textEncoder.encode('RIFF'), 0);
  writeUint32LE(cleanedBytes, 4, 4 + body.length);
  cleanedBytes.set(textEncoder.encode('WEBP'), 8);
  cleanedBytes.set(body, 12);

  return {
    cleanedBytes,
    format: 'webp',
    removedItems,
    keptSummary: `Preserved WebP bitstream (${[...new Set(keptChunkIds)].join(', ')})`,
    warnings: [],
  };
}

// --- Public API ---
export async function cleanImageBytes(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const format = detectFormat(data);
  if (!format) {
    throw new Error('Unsupported format. Please provide a valid PNG, JPEG, or WebP image.');
  }

  let result;
  if (format === 'png') {
    result = await cleanPng(data);
  } else if (format === 'jpeg') {
    result = cleanJpeg(data);
  } else {
    result = cleanWebp(data);
  }

  return {
    ...result,
    originalSize: data.length,
    cleanedSize: result.cleanedBytes.length,
    bytesRemoved: Math.max(0, data.length - result.cleanedBytes.length),
  };
}

// --- Dependency-free STORE ZIP Builder ---
export function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.name);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
    const crc = crc32(data);

    // Local file header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    writeUint32LE(localHeader, 0, 0x04034b50);
    writeUint16LE(localHeader, 4, 20); // version needed
    writeUint16LE(localHeader, 6, 0x0800); // UTF-8 flag
    writeUint16LE(localHeader, 8, 0); // STORE (no compression -> instant & lossless)
    writeUint16LE(localHeader, 10, 0); // mod time (stripped for privacy)
    writeUint16LE(localHeader, 12, 0x21); // mod date (1980-01-01)
    writeUint32LE(localHeader, 14, crc);
    writeUint32LE(localHeader, 18, data.length);
    writeUint32LE(localHeader, 22, data.length);
    writeUint16LE(localHeader, 26, nameBytes.length);
    writeUint16LE(localHeader, 28, 0);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    // Central directory header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    writeUint32LE(centralHeader, 0, 0x02014b50);
    writeUint16LE(centralHeader, 4, 20);
    writeUint16LE(centralHeader, 6, 20);
    writeUint16LE(centralHeader, 8, 0x0800);
    writeUint16LE(centralHeader, 10, 0);
    writeUint16LE(centralHeader, 12, 0);
    writeUint16LE(centralHeader, 14, 0x21);
    writeUint32LE(centralHeader, 16, crc);
    writeUint32LE(centralHeader, 20, data.length);
    writeUint32LE(centralHeader, 24, data.length);
    writeUint16LE(centralHeader, 28, nameBytes.length);
    writeUint16LE(centralHeader, 30, 0);
    writeUint16LE(centralHeader, 32, 0);
    writeUint16LE(centralHeader, 34, 0);
    writeUint16LE(centralHeader, 36, 0);
    writeUint32LE(centralHeader, 38, 0);
    writeUint32LE(centralHeader, 42, offset);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  writeUint32LE(eocd, 0, 0x06054b50);
  writeUint16LE(eocd, 4, 0);
  writeUint16LE(eocd, 6, 0);
  writeUint16LE(eocd, 8, entries.length);
  writeUint16LE(eocd, 10, entries.length);
  writeUint32LE(eocd, 12, centralSize);
  writeUint32LE(eocd, 16, offset);
  writeUint16LE(eocd, 20, 0);

  return concatUint8Arrays([...localParts, ...centralParts, eocd]);
}
