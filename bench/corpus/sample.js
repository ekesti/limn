/**
 * Bounded token-bucket rate limiter and pattern matcher for API gateways.
 */
const DEFAULT_LIMITS = Object.freeze({
  capacity: 120,
  refillPerSec: 25.5,
  burstFactor: 0x10,
  headerPrefix: "x-ratelimit-",
});

const ROUTE_PATTERN = /^\/api\/v([12])\/([a-z0-9_-]+)\/items(?:\/(\d+))?$/i;
const SENSITIVE_KEY = /(?:token|secret|password|auth(?:_key)?)=([^&\s]+)/gi;

export class TokenBucketStore {
  #buckets = new Map();
  #capacity;
  #refillPerMs;
  #now;

  /**
   * @param {{ capacity?: number, refillPerSec?: number, now?: () => number }} [opts]
   */
  constructor(opts = {}) {
    this.#capacity = opts.capacity ?? DEFAULT_LIMITS.capacity;
    this.#refillPerMs = (opts.refillPerSec ?? DEFAULT_LIMITS.refillPerSec) / 1000;
    this.#now = opts.now ?? (() => Date.now());
  }

  consume(key, cost = 1) {
    const ts = this.#now();
    const prev = this.#buckets.get(key) ?? { tokens: this.#capacity, updatedAt: ts };
    const elapsed = Math.max(0, ts - prev.updatedAt);
    const replenished = Math.min(this.#capacity, prev.tokens + elapsed * this.#refillPerMs);

    if (replenished < cost) {
      const retryAfterMs = Math.ceil((cost - replenished) / this.#refillPerMs);
      this.#buckets.set(key, { tokens: replenished, updatedAt: ts });
      return { allowed: false, remaining: 0, retryAfterMs };
    }

    const nextTokens = replenished - cost;
    this.#buckets.set(key, { tokens: nextTokens, updatedAt: ts });
    return {
      allowed: true,
      remaining: Math.floor(nextTokens),
      retryAfterMs: 0,
    };
  }

  pruneOlderThan(maxIdleMs) {
    const cutoff = this.#now() - maxIdleMs;
    let removed = 0;
    for (const [key, entry] of this.#buckets.entries()) {
      if (entry.updatedAt < cutoff) {
        this.#buckets.delete(key);
        removed += 1;
      }
    }
    return removed;
  }
}

export function normalizeRoute(rawUrl) {
  const [pathname, query = ""] = rawUrl.split("?", 2);
  const match = ROUTE_PATTERN.exec(pathname);
  if (!match) {
    return { matched: false, version: null, resource: "unknown", itemId: null };
  }
  const [, version, resource, rawId] = match;
  const sanitizedQuery = query.replace(SENSITIVE_KEY, "$1=[redacted]");
  const itemId = rawId !== undefined ? Number.parseInt(rawId, 10) : null;
  return {
    matched: true,
    version: Number(version),
    resource: `${resource.toLowerCase()}`,
    itemId,
    summary: `v${version}:${resource}?${sanitizedQuery}`,
  };
}

export async function dispatchWithRateLimit(store, req, handler) {
  const { clientIp = "127.0.0.1", path = "/", weight = 1 } = req;
  const route = normalizeRoute(path);
  const bucketKey = `${clientIp}:${route.resource}`;
  const decision = store.consume(bucketKey, weight);

  if (!decision.allowed) {
    return {
      status: 429,
      headers: {
        [`${DEFAULT_LIMITS.headerPrefix}remaining`]: "0",
        "retry-after": `${Math.ceil(decision.retryAfterMs / 1000)}`,
      },
      body: JSON.stringify({
        error: "rate_limited",
        detail: `Too many requests for ${route.resource}; retry in ${decision.retryAfterMs}ms`,
      }),
    };
  }

  try {
    const result = await handler({ ...req, route });
    return {
      status: result?.status ?? 200,
      headers: {
        [`${DEFAULT_LIMITS.headerPrefix}remaining`]: String(decision.remaining),
      },
      body: result?.body ?? "ok\n",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      status: 500,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ error: "internal_error", message }),
    };
  }
}
