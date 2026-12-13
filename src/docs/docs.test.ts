import SwaggerParser from '@apidevtools/swagger-parser';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../app.js';
import { ErrorCode } from '../lib/http/errors.js';
import { openApiDocument } from './openapi.js';

vi.mock('../lib/logger.js', () => import('../test/logger-mock.js'));

describe('API docs', () => {
  const app = createApp({ apiDocs: true });

  it('the generated spec is valid OpenAPI 3.1', async () => {
    await expect(
      SwaggerParser.validate(structuredClone(openApiDocument()) as never),
    ).resolves.toBeDefined();
  });

  it('documents the health endpoint and the standard error shape', () => {
    const doc = openApiDocument();
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.version).toBe('0.1.0');
    expect(doc.paths?.['/api/v1/health']?.get?.responses).toHaveProperty('200');
    expect(doc.paths?.['/api/v1/health']?.get?.responses).toHaveProperty('503');
    const codes = (doc.components?.schemas?.ErrorCode as { enum?: string[] }).enum;
    expect(codes?.sort()).toEqual(Object.values(ErrorCode).sort());
  });

  it('GET /api/docs/openapi.json serves the spec', async () => {
    const res = await request(app).get('/api/docs/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.info.title).toBe('AR Mart API');
  });

  it('GET /api/docs/ serves Swagger UI', async () => {
    const res = await request(app).get('/api/docs/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('swagger-ui');
  });

  it('can be turned off with API_DOCS=false', async () => {
    const res = await request(createApp({ apiDocs: false })).get('/api/docs/openapi.json');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
