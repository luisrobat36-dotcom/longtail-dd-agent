/**
 * Onchain data client.
 *
 * - With COINGECKO_API_KEY: CoinGecko Pro onchain API
 *     https://pro-api.coingecko.com/api/v3/onchain/<path>   (header x-cg-pro-api-key)
 * - Without a key: public GeckoTerminal API (same JSON:API shape, no key needed)
 *     https://api.geckoterminal.com/api/v2/<path>
 *
 * Every call returns the parsed JSON plus a `source` object (public-safe URL with
 * no key in it + a human-readable page) so the memo can link each number to it.
 */

export type Provider = "coingecko-pro" | "geckoterminal-public";

export interface Source {
  id: string; // e.g. "S1"
  label: string;
  apiUrl: string; // endpoint that produced the data (never contains a key)
  webUrl?: string; // human page for the same data
  provider: Provider | "solana-rpc";
  fetchedAt: string;
}

const PRO_BASE = "https://pro-api.coingecko.com/api/v3/onchain";
const PUBLIC_BASE = "https://api.geckoterminal.com/api/v2";

export const NETWORK = "solana";

export function provider(): Provider {
  return process.env.COINGECKO_API_KEY ? "coingecko-pro" : "geckoterminal-public";
}

function baseUrl(): string {
  return provider() === "coingecko-pro" ? PRO_BASE : PUBLIC_BASE;
}

// ---------- tiny cache + throttle (public API allows ~30 calls/min) ----------
const cache = new Map<string, { at: number; data: unknown }>();
const TTL_MS = 60_000;
let lastCall = 0;
let chain: Promise<void> = Promise.resolve();

function minGapMs() {
  return provider() === "coingecko-pro" ? 120 : 2100;
}

async function throttle(): Promise<void> {
  const next = chain.then(async () => {
    const wait = lastCall + minGapMs() - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
  });
  chain = next.catch(() => undefined);
  return next;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public url: string) {
    super(message);
  }
}

export interface Fetched<T> {
  data: T;
  apiUrl: string;
}

/**
 * GET an onchain path such as `/networks/solana/tokens/<mint>`.
 * Retries on 429/5xx with backoff, within a total time budget.
 */
export async function cgGet<T = any>(
  path: string,
  opts: { budgetMs?: number } = {}
): Promise<Fetched<T>> {
  const url = baseUrl() + path;
  const publicUrl = (provider() === "coingecko-pro" ? PRO_BASE : PUBLIC_BASE) + path;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL_MS) return { data: hit.data as T, apiUrl: publicUrl };

  const headers: Record<string, string> = { accept: "application/json" };
  if (process.env.COINGECKO_API_KEY) headers["x-cg-pro-api-key"] = process.env.COINGECKO_API_KEY;

  const deadline = Date.now() + (opts.budgetMs ?? 32_000);
  let attempt = 0;
  let lastErr: ApiError | null = null;
  while (Date.now() < deadline) {
    await throttle();
    let res: Response;
    try {
      res = await fetch(url, { headers, cache: "no-store" });
    } catch (e) {
      lastErr = new ApiError(0, `network error: ${(e as Error).message}`, publicUrl);
      res = null as unknown as Response;
    }
    if (res && res.ok) {
      const data = (await res.json()) as T;
      cache.set(url, { at: Date.now(), data });
      return { data, apiUrl: publicUrl };
    }
    if (res) {
      lastErr = new ApiError(res.status, `HTTP ${res.status}`, publicUrl);
      if (res.status === 404 || res.status === 400 || res.status === 401 || res.status === 403) break;
    }
    attempt++;
    const ra = Number(res?.headers?.get("retry-after"));
    const backoff = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 15_000) : Math.min(2000 * 2 ** (attempt - 1), 10_000);
    if (Date.now() + backoff > deadline) break;
    await new Promise((r) => setTimeout(r, backoff));
  }
  throw lastErr ?? new ApiError(0, "timeout", publicUrl);
}

// ---------------------------- typed helpers ----------------------------

export const gtWeb = {
  token: (mint: string) => `https://www.geckoterminal.com/${NETWORK}/tokens/${mint}`,
  pool: (pool: string) => `https://www.geckoterminal.com/${NETWORK}/pools/${pool}`,
  coin: (id: string) => `https://www.coingecko.com/en/coins/${id}`,
};

/** Token price/FDV/volume + its top pools (JSON:API `included`). */
export function getToken(mint: string) {
  return cgGet<any>(`/networks/${NETWORK}/tokens/${mint}?include=top_pools`);
}

/** Token info: holders distribution, GT score, mint/freeze authority flags, socials. */
export function getTokenInfo(mint: string) {
  return cgGet<any>(`/networks/${NETWORK}/tokens/${mint}/info`);
}

/** Daily OHLCV for a pool, priced in USD for the base token. */
export function getPoolOhlcvDaily(pool: string, side: "base" | "quote" = "base", limit = 30, o?: { budgetMs?: number }) {
  return cgGet<any>(
    `/networks/${NETWORK}/pools/${pool}/ohlcv/day?aggregate=1&limit=${limit}&currency=usd&token=${side}`,
    o
  );
}

/** Ticker / name search restricted to Solana pools. */
export function searchPools(query: string) {
  return cgGet<any>(
    `/search/pools?query=${encodeURIComponent(query)}&network=${NETWORK}&include=base_token`
  );
}

/** Top Solana pools by 24h volume (used for comparables). */
export function topSolanaPools(o?: { budgetMs?: number }) {
  return cgGet<any>(
    `/networks/${NETWORK}/pools?page=1&sort=h24_volume_usd_desc&include=base_token`,
    o
  );
}

/** Pro: pools in the same CoinGecko category (e.g. "meme-token"), Solana only after filtering. */
export async function categoryPoolsPro(categoryId: string, o?: { budgetMs?: number }) {
  if (provider() !== "coingecko-pro") return null;
  try {
    return await cgGet<any>(
      `/categories/${encodeURIComponent(categoryId)}/pools?page=1&sort=h24_volume_usd_desc&include=base_token,network`,
      o
    );
  } catch {
    return null;
  }
}

/** Pro-only: top holders list (returns null on the public API or on error). */
export async function topHoldersPro(mint: string) {
  if (provider() !== "coingecko-pro") return null;
  try {
    return await cgGet<any>(`/networks/${NETWORK}/tokens/${mint}/top_holders`, {
      budgetMs: 8000,
    });
  } catch {
    return null;
  }
}
