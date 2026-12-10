/**
 * Memo writer. Two engines:
 *  - gemini:   Google Gemini writes prose but may only reference numbers via {F#}
 *              placeholders; we expand each placeholder into a Markdown link to the
 *              fact's source. Output with stray numbers is rejected (falls back).
 *  - template: deterministic memo built from the same facts (no key needed).
 */
import type { Fact, Report, Source, Lang } from "./types";

type Base = Omit<Report, "memo" | "memoEngine">;

export function linkForSource(s: Source): string {
  if (s.provider === "geckoterminal-public") return s.apiUrl; // raw JSON anyone can open
  return s.webUrl ?? s.apiUrl; // Pro URLs need a key, RPC is not a URL: link the explorer/page
}

function makeCiter(r: Base) {
  const byKey = new Map(r.facts.map((f) => [f.key, f]));
  const byId = new Map(r.facts.map((f) => [f.id, f]));
  const src = new Map(r.sources.map((s) => [s.id, s]));
  const link = (f: Fact) => {
    const s = src.get(f.sourceId);
    return s ? `[${f.display}](${linkForSource(s)})` : f.display;
  };
  return {
    has: (k: string) => byKey.has(k),
    c: (k: string) => (byKey.has(k) ? link(byKey.get(k)!) : "n/a"),
    byId: (id: string) => (byId.has(id) ? link(byId.get(id)!) : null),
    val: (k: string) => byKey.get(k)?.value,
  };
}

const T = {
  en: {
    title: "Due-diligence memo",
    summary: "Summary",
    market: "Market & price history",
    liquidity: "Liquidity",
    holders: "Holder concentration",
    security: "Onchain security (Solana)",
    comps: "Comparables",
    flags: "Red flags & positives",
    verdict: "Bottom line",
    nfa: "Automated research memo, not financial advice. Data by CoinGecko (onchain API) and Solana mainnet RPC.",
    risk: (n: number) => (n >= 50 ? "HIGH" : n >= 25 ? "ELEVATED" : n >= 10 ? "MODERATE" : "LOW"),
  },
  pt: {
    title: "Memorando de due diligence",
    summary: "Resumo",
    market: "Mercado e histórico de preço",
    liquidity: "Liquidez",
    holders: "Concentração de detentores",
    security: "Segurança onchain (Solana)",
    comps: "Comparáveis",
    flags: "Alertas e pontos positivos",
    verdict: "Conclusão",
    nfa: "Memorando automático de pesquisa, não é aconselhamento financeiro. Dados por CoinGecko (API onchain) e RPC da Solana mainnet.",
    risk: (n: number) => (n >= 50 ? "ALTO" : n >= 25 ? "ELEVADO" : n >= 10 ? "MODERADO" : "BAIXO"),
  },
};

export function templateMemo(r: Base, lang: Lang): string {
  const t = T[lang];
  const { c, has } = makeCiter(r);
  const pt = lang === "pt";
  const L: string[] = [];
  const level = t.risk(r.riskScore);
  L.push(`## ${t.title}: ${r.name} (${r.symbol})`);
  L.push("");
  L.push(`### ${t.summary}`);
  L.push(
    pt
      ? `${r.symbol} negocia a ${c("price_usd")} com FDV de ${c("fdv_usd")}, liquidez total de ${c("liquidity_usd")} e volume 24h de ${c("volume_24h_usd")}. Risco calculado: **${level}** ([${r.riskScore}/100](#risk-rules), a partir das regras abaixo).`
      : `${r.symbol} trades at ${c("price_usd")} with an FDV of ${c("fdv_usd")}, ${c("liquidity_usd")} of total liquidity and ${c("volume_24h_usd")} of 24h volume. Computed risk: **${level}** ([${r.riskScore}/100](#risk-rules), from the rules below).`
  );
  L.push("");
  L.push(`### ${t.market}`);
  if (has("change_period")) {
    L.push(
      pt
        ? `- Variação em ${c("period_days")} dias: ${c("change_period")}; 7 dias: ${c("change_7d")}; 24h: ${c("price_change_24h")}.`
        : `- ${c("period_days")}-day change: ${c("change_period")}; 7-day: ${c("change_7d")}; 24h: ${c("price_change_24h")}.`
    );
    L.push(
      pt
        ? `- Máxima/mínima (fecho diário): ${c("high_period")} / ${c("low_period")}; queda máxima: ${c("max_drawdown")}; volatilidade diária: ${c("daily_vol")}.`
        : `- High/low (daily close): ${c("high_period")} / ${c("low_period")}; max drawdown: ${c("max_drawdown")}; daily volatility: ${c("daily_vol")}.`
    );
  } else {
    L.push(pt ? "- Histórico de preço indisponível." : "- Price history unavailable.");
  }
  if (has("market_cap_usd")) L.push(pt ? `- Market cap: ${c("market_cap_usd")}.` : `- Market cap: ${c("market_cap_usd")}.`);
  L.push("");
  L.push(`### ${t.liquidity}`);
  L.push(
    pt
      ? `- Pool principal tem ${c("top_pool_liquidity")} (${c("top_pool_share")} da liquidez listada). Liquidez/FDV: ${c("liq_to_fdv")}. Volume/liquidez 24h: ${c("vol_to_liq")}.`
      : `- Deepest pool holds ${c("top_pool_liquidity")} (${c("top_pool_share")} of listed liquidity). Liquidity/FDV: ${c("liq_to_fdv")}. 24h volume/liquidity: ${c("vol_to_liq")}.`
  );
  if (has("buys_24h"))
    L.push(pt ? `- Pool principal 24h: ${c("buys_24h")} compras vs ${c("sells_24h")} vendas.` : `- Top pool 24h: ${c("buys_24h")} buys vs ${c("sells_24h")} sells.`);
  if (has("pool_age_days")) L.push(pt ? `- Pool listado mais antigo: ${c("pool_age_days")}.` : `- Oldest listed pool: ${c("pool_age_days")}.`);
  L.push("");
  L.push(`### ${t.holders}`);
  if (has("holders_top10"))
    L.push(
      pt
        ? `- ${c("holders_count")} detentores. Top 10 detêm ${c("holders_top10")}, posições 11–20 ${c("holders_11_20")}, fora do top 40 ${c("holders_rest")}.`
        : `- ${c("holders_count")} holders. Top 10 hold ${c("holders_top10")}, ranks 11–20 hold ${c("holders_11_20")}, everyone outside the top 40 holds ${c("holders_rest")}.`
    );
  if (has("rpc_top10_accounts"))
    L.push(
      pt
        ? `- Leitura onchain (getTokenLargestAccounts): maior conta ${c("rpc_top1_account")}, top 10 contas ${c("rpc_top10_accounts")} da oferta.`
        : `- Onchain read (getTokenLargestAccounts): largest account ${c("rpc_top1_account")}, top 10 accounts ${c("rpc_top10_accounts")} of supply.`
    );
  if (has("cg_top1_holder")) L.push(pt ? `- Maior detentor (CoinGecko): ${c("cg_top1_holder")}.` : `- Largest holder (CoinGecko): ${c("cg_top1_holder")}.`);
  L.push(
    pt
      ? "- Nota: as maiores carteiras podem ser tesouraria, vesting, pools ou exchanges; confirme antes de concluir."
      : "- Note: the largest wallets may be treasury, vesting, pools or exchanges; label them before concluding."
  );
  L.push("");
  L.push(`### ${t.security}`);
  L.push(
    pt
      ? `- Programa: ${c("token_program")}. Mint authority: ${c("mint_authority")}. Freeze authority: ${c("freeze_authority")}. Oferta onchain: ${c("supply")}.`
      : `- Program: ${c("token_program")}. Mint authority: ${c("mint_authority")}. Freeze authority: ${c("freeze_authority")}. Onchain supply: ${c("supply")}.`
  );
  if (has("gt_score")) L.push(pt ? `- Pontuação GeckoTerminal: ${c("gt_score")}.` : `- GeckoTerminal trust score: ${c("gt_score")}.`);
  L.push("");
  if (r.comparables.length) {
    L.push(`### ${t.comps}`);
    L.push(pt ? `- ${r.symbol}: volume 24h / FDV ${c("vol_to_fdv")}.` : `- ${r.symbol}: 24h volume / FDV ${c("vol_to_fdv")}.`);
    r.comparables.forEach((x, i) => {
      L.push(`- ${x.symbol}: FDV ${c(`comp${i + 1}_fdv`)}, ${pt ? "volume 24h / FDV" : "24h volume / FDV"} ${c(`comp${i + 1}_vol_fdv`)}`);
    });
    L.push("");
  }
  L.push(`### ${t.flags}`);
  const cites = (ids: string[]) => {
    const { byId } = makeCiter(r);
    const l = ids.map((id) => byId(id)).filter(Boolean);
    return l.length ? ` (${l.join(", ")})` : "";
  };
  const icon = { high: "🔴", medium: "🟠", low: "🟡", ok: "🟢" } as const;
  for (const f of [...r.flags].sort((a, b) => order(a.level) - order(b.level))) {
    L.push(`- ${icon[f.level]} ${f.text[lang]}${cites(f.factIds)}`);
  }
  L.push("");
  L.push(`### ${t.verdict}`);
  const highs = r.flags.filter((f) => f.level === "high").length;
  const meds = r.flags.filter((f) => f.level === "medium").length;
  L.push(
    pt
      ? `[${highs}](#flags) alerta(s) alto(s) e [${meds}](#flags) médio(s). ${highs ? "Não entrar sem resolver os alertas vermelhos." : meds ? "Estrutura do token limpa; os riscos são de mercado (liquidez/concentração), dimensione a posição de acordo." : "Nenhum alerta estrutural relevante encontrado."}`
      : `[${highs}](#flags) high and [${meds}](#flags) medium flag(s). ${highs ? "Do not enter before the red flags are resolved." : meds ? "Token structure is clean; remaining risks are market risks (liquidity/concentration), size positions accordingly." : "No material structural red flags found."}`
  );
  L.push("");
  L.push(`_${t.nfa}_`);
  return L.join("\n");
}

const order = (l: string) => ({ high: 0, medium: 1, low: 2, ok: 3 } as Record<string, number>)[l] ?? 4;

// ------------------------------ Gemini ------------------------------

async function geminiMemo(r: Base, lang: Lang): Promise<string> {
  const key = process.env.GEMINI_API_KEY!;
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const factTable = r.facts.map((f) => `${f.id} | ${f.label} | ${f.display}`).join("\n");
  const flagList = r.flags.map((f) => `- [${f.level}] ${f.text.en} (facts: ${f.factIds.join(", ") || "none"})`).join("\n");
  const comps = r.comparables.map((c) => c.symbol).join(", ");
  const prompt = `You are a crypto due-diligence analyst. Write a concise investment due-diligence memo (max ~350 words) in ${
    lang === "pt" ? "Portuguese (Brazil/Mozambique)" : "English"
  } for the Solana token ${r.name} (${r.symbol}), mint ${r.mint}.

STRICT CITATION RULES:
- You may ONLY state numbers by writing the placeholder of a fact, e.g. {F3}. The placeholder is replaced by the formatted value with a link to its source.
- Never write any digit yourself (no prices, percentages, counts, dates) except inside placeholders. Words like "top ten" are fine.
- Do not invent facts that are not in the table.

Use Markdown with these sections (### headings): Summary, Market & price history, Liquidity, Holder concentration, Onchain security, Comparables (${comps || "none"}), Red flags, Bottom line. End with a one-line "not financial advice" note.
A deterministic rule engine scored risk as ${T.en.risk(r.riskScore)}; write the placeholder {RISK} once to show that score (it renders as score/100).

FACTS (id | label | value):
${factTable}

RULE-BASED FLAGS:
${flagList}`;

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const json = await res.json();
  const text: string = (json.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("");
  if (!text.trim()) throw new Error("Gemini returned empty text");

  // Validate: no stray numbers outside placeholders.
  const stripped = text
    .replace(/\{F\d+\}/g, "")
    .replace(/\{RISK\}/g, "")
    .replace(/\b(24h|7d|30d|top[- ]?\d+|\d+[- ]day|Token-2022|11[–-]20|0[–-]100)\b/gi, "");
  if (/[$%]\s*\d|\d+(\.\d+)?\s*%|\$\s*\d|\d{2,}/.test(stripped)) {
    throw new Error("Gemini memo contained uncited numbers");
  }
  const { byId } = makeCiter(r);
  let unknown = false;
  const out = text
    .replace(/\{(F\d+)\}/g, (_, id) => {
      const l = byId(id);
      if (!l) unknown = true;
      return l ?? "";
    })
    .replace(/\{RISK\}/g, `[${r.riskScore}/100](#risk-rules)`);
  if (unknown) throw new Error("Gemini cited unknown fact ids");
  return out;
}

export async function writeMemo(
  r: Base,
  lang: Lang
): Promise<{ markdown: string; engine: "gemini" | "template"; warning?: string }> {
  if (process.env.GEMINI_API_KEY) {
    try {
      return { markdown: await geminiMemo(r, lang), engine: "gemini" };
    } catch (e) {
      return {
        markdown: templateMemo(r, lang),
        engine: "template",
        warning: `Gemini failed (${(e as Error).message}); used deterministic template memo.`,
      };
    }
  }
  return { markdown: templateMemo(r, lang), engine: "template" };
}
