import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { serializeRequestForLog } from '../src/request-log.js';
import { registerErrorHandling } from '../src/error-handling.js';

it('keeps capability paths and query strings out of real request logs', async () => {
  const rows: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      rows.push(String(chunk));
      done();
    },
  });
  const app = Fastify({
    logger: {
      level: 'info',
      stream,
      serializers: { req: serializeRequestForLog },
    },
  });
  registerErrorHandling(app);
  app.get('/api/shared-recordings/:token', () =>
    Promise.resolve({ ok: false }),
  );
  try {
    await app.inject({
      method: 'GET',
      url: '/api/shared-recordings/test-private-path?code=test-private-query',
    });
    await app.inject({
      method: 'GET',
      url: '/unknown/test-private-404',
    });
    const logs = rows.join('');
    expect(logs).toContain('incoming request');
    expect(logs).toContain('request completed');
    expect(logs).toContain('"method":"GET"');
    for (const token of [
      'test-private-path',
      'test-private-query',
      'test-private-404',
    ])
      expect(logs).not.toContain(token);
  } finally {
    await app.close();
  }
});
