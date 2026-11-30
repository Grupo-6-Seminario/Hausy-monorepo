import { afterEach, describe, expect, it, vi } from 'vitest';

import { POST } from './route';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('POST /api/faq', () => {
  it('forwards the question and the client address to the backend, and passes its answer back', async () => {
    const backendReply = { error: 'Probá en un minuto.', code: 'rate_limited' };
    const fetchMock = vi.fn().mockResolvedValue(Response.json(backendReply, { status: 429 }));
    vi.stubGlobal('fetch', fetchMock);
    const body = JSON.stringify({ session_id: 'faq-session', questions: ['¿Qué es Hausy?'] });

    const response = await POST(
      new Request('http://localhost/api/faq', {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.7' },
      }),
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:8080/api/faq');
    expect(init).toMatchObject({ method: 'POST', body });
    const headers = new Headers(init.headers);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get('X-Forwarded-For')).toBe('203.0.113.7');
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual(backendReply);
  });

  it('answers 502 agent_unavailable when the backend cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));

    const response = await POST(
      new Request('http://localhost/api/faq', { method: 'POST', body: '{}' }),
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      error: 'No pude responder. Probá de nuevo.',
      code: 'agent_unavailable',
    });
  });
});
