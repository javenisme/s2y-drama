import { createHash, createHmac } from 'node:crypto';

export const GATEWAY = 'https://tokenhub.dispike.com';
export const ACCOUNT = 'https://dispike.com';
export type AccountCredential = { userId: string; key: string; studioOnly: boolean; expiresAt: number; plan?: string };

export class DispikeError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) { super(message); this.status = status; }
}

export function signature(key: string, method: string, path: string, secret: string, now = Date.now()): string {
  const t = Math.floor(now / 1000);
  const hash = createHash('sha256').update(key).digest('hex');
  const mac = createHmac('sha256', secret).update(`v1\n${t}\n${method.toUpperCase()}\n${decodeURIComponent(path)}\n${hash}`).digest('hex');
  return `t=${t},v1=${mac}`;
}

export class DispikeGateway {
  readonly fetcher: typeof fetch;
  credential: AccountCredential;
  constructor(credential: AccountCredential, fetcher: typeof fetch = fetch) { this.credential = credential; this.fetcher = fetcher; }
  async request(path: string, init: RequestInit = {}): Promise<Response> {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('..')) throw new DispikeError('Invalid gateway path', 400);
    if (this.credential.expiresAt <= Date.now()) throw new DispikeError('请重新登录 Dispike / Sign in to Dispike again', 401);
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.credential.key}`);
    if (this.credential.studioOnly) {
      const secret = process.env.STUDIO_GATEWAY_SIGNING_SECRET;
      if (!secret || secret.length < 32) throw new DispikeError('Account integration unavailable', 503);
      headers.set('X-Dispike-Studio-Signature', signature(this.credential.key, init.method ?? 'GET', new URL(path, GATEWAY).pathname, secret));
    }
    const response = await this.fetcher(`${GATEWAY}${path}`, { ...init, headers, redirect: 'error', signal: init.signal ?? AbortSignal.timeout(180_000) });
    if (!response.ok) {
      await response.body?.cancel();
      const error = response.status === 402 ? 'Credits 不足，请前往 Dispike 充值。' : response.status === 429 ? '账户额度或请求频率受限。' : `Dispike 请求失败 (${response.status})，请先查看任务与账单再重试。`;
      throw new DispikeError(error, response.status);
    }
    return response;
  }
  async json(path: string, body?: unknown, signal?: AbortSignal) {
    return this.request(path, body === undefined ? { signal } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  }
}

export async function verifyCredential(token: string, fetcher: typeof fetch = fetch): Promise<AccountCredential> {
  if (token.startsWith('st1.')) {
    const secret = process.env.STUDIO_SERVER_TOKEN;
    if (!secret || secret.length < 32) throw new DispikeError('Account integration unavailable', 503);
    const response = await fetcher(`${ACCOUNT}/api/internal/studio/key`, { method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ studio_token: token }), redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new DispikeError('Dispike session expired or restricted', 401);
    const body = await response.json();
    const expiresAt = Date.parse(body.expires_at);
    if (!validUserId(body.user_id) || typeof body.key !== 'string' || !body.key.startsWith('sk-') || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) throw new DispikeError('Invalid account identity', 401);
    return { userId: body.user_id, key: body.key, studioOnly: body.studio_only === true, expiresAt, plan: typeof body.plan === 'string' ? body.plan : undefined };
  }
  if (!/^sk-[^\s]{8,500}$/.test(token)) throw new DispikeError('Invalid account credential', 401);
  const response = await fetcher(`${GATEWAY}/key/info`, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new DispikeError('Dispike credential invalid or restricted', 401);
  const body = await response.json();
  if (!validUserId(body.info?.user_id)) throw new DispikeError('Stable account identity required', 403);
  return { userId: body.info.user_id, key: token, studioOnly: false, expiresAt: Date.now() + 15 * 60_000 };
}

export function validUserId(id: unknown): id is string { return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id); }
