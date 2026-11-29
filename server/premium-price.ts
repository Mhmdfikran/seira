import { PREMIUM_PRICE_URL } from "../shared/plan-keys.ts";
import type { PremiumPrice } from "../shared/people-plan.ts";

export interface PremiumPriceOptions {
  url?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  ttlMs?: number;
  failTtlMs?: number;
  timeoutMs?: number;
}

function readPrice(body: unknown): PremiumPrice | null {
  const price = (body as { price?: Record<string, unknown> | null } | null)?.price;
  if (!price || typeof price !== "object") return null;
  const { amount, currency, interval } = price;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) return null;
  if (currency !== "IDR" || interval !== "month") return null;
  return { amount, currency, interval };
}

export function createPremiumPrice({ url = PREMIUM_PRICE_URL, fetchImpl = fetch, now = Date.now, ttlMs = 600_000, failTtlMs = 60_000, timeoutMs = 4_000 }: PremiumPriceOptions = {}) {
  let cached: { price: PremiumPrice | null; until: number } | null = null;
  let flight: Promise<PremiumPrice | null> | null = null;

  const load = async (): Promise<PremiumPrice | null> => {
    let price: PremiumPrice | null = null;
    try {
      const reply = await fetchImpl(url, { headers: { accept: "application/json" }, credentials: "omit", signal: AbortSignal.timeout(timeoutMs) });
      if (reply.ok) price = readPrice(await reply.json());
    } catch {
      price = null;
    }
    cached = { price, until: now() + (price ? ttlMs : failTtlMs) };
    return price;
  };

  return {
    get(): Promise<PremiumPrice | null> {
      if (cached && now() < cached.until) return Promise.resolve(cached.price);
      flight ??= load().finally(() => { flight = null; });
      return flight;
    },
  };
}
