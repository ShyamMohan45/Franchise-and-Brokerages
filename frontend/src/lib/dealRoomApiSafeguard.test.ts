import assert from 'node:assert/strict';
import { api, ApiRequestError, parseSafeJsonResponse } from './api';

async function run() {
  // 1. JSON success
  const okRes = new Response(JSON.stringify({ success: true, data: { ndaSigned: true } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  const okParsed = await parseSafeJsonResponse<{ ndaSigned: boolean }>(okRes);
  assert.equal(okParsed.success, true);
  assert.equal(okParsed.data?.ndaSigned, true);

  // 2. HTML 502/503/504 gateway error must never throw Unexpected token '<' or expose HTML
  for (const status of [502, 503, 504]) {
    const htmlRes = new Response('<!DOCTYPE html><html><body>502 Bad Gateway</body></html>', {
      status,
      headers: { 'Content-Type': 'text/html' },
    });
    const parsed = await parseSafeJsonResponse(htmlRes);
    assert.equal(parsed.success, false);
    assert.ok(parsed.message?.includes(`HTTP ${status}`));
    assert.ok(!parsed.message?.includes('<!DOCTYPE'));
    assert.ok(!parsed.message?.includes('<html>'));
  }

  // 3. 401 / 403 / 404 HTML & JSON handling
  const html404 = await parseSafeJsonResponse(
    new Response('<!DOCTYPE html><html>Not Found</html>', { status: 404 })
  );
  assert.equal(html404.success, false);
  assert.ok(html404.message?.includes('404'));

  const html401 = await parseSafeJsonResponse(
    new Response('<!DOCTYPE html><html>Unauthorized</html>', { status: 401 })
  );
  assert.equal(html401.success, false);
  assert.ok(html401.message?.toLowerCase().includes('session'));

  // 4. Empty & malformed JSON responses
  const empty500 = await parseSafeJsonResponse(new Response('', { status: 500 }));
  assert.equal(empty500.success, false);
  assert.ok(empty500.message?.includes('500'));

  const malformed = await parseSafeJsonResponse(new Response('{bad-json', { status: 400 }));
  assert.equal(malformed.success, false);
  assert.ok(malformed.message?.includes('400'));

  // 5. ApiClient preserves status & code on 403 NDA_REQUIRED and handles FormData without forcing Content-Type
  const originalFetch = globalThis.fetch;
  try {
    let capturedHeaders: any = null;
    globalThis.fetch = (async (_url: any, init?: RequestInit) => {
      capturedHeaders = init?.headers;
      return new Response(
        JSON.stringify({ success: false, code: 'NDA_REQUIRED', message: 'NDA required' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    await assert.rejects(
      () => api.get('/deal-rooms/123/documents'),
      (err: any) =>
        err instanceof ApiRequestError &&
        err.status === 403 &&
        err.code === 'NDA_REQUIRED'
    );

    const fd = new FormData();
    fd.append('title', 'Test');
    globalThis.fetch = (async (_url: any, init?: RequestInit) => {
      capturedHeaders = init?.headers;
      return new Response(JSON.stringify({ success: true, data: { _id: 'doc1' } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as any;

    const upRes = await api.upload('/deal-rooms/123/documents', fd);
    assert.equal(upRes.success, true);
    assert.equal(capturedHeaders?.['Content-Type'], undefined);

    // 6. fetchBlob rejects cleanly with user-friendly message on HTML 502 error and HTTP 200 HTML response
    globalThis.fetch = (async () =>
      new Response('<!DOCTYPE html><html>Bad Gateway</html>', { status: 502 })) as any;
    await assert.rejects(
      () => api.fetchBlob('/deal-rooms/123/documents/d1/download'),
      (err: any) =>
        err instanceof ApiRequestError &&
        err.status === 502 &&
        !String(err.message).includes('<!DOCTYPE')
    );

    globalThis.fetch = (async () =>
      new Response('<!DOCTYPE html><html>Login Page</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })) as any;
    await assert.rejects(
      () => api.fetchBlob('/deal-rooms/123/documents/d1/download'),
      (err: any) =>
        err instanceof ApiRequestError &&
        err.code === 'UNEXPECTED_HTML_RESPONSE' &&
        !String(err.message).includes('<!DOCTYPE')
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log('[PhaseC4B3FrontendSafeguard] ALL 6 ASSERTIONS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
