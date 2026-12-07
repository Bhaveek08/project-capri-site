"use strict";

const fs = require("fs");
const path = require("path");
const { randomId } = require("./crypto");

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

function detectRasterType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: "png", mime: "image/png" };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }

  // GIF87a / GIF89a
  const head6 = buf.subarray(0, 6).toString("ascii");
  if (head6 === "GIF87a" || head6 === "GIF89a") {
    return { ext: "gif", mime: "image/gif" };
  }

  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { ext: "webp", mime: "image/webp" };
  }

  return null;
}

// Reject HTML/SVG/XML polyglots embedded inside header bytes
function containsMarkupPolyglot(buf) {
  const sample = buf.subarray(0, Math.min(buf.length, 512)).toString("latin1").toLowerCase();
  return (
    sample.includes("<svg") ||
    sample.includes("<?xml") ||
    sample.includes("<!doctype") ||
    sample.includes("<html") ||
    sample.includes("<script")
  );
}

// Strip EXIF/APP/COM metadata segments from JPEG
function stripJpegMetadata(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return buf;
  const out = [buf.subarray(0, 2)]; // SOI
  let pos = 2;

  while (pos + 1 < buf.length) {
    if (buf[pos] !== 0xff) break;
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) break;
    const marker = buf[pos];
    pos++;

    // EOI or SOS (scan data runs until EOI)
    if (marker === 0xd9) {
      out.push(Buffer.from([0xff, 0xd9]));
      break;
    }
    if (marker === 0xda) {
      out.push(Buffer.from([0xff, 0xda]));
      out.push(buf.subarray(pos));
      break;
    }
    // Standalone markers (RST0..7, TEM)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(Buffer.from([0xff, marker]));
      continue;
    }
    if (pos + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(pos);
    if (segLen < 2 || pos + segLen > buf.length) break;

    // Drop APP1..APP15 (EXIF/XMP/IPTC) except APP0 (JFIF) and drop COM (0xFE)
    const drop = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!drop) {
      out.push(Buffer.from([0xff, marker]));
      out.push(buf.subarray(pos, pos + segLen));
    }
    pos += segLen;
  }

  return Buffer.concat(out);
}

// Strip ancillary text/EXIF chunks from PNG (keep critical + safe visual chunks)
function stripPngMetadata(buf) {
  if (buf.length < 24) return buf;
  const KEEP_ANCILLARY = new Set(["tRNS", "gAMA", "cHRM", "sRGB", "pHYs", "acTL", "fcTL", "fdAT"]);
  const out = [buf.subarray(0, 8)]; // signature
  let pos = 8;

  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString("ascii");
    const total = 12 + len;
    if (len > buf.length || pos + total > buf.length) break;

    const isCritical = type.charCodeAt(0) >= 65 && type.charCodeAt(0) <= 90;
    if (isCritical || KEEP_ANCILLARY.has(type)) {
      out.push(buf.subarray(pos, pos + total));
    }
    pos += total;
    if (type === "IEND") break;
  }

  return Buffer.concat(out);
}

function validateAndCleanImage(base64Data) {
  if (typeof base64Data !== "string" || base64Data.length === 0) {
    throw new Error("Missing image data");
  }
  const cleanB64 = base64Data.replace(/^data:[^;]+;base64,/, "");
  if (cleanB64.length > MAX_UPLOAD_BYTES * 1.4) {
    throw new Error("Image exceeds 2MB limit");
  }
  const rawBuf = Buffer.from(cleanB64, "base64");
  if (rawBuf.length < 16 || rawBuf.length > MAX_UPLOAD_BYTES) {
    throw new Error("Invalid image size");
  }
  if (containsMarkupPolyglot(rawBuf)) {
    throw new Error("Rejected SVG/XML/HTML markup payload");
  }

  const detected = detectRasterType(rawBuf);
  if (!detected) {
    throw new Error("Unsupported image format (PNG, JPEG, WEBP, GIF only)");
  }

  let cleaned = rawBuf;
  if (detected.ext === "jpg") cleaned = stripJpegMetadata(rawBuf);
  else if (detected.ext === "png") cleaned = stripPngMetadata(rawBuf);

  return {
    buffer: cleaned,
    ext: detected.ext,
    mime: detected.mime,
    filename: randomId() + "." + detected.ext,
  };
}

function saveUpload(uploadDir, fileObj) {
  if (!uploadDir) return null;
  fs.mkdirSync(uploadDir, { recursive: true });
  const target = path.resolve(uploadDir, fileObj.filename);
  if (!target.startsWith(path.resolve(uploadDir) + path.sep)) {
    throw new Error("Invalid upload path");
  }
  fs.writeFileSync(target, fileObj.buffer);
  return "/uploads/" + fileObj.filename;
}

module.exports = {
  MAX_UPLOAD_BYTES,
  detectRasterType,
  stripJpegMetadata,
  stripPngMetadata,
  validateAndCleanImage,
  saveUpload,
};
