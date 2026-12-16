import fs from 'fs/promises';
import path from 'path';
import multer from 'multer';
import { randomUUID } from 'crypto';
import { fileTypeFromFile } from 'file-type';
import { ensureUploadDir } from '../config/paths.js';
import { httpError } from '../utils/httpError.js';

export const ALLOWED_MEDIA_EXTENSIONS = new Set([
  '.mp3',
  '.wav',
  '.mp4',
  '.m4a',
  '.webm',
  '.ogg',
  '.flac',
  '.aac',
]);

const ALLOWED_DETECTED_MIMES = new Set([
  'audio/mpeg',
  'audio/mpeg3',
  'audio/x-mpeg-3',
  'audio/wav',
  'audio/x-wav',
  'audio/vnd.wave',
  'video/mp4',
  'video/quicktime',
  'application/mp4',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'video/webm',
  'video/x-matroska',
  'audio/webm',
  'audio/ogg',
  'video/ogg',
  'application/ogg',
  'audio/flac',
  'audio/x-flac',
  'audio/aac',
  'audio/x-aac',
  'audio/x-hx-aac-adts',
]);

const storage = multer.diskStorage({
  destination(req, file, cb) {
    cb(null, ensureUploadDir());
  },
  filename(req, file, cb) {
    const extension = path.extname(file.originalname || '').toLowerCase();
    cb(null, `${randomUUID()}${extension}`);
  },
});

function fileFilter(req, file, cb) {
  const extension = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED_MEDIA_EXTENSIONS.has(extension)) {
    cb(
      httpError(
        400,
        'Unsupported media format. Upload WAV, MP3, MP4, M4A, WebM, OGG, FLAC, or AAC.',
      ),
    );
    return;
  }
  cb(null, true);
}

export const COMPRESSION_THRESHOLD_MB = Number(process.env.MAX_UPLOAD_MB) || 100;
export const COMPRESSION_THRESHOLD_BYTES = COMPRESSION_THRESHOLD_MB * 1024 * 1024;
export const MAX_RAW_UPLOAD_MB = Math.max(
  COMPRESSION_THRESHOLD_MB,
  Number(process.env.MAX_RAW_UPLOAD_MB) || 1024,
);

export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_RAW_UPLOAD_MB * 1024 * 1024,
  },
});

export async function validateUploadedMediaContent(filePath, originalFilename) {
  const stats = await fs.stat(filePath).catch(() => null);
  if (!stats || stats.size <= 0) {
    throw httpError(400, 'The uploaded recording is empty.');
  }

  const detected = await fileTypeFromFile(filePath).catch(() => null);
  const ext = path.extname(originalFilename || '').toLowerCase();

  // Reject clear container spoofing (e.g. executable/text/html/png renamed to .mp3/.mp4)
  if (detected && !ALLOWED_DETECTED_MIMES.has(detected.mime)) {
    throw httpError(
      400,
      `File content (${detected.mime}) does not match an accepted audio or video format.`,
    );
  }

  if (!detected && ext !== '.aac') {
    // Raw ADTS AAC streams sometimes lack a container header; other formats should have magic bytes.
    const head = await fs.open(filePath, 'r');
    try {
      const buf = Buffer.alloc(16);
      await head.read(buf, 0, 16, 0);
      const isTextLike = buf.every((b) => b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126));
      if (isTextLike) {
        throw httpError(400, 'The uploaded file appears to be plain text rather than valid media.');
      }
    } finally {
      await head.close();
    }
  }

  return {
    sizeBytes: stats.size,
    mimeType: detected?.mime || null,
  };
}

export function sourceTypeFor(filename) {
  const extension = path.extname(filename || '').toLowerCase();
  if (extension === '.mp4' || extension === '.webm') return 'video';
  if (ALLOWED_MEDIA_EXTENSIONS.has(extension)) return 'audio';
  return 'text';
}
