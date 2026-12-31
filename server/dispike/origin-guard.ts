import { BlockList, isIP } from 'node:net';

/**
 * Refuses requests that reached Railway without passing through Cloudflare,
 * where the WAF, flood limit and cache rules live. Railway writes X-Real-IP with
 * the address that connected to it; a public one outside Cloudflare came direct.
 * Healthchecks and private-network calls carry no public address and pass. Our own
 * services call each other's public host names from inside Railway, so a request with
 * an Authorization header passes too: the route checks that credential itself.
 *
 * ORIGIN_GUARD=log (default) records direct requests, `enforce` answers 403,
 * `off` disables it. Inactive outside Railway.
 */

// https://www.cloudflare.com/ips-v4 and /ips-v6 (same list as dispike.com).
const CLOUDFLARE_RANGES: readonly string[] = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
  '2a06:98c0::/29', '2c0f:f248::/32',
];

const cloudflare = new BlockList();
for (const range of CLOUDFLARE_RANGES) {
  const [network, prefix] = range.split('/') as [string, string];
  cloudflare.addSubnet(network, Number(prefix), isIP(network) === 6 ? 'ipv6' : 'ipv4');
}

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
  realIp: string | undefined, authorization: string | undefined, host: string | undefined, path: string, env: Env = process.env, now = Date.now(),
): boolean {
  const setting = env.ORIGIN_GUARD?.trim().toLowerCase();
  if (setting === 'off' || authorization || !(env.RAILWAY_ENVIRONMENT_ID || env.RAILWAY_ENVIRONMENT)) return false;
  const peer = normalizeIp(realIp);
  if (!peer || isPrivate(peer) || cloudflare.check(peer, isIP(peer) === 6 ? 'ipv6' : 'ipv4')) return false;
  const enforce = setting === 'enforce';
  pending += 1;
  if (now - reportedAt >= LOG_INTERVAL_MS) {
    console.warn(JSON.stringify({ event: 'origin_guard_direct', count: pending, peer, host, path: path.slice(0, 200), mode: enforce ? 'enforce' : 'log' }));
    pending = 0;
    reportedAt = now;
  }
  return enforce;
}
