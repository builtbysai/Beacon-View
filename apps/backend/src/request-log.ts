import type { FastifyRequest } from 'fastify';

// Capabilities may appear in URL paths or query strings. Never serialize the
// raw request URL, authorization headers, cookies, or body.
export function serializeRequestForLog(
  request: Pick<FastifyRequest, 'method'>,
) {
  return { method: request.method };
}
