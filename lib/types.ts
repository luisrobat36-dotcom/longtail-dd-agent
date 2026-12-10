import type { Source } from "./coingecko";
export type { Source };

export type Lang = "en" | "pt";

export interface Fact {
  id: string; // F1, F2…
  key: string; // machine key, e.g. "price_usd"
  label: string;
  value: number | string | boolean | null;
  display: string; // formatted, e.g. "$0.43"
  sourceId: string; // -> Source.id
}

export type FlagLevel = "high" | "medium" | "low" | "ok";

export interface Flag {
  level: FlagLevel;
  code: string;
  text: { en: string; pt: string };
  factIds: string[];
}

export interface PoolRow {
  address: string;
  name: string;
  dex: string;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  createdAt: string | null;
  webUrl: string;
}

export interface Comparable {
  address: string;
  symbol: string;
  name: string;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  priceChange24h: number | null;
  reserveUsd: number | null;
  poolUrl: string;
  listed: boolean; // has a CoinGecko coin page
}

export interface TraceStep {
  step: string;
  status: "ok" | "warn" | "error" | "skipped";
  ms: number;
  detail: string;
}

export interface Report {
  query: string;
  mint: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  coingeckoCoinId: string | null;
  provider: string;
  generatedAt: string;
  facts: Fact[];
  sources: Source[];
  flags: Flag[];
  riskScore: number; // 0 (clean) – 100 (very risky)
  priceHistory: { t: number; close: number }[];
  pools: PoolRow[];
  comparables: Comparable[];
  candidates: { address: string; symbol: string; name: string }[];
  memo: string; // markdown, every number is a link
  memoEngine: "gemini" | "template";
  lang: Lang;
  trace: TraceStep[];
  warnings: string[];
}
