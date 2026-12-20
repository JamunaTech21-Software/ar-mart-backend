import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { config } from '../../config/env.js';
import { gif, jpg, png, svg, text, webp } from '../../test/images.js';
import { staffCookie } from '../../test/staff-login.js';
import { detectImageType } from './image-type.js';
import { deleteFile, saveImage } from './storage.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));

const app = createApp();
const root = config.uploads.dir;
let cookie = '';
const upload = (folder = 'products') =>
  request(app).post(`/api/v1/uploads/images?folder=${folder}`).set('Cookie', cookie);

beforeAll(async () => {
  cookie = await staffCookie();
  await rm(root, { recursive: true, force: true });
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('detectImageType', () => {
  it('recognises JPG, PNG and WebP from their bytes', () => {
    expect(detectImageType(jpg())).toBe('jpg');
    expect(detectImageType(png())).toBe('png');
    expect(detectImageType(webp())).toBe('webp');
  });
  it('rejects GIF, SVG, text and empty files', () => {
    expect(detectImageType(gif())).toBeNull();
    expect(detectImageType(svg())).toBeNull();
    expect(detectImageType(text())).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });
});

describe('POST /api/v1/uploads/images', () => {
  it('stores an image and returns its path and public URL (201)', async () => {
    const res = await upload().attach('files', png(), 'chili.png');
    expect(res.status).toBe(201);
    const file = res.body.data[0] as { path: string; url: string };
    const now = new Date();
    const month = `${String(now.getUTCFullYear())}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    expect(file.path).toMatch(new RegExp(`^products/${month}/[0-9a-f-]{36}\\.png$`));
    expect(file.url).toBe(`http://localhost:4100/uploads/${file.path}`);
    expect(file).toMatchObject({ mimeType: 'image/png', size: png().length });
    expect(readFileSync(path.join(root, file.path))).toEqual(png());
  });

  it('serves the stored file at /uploads with long-lived cache headers', async () => {
    const res = await upload('banners').attach('files', jpg(), 'hero.jpg');
    const rel = String(res.body.data[0].path);
    const served = await request(app).get(`/uploads/${rel}`);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('image/jpeg');
    expect(served.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(served.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(Buffer.from(served.body as Buffer)).toEqual(jpg());
  });

  it('accepts several files at once, in order', async () => {
    const res = await upload()
      .attach('files', jpg(), 'a.jpg')
      .attach('files', png(), 'b.png')
      .attach('files', webp(), 'c.webp');
    expect(res.status).toBe(201);
    expect(res.body.data.map((f: { mimeType: string }) => f.mimeType)).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
  });

  it('uses the real content type, not the file name (a PNG named .jpg is stored as .png)', async () => {
    const res = await upload().attach('files', png(), {
      filename: 'photo.jpg',
      contentType: 'image/jpeg',
    });
    expect(res.body.data[0].path).toMatch(/\.png$/);
  });

  it.each([
    ['a text file named .jpg', text(), 'fake.jpg'],
    ['a GIF', gif(), 'anim.gif'],
    ['an SVG (can carry scripts)', svg(), 'logo.svg'],
  ])('rejects %s with 415 UNSUPPORTED_MEDIA_TYPE', async (_name, data, filename) => {
    const res = await upload().attach('files', data, { filename, contentType: 'image/jpeg' });
    expect(res.status).toBe(415);
    expect(res.body.error).toEqual({
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Only JPG, PNG and WebP images are allowed',
    });
  });

  it('rejects a file over MAX_UPLOAD_MB with 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await upload().attach('files', png(config.uploads.maxBytes), 'huge.png');
    expect(res.status).toBe(413);
    expect(res.body.error).toEqual({
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Each file must be 1 MB or smaller',
    });
  });

  it('accepts a file exactly at the limit', async () => {
    const data = png(config.uploads.maxBytes - 8);
    expect(data.length).toBe(config.uploads.maxBytes);
    const res = await upload().attach('files', data, 'exact.png');
    expect(res.status).toBe(201);
  });

  it('rejects more than 10 files', async () => {
    let req = upload();
    for (let i = 0; i < 11; i++) req = req.attach('files', png(), `p${String(i)}.png`);
    const res = await req;
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a request without files', async () => {
    const res = await upload().field('note', 'nothing attached');
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([
      { location: 'body', path: 'files', message: 'Choose at least one image' },
    ]);
  });

  it('rejects files sent in the wrong field', async () => {
    const res = await upload().attach('image', png(), 'p.png');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects an unknown or missing folder', async () => {
    const bad = await upload('../../etc').attach('files', png(), 'p.png');
    expect(bad.status).toBe(400);
    expect(bad.body.error.details[0]).toMatchObject({ location: 'query', path: 'folder' });
    const missing = await request(app)
      .post('/api/v1/uploads/images')
      .set('Cookie', cookie)
      .attach('files', png(), 'p.png');
    expect(missing.status).toBe(400);
  });

  it('a rejected batch stores nothing from a bad file', async () => {
    const before = existsSync(root) ? readdirCount(root) : 0;
    await upload().attach('files', text(), 'bad.jpg');
    expect(existsSync(root) ? readdirCount(root) : 0).toBe(before);
  });
});

describe('GET /uploads', () => {
  it('missing file -> standard JSON 404', async () => {
    const res = await request(app).get('/uploads/products/2026/12/missing.png');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('cannot escape the upload folder', async () => {
    for (const url of [
      '/uploads/../package.json',
      '/uploads/%2e%2e/package.json',
      '/uploads/..%2fpackage.json',
    ]) {
      const res = await request(app).get(url);
      expect(res.status).toBe(404);
      expect(res.text).not.toContain('ar-mart-backend');
    }
  });

  it('does not serve hidden files', async () => {
    await writeFile(path.join(root, '.secret'), 'x');
    const res = await request(app).get('/uploads/.secret');
    expect(res.status).toBe(404);
  });
});

describe('storage service', () => {
  it('deleteFile removes a stored file and ignores missing ones', async () => {
    const stored = await saveImage(png(), 'categories');
    expect(existsSync(path.join(root, stored.path))).toBe(true);
    await deleteFile(stored.path);
    expect(existsSync(path.join(root, stored.path))).toBe(false);
    await expect(deleteFile(stored.path)).resolves.toBeUndefined();
  });

  it('deleteFile refuses paths outside the upload folder', async () => {
    await expect(deleteFile('../package.json')).rejects.toMatchObject({ status: 400 });
    expect(existsSync('package.json')).toBe(true);
  });
});

function readdirCount(dir: string): number {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .length;
}
