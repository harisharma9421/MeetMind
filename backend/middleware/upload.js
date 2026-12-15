import path from 'path';
import multer from 'multer';
import { randomUUID } from 'crypto';
import { ensureUploadDir } from '../config/paths.js';
import { httpError } from '../utils/httpError.js';

const ALLOWED = new Set(['.mp3', '.wav', '.mp4']);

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
  if (!ALLOWED.has(extension)) {
    cb(httpError(400, 'Only MP3, WAV, and MP4 files are supported.'));
    return;
  }
  cb(null, true);
}

export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: (Number(process.env.MAX_UPLOAD_MB) || 100) * 1024 * 1024,
  },
});

export function sourceTypeFor(filename) {
  const extension = path.extname(filename || '').toLowerCase();
  if (extension === '.mp4') return 'video';
  if (extension === '.mp3' || extension === '.wav') return 'audio';
  return 'text';
}
