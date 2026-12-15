import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const UPLOAD_DIR = path.resolve(backendRoot, process.env.UPLOAD_DIR || 'uploads');

export function ensureUploadDir() {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  return UPLOAD_DIR;
}

export function resolveStoredFile(storedName) {
  if (!storedName) return null;
  const full = path.resolve(UPLOAD_DIR, path.basename(storedName));
  if (!full.startsWith(UPLOAD_DIR)) {
    const error = new Error('Invalid recording path.');
    error.status = 400;
    error.expose = true;
    throw error;
  }
  return full;
}
