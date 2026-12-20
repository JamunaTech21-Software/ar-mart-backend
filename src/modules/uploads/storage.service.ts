import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { config } from '../../config/env.js';
import { AppError, ErrorCode } from '../../lib/http/errors.js';
import { IMAGE_TYPES, detectImageType } from './image-type.js';

/** Top-level folders under UPLOAD_DIR, one per kind of content. */
export const UPLOAD_FOLDERS = ['products', 'categories', 'banners', 'content'] as const;
export type UploadFolder = (typeof UPLOAD_FOLDERS)[number];

export interface StoredFile {
  /** Path relative to UPLOAD_DIR, e.g. "products/2026/12/<uuid>.jpg". Store this in the database. */
  path: string;
  /** Full public URL, e.g. "https://api.armart.com/uploads/products/2026/12/<uuid>.jpg". */
  url: string;
  mimeType: string;
  size: number;
}

const PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;

/** MAX_UPLOAD_MB, but at most 5 MB for product images (PDF 16). */
const maxBytesFor = (folder: UploadFolder) =>
  folder === 'products'
    ? Math.min(PRODUCT_IMAGE_BYTES, config.uploads.maxBytes)
    : config.uploads.maxBytes;

/** Public URL for a stored relative path. */
export function publicUrlFor(relativePath: string): string {
  return `${config.publicUrl}/uploads/${relativePath}`;
}

/** Resolves a relative path inside UPLOAD_DIR; refuses anything that would escape it. */
function resolveInside(relativePath: string): string {
  const root = config.uploads.dir;
  const full = path.resolve(root, relativePath);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new AppError(400, ErrorCode.BAD_REQUEST, 'Invalid file path');
  }
  return full;
}

/**
 * Validates and saves one image: type from its bytes (JPG/PNG/WebP), size within MAX_UPLOAD_MB,
 * stored as <folder>/<yyyy>/<mm>/<uuid>.<ext> with a random name. Written to a temp file first
 * and renamed, so a half-written file is never served.
 */
export async function saveImage(
  data: Buffer,
  folder: UploadFolder,
  now = new Date(),
): Promise<StoredFile> {
  const maxBytes = maxBytesFor(folder);
  if (data.length > maxBytes) {
    throw new AppError(
      413,
      ErrorCode.PAYLOAD_TOO_LARGE,
      `Each file must be ${maxSizeLabel(maxBytes)} or smaller`,
    );
  }
  const ext = detectImageType(data);
  if (ext === null) {
    throw new AppError(
      415,
      ErrorCode.UNSUPPORTED_MEDIA_TYPE,
      'Only JPG, PNG and WebP images are allowed',
    );
  }

  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const relativePath = `${folder}/${yyyy}/${mm}/${randomUUID()}.${ext}`;
  const target = resolveInside(relativePath);

  await mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, data, { flag: 'wx' });
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }

  return {
    path: relativePath,
    url: publicUrlFor(relativePath),
    mimeType: IMAGE_TYPES[ext],
    size: data.length,
  };
}

export async function fileExists(relativePath: string): Promise<boolean> {
  try {
    return (await stat(resolveInside(relativePath))).isFile();
  } catch {
    return false;
  }
}

/** Deletes a stored file (e.g. when an image is replaced). Missing files are ignored. */
export async function deleteFile(relativePath: string): Promise<void> {
  await rm(resolveInside(relativePath), { force: true });
}

export function maxSizeLabel(bytes: number = config.uploads.maxBytes): string {
  const mb = bytes / (1024 * 1024);
  return `${String(Number.isInteger(mb) ? mb : mb.toFixed(1))} MB`;
}
