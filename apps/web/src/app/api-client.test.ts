import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { fetchJson } from './api-client.js';
import { ApiError } from './api-error.js';

const schema = z.object({ value: z.number() });

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('fetchJson', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the body once it matches the schema', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(200, { value: 7 })),
    );

    await expect(fetchJson('/api/v1/example', schema)).resolves.toEqual({
      value: 7,
    });
  });

  it('sends the session cookie with every request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(200, { value: 1 })),
    );

    await fetchJson('/api/v1/example', schema);

    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/example',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
  });

  it('passes extra request options through', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(200, { value: 1 })),
    );

    await fetchJson('/api/v1/example', schema, { method: 'POST' });

    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/example',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('raises the server code and status for an error answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(403, {
          error: { code: 'http.forbidden', message: 'Not allowed' },
        }),
      ),
    );

    const error = await fetchJson('/api/v1/example', schema).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      code: 'http.forbidden',
      message: 'Not allowed',
      status: 403,
    });
  });

  it('reports a failing answer that is not an error envelope as an unexpected server error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(500, { oops: true })),
    );

    const error = await fetchJson('/api/v1/example', schema).catch(
      (e: unknown) => e,
    );

    expect(error).toMatchObject({ code: 'internal.unexpected', status: 500 });
  });

  it('rejects a successful answer whose body does not match the schema', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(200, { value: 'seven' })),
    );

    const error = await fetchJson('/api/v1/example', schema).catch(
      (e: unknown) => e,
    );

    expect(error).toMatchObject({ code: 'response.invalid', status: 200 });
  });

  it('reports a server that cannot be reached at all', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
    );

    const error = await fetchJson('/api/v1/example', schema).catch(
      (e: unknown) => e,
    );

    expect(error).toMatchObject({ code: 'network.unreachable', status: 0 });
  });
});
