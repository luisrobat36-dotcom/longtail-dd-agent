/**
 * Token Due-Diligence Agent.
 *
 * A small, deterministic tool-using agent: it plans a fixed set of tool calls
 * (CoinGecko onchain + Solana RPC), records every number it learns as a Fact
 * tied to a Source, derives risk flags, and hands the fact table to the memo
 * writer (Gemini or a template). The LLM never sees raw APIs and can only cite
 * facts by id, so every number in the memo links back to where it came from.
 */
import {
  getToken, getTokenInfo, getPoolOhlcvDaily, searchPools, topSolanaPools, topHoldersPro, categoryPoolsPro,
  gtWeb, provider, NETWORK, type Source,
} from "./coingecko";
import { getMintInfo, getLargestAccounts, isLikelyMint, rpcLabel, explorer, RISKY_EXTENSIONS, type MintInfo } from "./solana";
import { num, usd, pct, share, count, days } from "./format";
import type { Fact, Flag, Report, TraceStep, PoolRow, Comparable, Lang } from "./types";
import { writeMemo } from "./memo";

const SOL = "So11111111111111111111111111111111111111112";
const WRAPPED_OR_STABLE = /^(w|cb|so|jito|m|b|js|inf|h)?(btc|eth|sol)$|^(usd.*|.*usd|eurc|pyusd|usdg|jitosol|msol|bsol|jupsol|inf)$/i;
const STABLES = new Set([
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
  "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA", // USDS
]);

class Ctx {
  facts: Fact[] = [];
  sources: Source[] = [];
  trace: TraceStep[] = [];
  warnings: string[] = [];
  private byKey = new Map<string, Fact>();

  source(label: string, apiUrl: string, webUrl: string | undefined, prov: Source["provider"]): string {
    const existing = this.sources.find((s) => s.apiUrl === apiUrl && s.webUrl === webUrl);
    if (existing) return existing.id;
    const id = `S${this.sources.length + 1}`;
    this.sources.push({ id, label, apiUrl, webUrl, provider: prov, fetchedAt: new Date().toISOString() });
    return id;
  }

  fact(key: string, label: string, value: Fact["value"], display: string, sourceId: string): Fact | null {
    if (value === null || value === undefined || display === "n/a") return null;
    const f: Fact = { id: `F${this.facts.length + 1}`, key, label, value, display, sourceId };
    this.facts.push(f);
    this.byKey.set(key, f);
    return f;
  }

  get(key: string): Fact | undefined {
    return this.byKey.get(key);
  }

  async step<T>(name: string, fn: () => Promise<T>, detail: (r: T) => string): Promise<T | null> {
    const t0 = Date.now();
    try {
      const r = await fn();
      this.trace.push({ step: name, status: "ok", ms: Date.now() - t0, detail: detail(r) });
      return r;
    } catch (e) {
      const msg = (e as Error).message;
      this.trace.push({ step: name, status: "error", ms: Date.now() - t0, detail: msg });
      this.warnings.push(`${name}: ${msg}`);
      return null;
    }
  }
}

const cgProv = () => provider();

function tokenAddrFromRel(rel: any): string | null {
  const id: string | undefined = rel?.data?.id;
  return id ? id.replace(/^solana_/, "") : null;
}

/** Resolve a ticker/name to a mint using CoinGecko onchain pool search. */
async function resolveQuery(ctx: Ctx, query: string) {
  const q = query.trim();
  if (isLikelyMint(q)) return { mint: q, candidates: [] as Report["candidates"] };
  const res = await ctx.step(
    "resolve_ticker",
    () => searchPools(q.replace(/^\$/, "")),
    (r) => `${r.data?.data?.length ?? 0} Solana pools matched "${q}"`
  );
  if (!res) throw new Error(`Could not search CoinGecko for "${q}"`);
  const pools: any[] = res.data.data ?? [];
  const tokens = new Map<string, any>();
  for (const t of res.data.included ?? []) if (t.type === "token") tokens.set(t.attributes.address, t.attributes);
  const sym = q.replace(/^\$/, "").toLowerCase();
  // Rank candidates: exact ticker match > has a CoinGecko coin page > real 24h volume > liquidity.
  // Volume matters because copycat pools can report large fake reserves with ~$0 trading.
  const liqBy = new Map<string, number>();
  const volBy = new Map<string, number>();
  for (const p of pools) {
    const base = tokenAddrFromRel(p.relationships?.base_token);
    if (!base) continue;
    liqBy.set(base, (liqBy.get(base) ?? 0) + (num(p.attributes?.reserve_in_usd) ?? 0));
    volBy.set(base, (volBy.get(base) ?? 0) + (num(p.attributes?.volume_usd?.h24) ?? 0));
  }
  const ranked = [...liqBy.entries()]
    .map(([addr, liq]) => ({ addr, liq, vol: volBy.get(addr) ?? 0, t: tokens.get(addr) }))
    .sort((a, b) => {
      const ea = a.t?.symbol?.toLowerCase() === sym ? 1 : 0;
      const eb = b.t?.symbol?.toLowerCase() === sym ? 1 : 0;
      const la = a.t?.coingecko_coin_id ? 1 : 0;
      const lb = b.t?.coingecko_coin_id ? 1 : 0;
      return eb - ea || lb - la || b.vol - a.vol || b.liq - a.liq;
    });
  if (!ranked.length) throw new Error(`No Solana token found for "${q}"`);
  const candidates = ranked.slice(0, 5).map((r) => ({
    address: r.addr, symbol: r.t?.symbol ?? "?", name: r.t?.name ?? "?",
  }));
  return { mint: ranked[0].addr, candidates };
}

function stats(closes: number[]) {
  // closes oldest -> newest
  const n = closes.length;
  if (n < 2) return null;
  const last = closes[n - 1];
  const ch = (k: number) => (n > k ? ((last - closes[n - 1 - k]) / closes[n - 1 - k]) * 100 : null);
  let peak = closes[0], mdd = 0;
  for (const c of closes) {
    peak = Math.max(peak, c);
    mdd = Math.min(mdd, (c - peak) / peak);
  }
  const rets: number[] = [];
  for (let i = 1; i < n; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  return {
    change7d: ch(7),
    changeFull: ((last - closes[0]) / closes[0]) * 100,
    high: Math.max(...closes),
    low: Math.min(...closes),
    maxDrawdown: mdd * 100,
    volDaily: sd * 100,
    n,
  };
}

export async function runDueDiligence(query: string, lang: Lang = "en"): Promise<Report> {
  const ctx = new Ctx();
  const { mint, candidates } = await resolveQuery(ctx, query);

  // ---- 1. Market data (CoinGecko onchain) + chain reads (Solana RPC) ----
  const [tok, info, mintInfo, largest] = await Promise.all([
    ctx.step("coingecko.token", () => getToken(mint), (r) => `price & top pools for ${r.data?.data?.attributes?.symbol ?? mint}`),
    ctx.step("coingecko.token_info", () => getTokenInfo(mint), (r) => `holders=${r.data?.data?.attributes?.holders?.count ?? "n/a"}, gt_score=${num(r.data?.data?.attributes?.gt_score)?.toFixed(1) ?? "n/a"}`),
    ctx.step("solana.getAccountInfo(mint)", () => getMintInfo(mint), (r: MintInfo) => r.exists ? `${r.program}, mintAuthority=${r.mintAuthority ?? "none"}, freezeAuthority=${r.freezeAuthority ?? "none"}` : "account not found"),
    ctx.step("solana.getTokenLargestAccounts", () => getLargestAccounts(mint), (r) => `${r.accounts.length} largest token accounts`),
  ]);

  if (!tok && !mintInfo?.exists) throw new Error(`Token ${mint} not found on CoinGecko or Solana`);

  const ta = tok?.data?.data?.attributes ?? {};
  const ia = info?.data?.data?.attributes ?? {};
  const name: string = ta.name ?? ia.name ?? "Unknown";
  const symbol: string = ta.symbol ?? ia.symbol ?? "?";
  const coingeckoCoinId: string | null = ta.coingecko_coin_id ?? ia.coingecko_coin_id ?? null;

  const sTok = tok ? ctx.source(`CoinGecko onchain: token ${symbol}`, tok.apiUrl, gtWeb.token(mint), cgProv()) : "";
  const sInfo = info ? ctx.source(`CoinGecko onchain: token info ${symbol}`, info.apiUrl, gtWeb.token(mint), cgProv()) : "";
  const sRpc = mintInfo
    ? ctx.source(`Solana RPC getAccountInfo(${symbol} mint) @ ${rpcLabel()}`, `${rpcLabel()} getAccountInfo ${mint}`, explorer.token(mint), "solana-rpc")
    : "";

  // ---- market facts ----
  if (tok) {
    ctx.fact("price_usd", "Price (USD)", num(ta.price_usd), usd(num(ta.price_usd)), sTok);
    ctx.fact("fdv_usd", "Fully diluted valuation", num(ta.fdv_usd), usd(num(ta.fdv_usd)), sTok);
    ctx.fact("market_cap_usd", "Market cap", num(ta.market_cap_usd), usd(num(ta.market_cap_usd)), sTok);
    ctx.fact("volume_24h_usd", "24h volume (all pools)", num(ta.volume_usd?.h24), usd(num(ta.volume_usd?.h24)), sTok);
    ctx.fact("liquidity_usd", "Total liquidity (reserve in pools)", num(ta.total_reserve_in_usd), usd(num(ta.total_reserve_in_usd)), sTok);
  }

  // ---- pools ----
  const included: any[] = tok?.data?.included ?? [];
  type RawPool = PoolRow & { _raw: any };
  const pools: RawPool[] = included
    .filter((p) => p.type === "pool")
    .map((p) => ({
      address: p.attributes.address,
      name: p.attributes.name,
      dex: p.relationships?.dex?.data?.id ?? "?",
      reserveUsd: num(p.attributes.reserve_in_usd),
      volume24hUsd: num(p.attributes.volume_usd?.h24),
      createdAt: p.attributes.pool_created_at ?? null,
      webUrl: gtWeb.pool(p.attributes.address),
      _raw: p,
    }))
    .sort((a, b) => (b.reserveUsd ?? 0) - (a.reserveUsd ?? 0));

  const topPool: RawPool | undefined = pools[0];
  if (topPool) {
    const sPool = ctx.source(`CoinGecko onchain: top pool ${topPool.name}`, tok!.apiUrl, topPool.webUrl, cgProv());
    ctx.fact("top_pool_liquidity", `Liquidity in top pool (${topPool.name})`, topPool.reserveUsd, usd(topPool.reserveUsd), sPool);
    const totLiq = num(ta.total_reserve_in_usd);
    if (totLiq && topPool.reserveUsd) {
      ctx.fact("top_pool_share", "Top pool share of listed liquidity", (topPool.reserveUsd / totLiq) * 100, share((topPool.reserveUsd / totLiq) * 100), sPool);
    }
    const r = topPool._raw.attributes;
    ctx.fact("price_change_24h", "24h price change (top pool)", num(r.price_change_percentage?.h24), pct(num(r.price_change_percentage?.h24)), sPool);
    const tx = r.transactions?.h24;
    if (tx) {
      ctx.fact("buys_24h", "24h buys (top pool)", num(tx.buys), count(num(tx.buys)), sPool);
      ctx.fact("sells_24h", "24h sells (top pool)", num(tx.sells), count(num(tx.sells)), sPool);
    }
    const oldest = pools.map((p) => p.createdAt).filter(Boolean).map((d) => Date.parse(d!)).sort((a, b) => a - b)[0];
    if (oldest) {
      const ageDays = (Date.now() - oldest) / 86_400_000;
      ctx.fact("pool_age_days", "Age of oldest listed pool", ageDays, days(ageDays), sPool);
    }
  }
  const fdv = num(ta.fdv_usd), liq = num(ta.total_reserve_in_usd), vol = num(ta.volume_usd?.h24);
  if (fdv && liq) ctx.fact("liq_to_fdv", "Liquidity / FDV", (liq / fdv) * 100, share((liq / fdv) * 100, 2), sTok);
  if (liq && vol !== null) ctx.fact("vol_to_liq", "24h volume / liquidity", vol / liq, `${(vol / liq).toFixed(2)}x`, sTok);

  // ---- 2. price history (deepest pool) + comparables, fetched concurrently ----
  let priceHistory: Report["priceHistory"] = [];
  const side: "base" | "quote" =
    topPool && tokenAddrFromRel(topPool._raw.relationships?.base_token) !== mint ? "quote" : "base";
  const [oh, comps] = await Promise.all([
    topPool
      ? ctx.step(
          "coingecko.pool_ohlcv_day",
          () => getPoolOhlcvDaily(topPool.address, side, 30, { budgetMs: 35_000 }),
          (r) => `${r.data?.data?.attributes?.ohlcv_list?.length ?? 0} daily candles (${side} token)`
        )
      : Promise.resolve(null),
    ctx.step(
      "coingecko.comparables",
      async () => {
        const cat: string | undefined = ia.gt_category_ids?.[0];
        const byCat = cat ? await categoryPoolsPro(cat, { budgetMs: 15_000 }) : null;
        if (byCat?.data?.data?.some((p: any) => p.relationships?.network?.data?.id === NETWORK)) {
          return { ...byCat, mode: `category "${cat}"` };
        }
        return { ...(await topSolanaPools({ budgetMs: 35_000 })), mode: "top Solana pools by 24h volume" };
      },
      (r) => `${r.data?.data?.length ?? 0} pools scanned from ${r.mode}`
    ),
  ]);
  if (topPool && oh) {
    const list: number[][] = oh.data?.data?.attributes?.ohlcv_list ?? [];
    priceHistory = list.map((c) => ({ t: c[0] * 1000, close: c[4] })).sort((a, b) => a.t - b.t);
    const st = stats(priceHistory.map((p) => p.close));
    if (st) {
      const sOh = ctx.source(`CoinGecko onchain: daily OHLCV ${topPool.name}`, oh.apiUrl, topPool.webUrl, cgProv());
      ctx.fact("change_7d", "7-day price change", st.change7d, pct(st.change7d), sOh);
      ctx.fact("change_period", `${st.n}-day price change`, st.changeFull, pct(st.changeFull), sOh);
      ctx.fact("period_days", "Days of price history", st.n, String(st.n), sOh);
      ctx.fact("high_period", `${st.n}-day high (daily close)`, st.high, usd(st.high), sOh);
      ctx.fact("low_period", `${st.n}-day low (daily close)`, st.low, usd(st.low), sOh);
      ctx.fact("max_drawdown", `Max drawdown over ${st.n} days`, st.maxDrawdown, pct(st.maxDrawdown), sOh);
      ctx.fact("daily_vol", "Daily volatility (stdev of log returns)", st.volDaily, share(st.volDaily), sOh);
    }
  }

  // ---- 3. holders ----
  const h = ia.holders;
  if (h) {
    ctx.fact("holders_count", "Holder count", num(h.count), count(num(h.count)), sInfo);
    const d = h.distribution_percentage ?? {};
    ctx.fact("holders_top10", "Supply held by top 10 holders", num(d.top_10), share(num(d.top_10)), sInfo);
    ctx.fact("holders_11_20", "Supply held by holders 11–20", num(d["11_20"]), share(num(d["11_20"])), sInfo);
    ctx.fact("holders_rest", "Supply held outside the top 40", num(d.rest), share(num(d.rest)), sInfo);
  }
  if (largest && mintInfo?.exists && mintInfo.supply > 0) {
    const sLa = ctx.source(`Solana RPC getTokenLargestAccounts(${symbol}) @ ${rpcLabel()}`, `${rpcLabel()} getTokenLargestAccounts ${mint}`, explorer.token(mint) + "#holders", "solana-rpc");
    const a = largest.accounts;
    const top1 = a[0] ? (a[0].uiAmount / mintInfo.supply) * 100 : null;
    const top10 = (a.slice(0, 10).reduce((s, x) => s + x.uiAmount, 0) / mintInfo.supply) * 100;
    ctx.fact("rpc_top1_account", "Largest token account share of supply (onchain)", top1, share(top1), sLa);
    ctx.fact("rpc_top10_accounts", "Top 10 token accounts share of supply (onchain)", top10, share(top10), sLa);
  } else if (!largest) {
    ctx.warnings.push("Onchain top-holder read skipped (public RPC rate-limits getTokenLargestAccounts); used CoinGecko holder distribution instead.");
  }
  const pro = await topHoldersPro(mint);
  if (pro) {
    const holders: any[] = pro.data?.data?.attributes?.holders ?? [];
    if (holders.length) {
      const sPro = ctx.source(`CoinGecko onchain: top holders ${symbol}`, pro.apiUrl, gtWeb.token(mint), cgProv());
      const p1 = num(holders[0]?.percentage);
      ctx.fact("cg_top1_holder", "Largest single holder (CoinGecko)", p1, share(p1), sPro);
    }
  }

  // ---- 4. security ----
  if (mintInfo?.exists) {
    ctx.fact("mint_authority", "Mint authority (onchain)", mintInfo.mintAuthority ?? "none (revoked)", mintInfo.mintAuthority ?? "none (revoked)", sRpc);
    ctx.fact("freeze_authority", "Freeze authority (onchain)", mintInfo.freezeAuthority ?? "none (revoked)", mintInfo.freezeAuthority ?? "none (revoked)", sRpc);
    ctx.fact("token_program", "Token program", mintInfo.program, mintInfo.program === "spl-token-2022" ? "Token-2022" : "SPL Token", sRpc);
    ctx.fact("supply", "Total supply (onchain mint account)", mintInfo.supply, count(mintInfo.supply), sRpc);
  }
  if (info) {
    ctx.fact("gt_score", "GeckoTerminal trust score (0–100)", num(ia.gt_score), num(ia.gt_score)?.toFixed(1) ?? "n/a", sInfo);
    if (ia.is_honeypot && ia.is_honeypot !== "unknown")
      ctx.fact("honeypot", "Honeypot check", ia.is_honeypot, String(ia.is_honeypot), sInfo);
    if (ia.mint_authority) ctx.fact("cg_mint_authority", "Mint authority (CoinGecko flag)", ia.mint_authority, String(ia.mint_authority), sInfo);
    if (ia.freeze_authority) ctx.fact("cg_freeze_authority", "Freeze authority (CoinGecko flag)", ia.freeze_authority, String(ia.freeze_authority), sInfo);
  }

  // ---- 5. comparables ----
  const comparables: Comparable[] = [];
  if (comps) {
    const toks = new Map<string, any>();
    for (const t of comps.data.included ?? []) if (t.type === "token") toks.set(t.attributes.address, t.attributes);
    const seen = new Set<string>([mint, SOL, ...STABLES]);
    const seenSym = new Set<string>([symbol.toLowerCase()]);
    for (const p of comps.data.data ?? []) {
      const net = p.relationships?.network?.data?.id;
      if (net && net !== NETWORK) continue;
      const b = tokenAddrFromRel(p.relationships?.base_token);
      if (!b || seen.has(b)) continue;
      seen.add(b);
      const t = toks.get(b) ?? {};
      const sym = String(t.symbol ?? p.attributes.name.split(" / ")[0]);
      // skip wrapped majors / LSTs / stables and duplicate tickers (likely copycats)
      if (WRAPPED_OR_STABLE.test(sym) || seenSym.has(sym.toLowerCase())) continue;
      seenSym.add(sym.toLowerCase());
      comparables.push({
        address: b,
        symbol: sym,
        listed: Boolean(t.coingecko_coin_id),
        name: t.name ?? "",
        fdvUsd: num(p.attributes.fdv_usd),
        marketCapUsd: num(p.attributes.market_cap_usd),
        volume24hUsd: num(p.attributes.volume_usd?.h24),
        priceChange24h: num(p.attributes.price_change_percentage?.h24),
        reserveUsd: num(p.attributes.reserve_in_usd),
        poolUrl: gtWeb.pool(p.attributes.address),
      });
    }
    // prefer tokens that have a CoinGecko coin page (filters out copycats), when enough exist
    const listed = comparables.filter((c) => c.listed);
    if (listed.length >= 3) comparables.splice(0, comparables.length, ...listed);
    // closest by FDV (log distance) to the target
    if (fdv) comparables.sort((a, b) => Math.abs(Math.log((a.fdvUsd ?? 1) / fdv)) - Math.abs(Math.log((b.fdvUsd ?? 1) / fdv)));
    comparables.splice(4);
    if (comparables.length) {
      const sC = ctx.source(`CoinGecko onchain: comparables (${comps.mode})`, comps.apiUrl, `https://www.geckoterminal.com/${NETWORK}/pools`, cgProv());
      comparables.forEach((c, i) => {
        ctx.fact(`comp${i + 1}_fdv`, `${c.symbol} FDV (comparable)`, c.fdvUsd, usd(c.fdvUsd), sC);
        if (c.fdvUsd && c.volume24hUsd)
          ctx.fact(`comp${i + 1}_vol_fdv`, `${c.symbol} 24h volume / FDV`, (c.volume24hUsd / c.fdvUsd) * 100, share((c.volume24hUsd / c.fdvUsd) * 100, 2), sC);
      });
      if (fdv && vol !== null) ctx.fact("vol_to_fdv", `${symbol} 24h volume / FDV`, (vol / fdv) * 100, share((vol / fdv) * 100, 2), sTok);
    }
  }

  // ---- 6. flags + score ----
  const { flags, riskScore } = deriveFlags(ctx, mintInfo, coingeckoCoinId);

  const reportBase = {
    query, mint, name, symbol,
    imageUrl: ta.image_url && ta.image_url !== "missing.png" ? ta.image_url : null,
    coingeckoCoinId,
    provider: cgProv(),
    generatedAt: new Date().toISOString(),
    facts: ctx.facts, sources: ctx.sources, flags, riskScore, priceHistory,
    pools: pools.slice(0, 5).map(({ _raw: _unused, ...p }) => p),
    comparables, candidates, lang, trace: ctx.trace, warnings: ctx.warnings,
  };

  const t0 = Date.now();
  const memo = await writeMemo(reportBase, lang);
  ctx.trace.push({ step: `memo.${memo.engine}`, status: memo.warning ? "warn" : "ok", ms: Date.now() - t0, detail: memo.warning ?? `memo written by ${memo.engine}` });
  if (memo.warning) ctx.warnings.push(memo.warning);

  return { ...reportBase, memo: memo.markdown, memoEngine: memo.engine };
}

function deriveFlags(ctx: Ctx, mi: MintInfo | null, cgId: string | null) {
  const flags: Flag[] = [];
  const add = (level: Flag["level"], code: string, en: string, pt: string, keys: string[]) =>
    flags.push({ level, code, text: { en, pt }, factIds: keys.map((k) => ctx.get(k)?.id).filter(Boolean) as string[] });
  const v = (k: string) => (typeof ctx.get(k)?.value === "number" ? (ctx.get(k)!.value as number) : null);

  if (mi?.exists) {
    if (mi.mintAuthority) add("high", "mint_authority", "Mint authority is still active: supply can be inflated.", "A autoridade de emissão (mint) continua ativa: a oferta pode ser inflacionada.", ["mint_authority"]);
    else add("ok", "mint_revoked", "Mint authority revoked: supply is fixed.", "Autoridade de emissão revogada: a oferta é fixa.", ["mint_authority"]);
    if (mi.freezeAuthority) add("high", "freeze_authority", "Freeze authority is active: holder accounts can be frozen.", "A autoridade de congelamento está ativa: contas podem ser congeladas.", ["freeze_authority"]);
    else add("ok", "freeze_revoked", "Freeze authority revoked.", "Autoridade de congelamento revogada.", ["freeze_authority"]);
    for (const e of mi.extensions) {
      if (RISKY_EXTENSIONS[e.name]) add("high", `ext_${e.name}`, `Token-2022 extension: ${RISKY_EXTENSIONS[e.name]}.`, `Extensão Token-2022: ${e.name}.`, ["token_program"]);
    }
  } else {
    add("medium", "no_mint", "Mint account could not be read from Solana RPC.", "Não foi possível ler a conta mint na Solana RPC.", []);
  }
  const liq = v("liquidity_usd");
  if (liq !== null) {
    if (liq < 50_000) add("high", "thin_liquidity", "Very thin liquidity (< $50K): large sells will move price hard.", "Liquidez muito baixa (< $50K): vendas grandes movem muito o preço.", ["liquidity_usd"]);
    else if (liq < 250_000) add("medium", "low_liquidity", "Low liquidity (< $250K).", "Liquidez baixa (< $250K).", ["liquidity_usd"]);
  }
  const lf = v("liq_to_fdv");
  if (lf !== null && lf < 0.5) add("medium", "liq_fdv", "Liquidity is under 0.5% of FDV: valuation is hard to exit at.", "A liquidez é menor que 0,5% do FDV: difícil sair a esse preço.", ["liq_to_fdv", "fdv_usd"]);
  const age = v("pool_age_days");
  if (age !== null) {
    if (age < 7) add("high", "new_pool", "Oldest pool is under 7 days old.", "O pool mais antigo tem menos de 7 dias.", ["pool_age_days"]);
    else if (age < 30) add("medium", "young_pool", "Oldest pool is under 30 days old.", "O pool mais antigo tem menos de 30 dias.", ["pool_age_days"]);
  }
  const vl = v("vol_to_liq");
  if (vl !== null && vl > 5) add("medium", "churn", "24h volume is over 5x liquidity: possible wash trading or bot churn.", "Volume 24h acima de 5x a liquidez: possível wash trading ou bots.", ["vol_to_liq"]);
  const top10 = v("holders_top10") ?? v("rpc_top10_accounts");
  const top10key = v("holders_top10") !== null ? "holders_top10" : "rpc_top10_accounts";
  if (top10 !== null) {
    if (top10 > 80) add("high", "concentration", "Top 10 holders control over 80% of supply.", "Os 10 maiores detentores controlam mais de 80% da oferta.", [top10key]);
    else if (top10 > 50) add("medium", "concentration", "Top 10 holders control over half of supply (check if these are treasury, vesting or exchange wallets).", "Os 10 maiores detentores têm mais de metade da oferta (verificar se são tesouraria, vesting ou exchanges).", [top10key]);
  }
  const dd = v("max_drawdown");
  if (dd !== null && dd < -50) add("medium", "drawdown", "Drawdown over 50% in the price window.", "Queda acima de 50% no período analisado.", ["max_drawdown"]);
  const gs = v("gt_score");
  if (gs !== null && gs < 50) add("medium", "gt_score", "Low GeckoTerminal trust score (< 50).", "Pontuação de confiança GeckoTerminal baixa (< 50).", ["gt_score"]);
  if (ctx.get("honeypot")?.value === "yes") add("high", "honeypot", "Flagged as possible honeypot.", "Sinalizado como possível honeypot.", ["honeypot"]);
  if (top10 === null) add("low", "holders_unknown", "Holder distribution unavailable this run (source rate-limited): concentration risk is unknown, not absent.", "Distribuição de detentores indisponível nesta execução (limite da API): o risco de concentração é desconhecido, não ausente.", []);
  if (v("liquidity_usd") === null) add("medium", "market_unknown", "Market data unavailable this run: liquidity risk is unknown.", "Dados de mercado indisponíveis nesta execução: risco de liquidez desconhecido.", []);
  if (!cgId && v("liquidity_usd") !== null) add("low", "not_listed", "No CoinGecko coin page: not yet listed on the main aggregator.", "Sem página de moeda no CoinGecko: ainda não listado no agregador principal.", []);

  const w = { high: 25, medium: 10, low: 3, ok: 0 } as const;
  const riskScore = Math.min(100, flags.reduce((s, f) => s + w[f.level], 0));
  return { flags, riskScore };
}
