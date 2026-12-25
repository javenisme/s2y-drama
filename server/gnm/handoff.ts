import { randomBytes } from 'node:crypto';

export class GnmHandoffs {
  private entries = new Map<string, { userId: string; bytes: Uint8Array; until: number; expiry: ReturnType<typeof setTimeout> }>();
  private remove(token: string) { const entry = this.entries.get(token); if (entry) clearTimeout(entry.expiry); this.entries.delete(token); }
  private clean() {
    for (const [token, value] of this.entries) if (value.until <= Date.now()) this.remove(token);
  }
  mint(userId: string, bytes: Uint8Array): string {
    this.clean();
    if (bytes.byteLength > 8 * 1024 * 1024 || bytes.byteLength < 24 || ![137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n)) throw new Error('Invalid reference PNG');
    if (this.entries.size >= 16 || [...this.entries.values()].reduce((sum, item) => sum + item.bytes.byteLength, 0) + bytes.byteLength > 64 * 1024 * 1024) throw new Error('Handoff capacity reached');
    const token = randomBytes(24).toString('hex');
    const expiry = setTimeout(() => this.remove(token), 300_000); expiry.unref();
    this.entries.set(token, { userId, bytes: bytes.slice(), until: Date.now() + 300_000, expiry });
    return token;
  }
  redeem(token: string, userId: string): Uint8Array | undefined {
    this.clean();
    const value = this.entries.get(token);
    if (!value || value.userId !== userId) return undefined;
    this.remove(token);
    return value.bytes;
  }
  revoke(userId: string) { for (const [token, item] of this.entries) if (item.userId === userId) this.remove(token); }
  clear() { for (const token of this.entries.keys()) this.remove(token); }
}
