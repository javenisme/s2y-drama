import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

/**
 * Refuses requests that reached Railway without passing through Cloudflare,
 * where the WAF, flood limit and cache rules live.
 * Cloudflare adds `X-Edge-Secret` to every request it forwards; a request from a
 * public address without the right value came direct. (X-Real-IP cannot tell: Railway
 * writes the visitor's own address there, also behind Cloudflare.) Without
 * ORIGIN_GUARD_SECRET the check is off.
 * Healthchecks and private-network calls carry no public address and pass. Our own
 * services call each other's public host names from inside Railway, so a request with
 * an Authorization header passes too: the route checks that credential itself.
 *
 * ORIGIN_GUARD=log (default) records direct requests, `enforce` answers 403,
 * `off` disables it. Inactive outside Railway.
 */

const LOG_INTERVAL_MS = 10_000;
type Env = Record<string, string | undefined>;

function normalizeIp(value: string | null | undefined): string | null {
  const raw = value?.trim();
  if (!raw || raw.length > 64 || raw.includes('%')) return null;
  const version = isIP(raw);
  if (version === 4) return raw;
  if (version !== 6) return null;
  const canonical = new URL(`http://[${raw}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (!mapped) return canonical;
  const [high, low] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)];
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

/** Constant-time check of the header Cloudflare adds. */
function hasSecret(value: string | null | undefined, secret: string): boolean {
  const digest = (text: string) => createHash('sha256').update(text).digest();
  return Boolean(value) && timingSafeEqual(digest(value as string), digest(secret));
}

function isPrivate(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  return ip === '::1' || ip === '::' || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip);
}

let pending = 0;
let reportedAt = -Infinity;

/** True when the request must be refused. Logs at most one line per 10 seconds. */
export function refuseDirect(
  realIp: string | undefined, edgeSecret: string | undefined, authorization: string | undefined, host: string | undefined, path: string, env: Env = process.env, now = Date.now(),
): boolean {
  const setting = env.ORIGIN_GUARD?.trim().toLowerCase();
  if (setting === 'off' || authorization || !(env.RAILWAY_ENVIRONMENT_ID || env.RAILWAY_ENVIRONMENT)) return false;
  const secret = env.ORIGIN_GUARD_SECRET?.trim();
  const peer = normalizeIp(realIp);
  if (!secret || !peer || isPrivate(peer) || hasSecret(edgeSecret, secret)) return false;
  const enforce = setting === 'enforce';
  pending += 1;
  if (now - reportedAt >= LOG_INTERVAL_MS) {
    console.warn(JSON.stringify({ event: 'origin_guard_direct', count: pending, peer, host, path: path.slice(0, 200), mode: enforce ? 'enforce' : 'log' }));
    pending = 0;
    reportedAt = now;
  }
  return enforce;
}
