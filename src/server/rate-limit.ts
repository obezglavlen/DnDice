import { fail } from './permissions.js';
interface Bucket { tokens: number; updated: number; accepted: number[] }
export class RateLimiter {
  private buckets = new Map<string, Bucket>();
  constructor(private now: () => number = Date.now) {}
  check(key: string, burst: number, perMinute: number) {
    const now = this.now();
    if (this.buckets.size > 1000) for (const [id, value] of this.buckets) if (now - value.updated > 120_000) this.buckets.delete(id);
    if (this.buckets.size > 10000 && !this.buckets.has(key)) fail(429, 'RATE_LIMITED', 'Too many requests; try again later');
    const value = this.buckets.get(key) ?? { tokens: burst, updated: now, accepted: [] };
    value.tokens = Math.min(burst, value.tokens + Math.max(0, now - value.updated) * perMinute / 60_000);
    value.updated = now; value.accepted = value.accepted.filter(time => now - time < 60_000);
    this.buckets.set(key, value);
    if (value.tokens < 1 || value.accepted.length >= perMinute) fail(429, 'RATE_LIMITED', 'Too many requests; try again later');
    value.tokens -= 1; value.accepted.push(now);
  }
}
