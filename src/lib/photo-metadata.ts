import { errorFields, log } from "./log";
/**
 * Removes location, camera details and comments from a photo.
 * Returns null for supported JPEG, PNG, or WebP inputs that cannot be parsed and stripped.
 * Other types are returned unchanged.
 */
export function stripPhotoMetadata(input: ArrayBuffer, type: string): ArrayBuffer | null {
  const parser =
    type === "image/jpeg" || type === "image/jpg"
      ? jpeg
      : type === "image/png"
        ? png
        : type === "image/webp"
          ? webp
          : null;
  if (!parser) return input;
  const bytes = new Uint8Array(input);
  try {
    const parts = parser(bytes);
    if (!parts) {
      log.error("failed_to_strip_photo_metadata_malformed_image", { type, byteLength: input.byteLength });
      return null;
    }
    return join(parts);
  } catch (err) {
    log.error("failed_to_strip_photo_metadata", { type, byteLength: input.byteLength, ...errorFields(err) });
    return null;
  }
}

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function join(parts: Uint8Array[]): ArrayBuffer {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out.buffer;
}

function jpeg(bytes: Uint8Array): Uint8Array[] | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  const data = view(bytes);
  let at = 2;
  let turned = false;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Phones can add more pictures after the end, with details of their own.
    if (marker === 0xd9) return [...parts, bytes.subarray(at, at + 2)];
    const length = data.getUint16(at + 2);
    let end = at + 2 + length;
    if (length < 2 || end > bytes.length) return null;
    const segment = bytes.subarray(at, end);
    if (marker === 0xe1) {
      const orientation = ascii(bytes, at + 4, 6) === "Exif\0\0" ? readOrientation(bytes.subarray(at + 10, end)) : 1;
      if (orientation > 1 && !turned) {
        parts.push(orientationSegment(orientation));
        turned = true;
      }
    } else if (marker === 0xda) {
      while (
        end < bytes.length &&
        !(bytes[end] === 0xff && bytes[end + 1] !== 0 && !(bytes[end + 1] >= 0xd0 && bytes[end + 1] <= 0xd7))
      )
        end++;
      parts.push(bytes.subarray(at, end));
    } else if (keepsJpegSegment(marker, segment)) {
      parts.push(segment);
    }
    at = end;
  }
  return parts;
}

/** Keeps what decoding needs: JFIF, color profiles and Adobe's color flag, but no other app data or comments. */
const keepsJpegSegment = (marker: number, segment: Uint8Array) =>
  marker === 0xe0 ||
  marker === 0xee ||
  (marker === 0xe2 ? ascii(segment, 4, 11) === "ICC_PROFILE" : (marker < 0xe0 || marker > 0xef) && marker !== 0xfe);

function readOrientation(tiff: Uint8Array): number {
  try {
    const data = view(tiff);
    const little = ascii(tiff, 0, 2) === "II";
    const ifd = data.getUint32(4, little);
    for (let i = 0; i < data.getUint16(ifd, little); i++) {
      const entry = ifd + 2 + i * 12;
      if (data.getUint16(entry, little) === 0x0112) {
        const value = data.getUint16(entry + 8, little);
        return value >= 1 && value <= 8 ? value : 1;
      }
    }
  } catch {
    // Unreadable details can't say which way is up.
  }
  return 1;
}

/** An Exif block with nothing but which way is up. */
const orientationSegment = (orientation: number) =>
  // prettier-ignore
  new Uint8Array([
    0xff,
    0xe1,
    0,
    34,
    0x45,
    0x78,
    0x69,
    0x66,
    0,
    0,
    0x4d,
    0x4d,
    0,
    42,
    0,
    0,
    0,
    8,
    0,
    1,
    0x01,
    0x12,
    0,
    3,
    0,
    0,
    0,
    1,
    0,
    orientation,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);

const PNG_DETAILS = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);

function png(bytes: Uint8Array): Uint8Array[] | null {
  if (ascii(bytes, 0, 8) !== "\x89PNG\r\n\x1a\n") return null;
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  const data = view(bytes);
  for (let at = 8; at < bytes.length; ) {
    const end = at + 12 + data.getUint32(at);
    if (end > bytes.length) return null;
    const type = ascii(bytes, at + 4, 4);
    if (!PNG_DETAILS.has(type)) parts.push(bytes.subarray(at, end));
    if (type === "IEND") break;
    at = end;
  }
  return parts;
}

function webp(bytes: Uint8Array): Uint8Array[] | null {
  if (ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") return null;
  const data = view(bytes);
  const header = bytes.slice(0, 12);
  const parts: Uint8Array[] = [header];
  const total = Math.min(bytes.length, 8 + data.getUint32(4, true));
  for (let at = 12; at < total; ) {
    const size = data.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    if (at + 8 + size > bytes.length) return null;
    const type = ascii(bytes, at, 4);
    if (type === "VP8X") {
      const chunk = bytes.slice(at, end);
      chunk[8] &= ~0x0c; // no Exif, no XMP
      parts.push(chunk);
    } else if (type !== "EXIF" && type !== "XMP ") {
      parts.push(bytes.subarray(at, end));
    }
    at = end;
  }
  view(header).setUint32(4, parts.reduce((n, p) => n + p.byteLength, 0) - 8, true);
  return parts;
}
