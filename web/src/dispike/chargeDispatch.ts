/** Obtain a revision-bound dispatch token without a second modal after the user's Generate action. */
export function withChargeQuote(fetcher: typeof fetch, origin: string): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), origin);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const paid = ['/api/dispike/director', '/api/dispike/voice/plan'].includes(url.pathname) || /\/(?:run|extract-entities)$/.test(url.pathname) || /\/prompt\/(?:optimize|translate)$/.test(url.pathname);
    if (url.origin !== origin || method.toUpperCase() !== 'POST' || !paid) return fetcher(input, init);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : input instanceof Request ? await input.clone().json() : null;
    const response = await fetcher(new URL('/api/dispike/quote', origin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: url.pathname, body }) });
    if (!response.ok) return response;
    const quote = await response.json();
    if (typeof quote.token !== 'string' || !quote.token) return Response.json({ error: '执行校验暂时不可用，请稍后重试。' }, { status: 503 });
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('x-dispike-confirmation', quote.token);
    return fetcher(input, { ...init, headers });
  };
}
