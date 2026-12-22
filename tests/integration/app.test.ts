import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

const app = createApp();
const ALLOWED_ORIGIN = 'http://localhost:3000';

describe('Express application foundation', () => {
  it('returns plain JSON liveness and request ids', async () => {
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.body).toEqual({ status: 'ok', uptime: expect.any(Number) });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('echoes a bounded, format-valid inbound request id and replaces invalid ones', async () => {
    const accepted = await request(app).get('/health').set('X-Request-Id', 'client_req:123');
    expect(accepted.headers['x-request-id']).toBe('client_req:123');

    const rejected = await request(app)
      .get('/health')
      .set('X-Request-Id', 'invalid id with spaces');
    expect(rejected.headers['x-request-id']).not.toBe('invalid id with spaces');
    expect(rejected.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('returns the canonical success envelope for the API root', async () => {
    const res = await request(app).get('/api/v1');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { name: 'Bechedaw API', version: 'v1' },
    });
  });

  it('routes unknown endpoints through the central error handler with top-level requestId', async () => {
    const res = await request(app).get('/api/v1/unknown').set('X-Request-Id', 'missing-route-id');

    expect(res.status).toBe(404);
    expect(res.headers['x-request-id']).toBe('missing-route-id');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Route not found' },
      requestId: 'missing-route-id',
    });
  });

  it('allows only configured origins and sends strict CORS headers', async () => {
    const allowed = await request(app).get('/health').set('Origin', ALLOWED_ORIGIN);
    expect(allowed.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(allowed.headers['access-control-allow-credentials']).toBeUndefined();

    const denied = await request(app).get('/health').set('Origin', 'https://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();

    const preflight = await request(app)
      .options('/api/v1')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'Authorization, Content-Type, X-Request-Id');

    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(preflight.headers['access-control-allow-credentials']).toBeUndefined();
    const allowedHeaders = String(preflight.headers['access-control-allow-headers']).toLowerCase();
    expect(allowedHeaders).toContain('authorization');
    expect(allowedHeaders).toContain('content-type');
    expect(allowedHeaders).toContain('x-request-id');
    const allowedMethods = String(preflight.headers['access-control-allow-methods']);
    expect(allowedMethods).toContain('PATCH');
    expect(allowedMethods).toContain('DELETE');
    expect(allowedMethods).not.toContain('PUT');
  });

  it('maps malformed JSON to 400 BAD_REQUEST with the request id intact', async () => {
    const res = await request(app)
      .post('/api/v1')
      .set('Content-Type', 'application/json')
      .set('X-Request-Id', 'malformed-json-id')
      .send('{"broken":');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'BAD_REQUEST', message: 'Malformed request body' },
      requestId: 'malformed-json-id',
    });
    expect(JSON.stringify(res.body)).not.toContain('at JSON.parse');
  });

  it('maps oversized payloads to 413 PAYLOAD_TOO_LARGE', async () => {
    const oversized = JSON.stringify({ data: 'a'.repeat(1024 * 1024 + 100) });
    const res = await request(app)
      .post('/api/v1')
      .set('Content-Type', 'application/json')
      .set('X-Request-Id', 'oversized-body-id')
      .send(oversized);

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request payload is too large' },
      requestId: 'oversized-body-id',
    });
  });

  it('accepts URL-encoded bodies through the parser before routing', async () => {
    const res = await request(app)
      .post('/api/v1/unknown')
      .type('form')
      .send({ title: 'Desk lamp' });

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('reports readiness 503 plain JSON when the database is not connected', async () => {
    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'not_ready', checks: { db: 'unavailable' } });
  });
});
