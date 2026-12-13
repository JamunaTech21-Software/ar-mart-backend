import { copyFile, mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { config } from '../../../config/env.js';

/**
 * Sample images live in the repo (src/db/seed/sample-images/<folder>/<file>) and are copied into
 * UPLOAD_DIR as <folder>/sample/<file>, so they are served like uploaded images:
 * {PUBLIC_URL}/uploads/products/sample/chili-powder.jpg
 * Product photos are taken from the client's design PDF; other products use labelled placeholders.
 */
const SOURCE_DIR = path.resolve('src/db/seed/sample-images');

/** Upload path for a sample image: sampleImage('products', 'chili-powder.jpg') → products/sample/chili-powder.jpg */
export const sampleImage = (folder: 'products' | 'banners' | 'categories', file: string): string =>
  `${folder}/sample/${file}`;

/** Copies sample images that are not in UPLOAD_DIR yet. Returns how many were copied. */
export async function copySampleImages(): Promise<number> {
  let copied = 0;
  for (const folder of await readdir(SOURCE_DIR)) {
    const files = await readdir(path.join(SOURCE_DIR, folder));
    const targetDir = path.join(config.uploads.dir, folder, 'sample');
    await mkdir(targetDir, { recursive: true });
    for (const file of files) {
      const target = path.join(targetDir, file);
      const exists = await stat(target).then(
        () => true,
        () => false,
      );
      if (!exists) {
        await copyFile(path.join(SOURCE_DIR, folder, file), target);
        copied++;
      }
    }
  }
  return copied;
}
