const backendURL = (process.env.HAUSY_BACKEND_URL ?? 'http://127.0.0.1:8080').replace(
  /\/$/,
  '',
);

// Same-origin seam for the landing's FAQ chat. The backend rate-limits per
// client address, so the address the proxy saw travels with the body.
export async function POST(request: Request) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  const forwardedFor = request.headers.get('X-Forwarded-For');
  if (forwardedFor) headers.set('X-Forwarded-For', forwardedFor);

  try {
    const response = await fetch(`${backendURL}/api/faq`, {
      method: 'POST',
      headers,
      body: await request.text(),
      signal: AbortSignal.timeout(30_000),
    });
    return new Response(response.body, {
      status: response.status,
      headers: { 'Content-Type': response.headers.get('Content-Type') ?? 'application/json' },
    });
  } catch {
    return Response.json(
      { error: 'No pude responder. Probá de nuevo.', code: 'agent_unavailable' },
      { status: 502 },
    );
  }
}
