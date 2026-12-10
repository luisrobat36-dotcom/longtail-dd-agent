"use client";

import { useState, type ReactNode } from "react";
import type { Report } from "@/lib/types";

const EXAMPLES = [
  { label: "JUP (mint)", q: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
  { label: "BONK", q: "BONK" },
  { label: "WIF", q: "WIF" },
  { label: "PYTH", q: "PYTH" },
];

function Attribution() {
  return (
    <span className="attr">
      Data by{" "}
      <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
        CoinGecko
      </a>
    </span>
  );
}

// --- tiny, safe markdown renderer (headings, bullets, links, bold, italics) ---
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|_([^_]+)_/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) {
      const href = m[2];
      const safe = href.startsWith("https://") || href.startsWith("#") ? href : "#";
      out.push(
        <a key={`${key}-${i++}`} href={safe} target={safe.startsWith("#") ? undefined : "_blank"} rel="noreferrer">
          {m[1]}
        </a>
      );
    } else if (m[3]) out.push(<b key={`${key}-${i++}`}>{m[3]}</b>);
    else if (m[4]) out.push(<i key={`${key}-${i++}`}>{m[4]}</i>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Markdown({ md }: { md: string }) {
  const blocks: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flush = (k: number) => {
    if (list.length) blocks.push(<ul key={`ul${k}`}>{list}</ul>);
    list = [];
  };
  md.split("\n").forEach((raw, k) => {
    const line = raw.trimEnd();
    if (/^\s*[-*] /.test(line)) {
      list.push(<li key={k}>{inline(line.replace(/^\s*[-*] /, ""), `l${k}`)}</li>);
      return;
    }
    flush(k);
    if (!line.trim()) return;
    if (line.startsWith("### ")) blocks.push(<h3 key={k}>{inline(line.slice(4), `h${k}`)}</h3>);
    else if (line.startsWith("## ")) blocks.push(<h2 key={k}>{inline(line.slice(3), `h${k}`)}</h2>);
    else if (line.startsWith("# ")) blocks.push(<h2 key={k}>{inline(line.slice(2), `h${k}`)}</h2>);
    else blocks.push(<p key={k}>{inline(line, `p${k}`)}</p>);
  });
  flush(99999);
  return <div className="memo">{blocks}</div>;
}

function Sparkline({ data }: { data: { t: number; close: number }[] }) {
  if (data.length < 2) return null;
  const w = 600, h = 90;
  const ys = data.map((d) => d.close);
  const min = Math.min(...ys), max = Math.max(...ys);
  const pts = data
    .map((d, i) => `${(i / (data.length - 1)) * w},${h - ((d.close - min) / (max - min || 1)) * (h - 8) - 4}`)
    .join(" ");
  const up = ys[ys.length - 1] >= ys[0];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} preserveAspectRatio="none" aria-label="price history">
      <polyline points={pts} fill="none" stroke={up ? "#51cf66" : "#ff5d5d"} strokeWidth="2" />
    </svg>
  );
}

const fmt = (n: number | null) =>
  n === null ? "n/a" : n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(2)}`;

export default function Home() {
  const [q, setQ] = useState("");
  const [lang, setLang] = useState<"en" | "pt">("en");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [r, setR] = useState<Report | null>(null);

  async function run(query: string) {
    if (!query.trim()) return;
    setLoading(true); setErr(null); setR(null);
    try {
      const res = await fetch(`/api/analyze?q=${encodeURIComponent(query.trim())}&lang=${lang}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setR(json);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const fact = (k: string) => r?.facts.find((f) => f.key === k);
  const src = (id: string) => r?.sources.find((s) => s.id === id);
  const linkOf = (id: string) => {
    const s = src(id);
    if (!s) return "#";
    return s.provider === "geckoterminal-public" ? s.apiUrl : s.webUrl ?? s.apiUrl;
  };
  const Kpi = ({ k, label }: { k: string; label: string }) => {
    const f = fact(k);
    return (
      <div className="kpi">
        <span>{label}</span>
        {f ? <a href={linkOf(f.sourceId)} target="_blank" rel="noreferrer">{f.display}</a> : "n/a"}
      </div>
    );
  };

  return (
    <main>
      <h1>Token Due-Diligence Agent</h1>
      <p className="sub">
        Paste a Solana mint address or ticker. The agent pulls price history, liquidity, holders, onchain security and comparables, then writes a memo where every number links to its source. <Attribution />
      </p>
      <form onSubmit={(e) => { e.preventDefault(); run(q); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Mint address or ticker, e.g. JUP" aria-label="token" />
        <select value={lang} onChange={(e) => setLang(e.target.value as "en" | "pt")} aria-label="memo language">
          <option value="en">English memo</option>
          <option value="pt">Memo em português</option>
        </select>
        <button disabled={loading}>{loading ? "Researching…" : "Run due diligence"}</button>
      </form>
      <div className="chips">
        {EXAMPLES.map((e) => (
          <button key={e.q} className="chip" onClick={() => { setQ(e.q); run(e.q); }} disabled={loading}>{e.label}</button>
        ))}
      </div>

      {loading && <div className="card muted">Agent is calling CoinGecko onchain endpoints and Solana RPC (public API is rate-limited, this can take 10–30s)…</div>}
      {err && <div className="card err">Error: {err}</div>}

      {r && (
        <>
          <div className="card">
            <div className="head">
              {r.imageUrl && <img src={r.imageUrl} alt="" />}
              <div>
                <b style={{ fontSize: 20 }}>{r.name} ({r.symbol})</b>
                <div className="muted"><code>{r.mint}</code> · <a href={`https://solscan.io/token/${r.mint}`} target="_blank" rel="noreferrer">Solscan</a> · <a href={`https://www.geckoterminal.com/solana/tokens/${r.mint}`} target="_blank" rel="noreferrer">GeckoTerminal</a>{r.coingeckoCoinId && <> · <a href={`https://www.coingecko.com/en/coins/${r.coingeckoCoinId}`} target="_blank" rel="noreferrer">CoinGecko</a></>}</div>
              </div>
              <div className="risk" id="risk-rules">
                <span className="muted">Risk score</span><br />
                <b className={r.riskScore >= 50 ? "error" : r.riskScore >= 25 ? "warn" : "ok"}>{r.riskScore}/100</b>
              </div>
            </div>
            <div className="grid">
              <Kpi k="price_usd" label="Price" />
              <Kpi k="fdv_usd" label="FDV" />
              <Kpi k="liquidity_usd" label="Liquidity" />
              <Kpi k="volume_24h_usd" label="24h volume" />
              <Kpi k="holders_top10" label="Top-10 holders" />
              <Kpi k="mint_authority" label="Mint authority" />
              <Kpi k="freeze_authority" label="Freeze authority" />
              <Kpi k="change_period" label="Price change (history)" />
            </div>
            <div style={{ marginTop: 12 }}>
              <Sparkline data={r.priceHistory} />
              <div className="muted">Daily close, deepest pool · <Attribution /></div>
            </div>
            {r.candidates.length > 1 && (
              <p className="muted">Ticker matched several tokens; analysed the most liquid. Others: {r.candidates.slice(1).map((c) => (
                <button key={c.address} className="chip" onClick={() => { setQ(c.address); run(c.address); }}>{c.symbol} {c.address.slice(0, 4)}…</button>
              ))}</p>
            )}
          </div>

          <div className="card">
            <Markdown md={r.memo} />
            <p className="muted">Memo engine: {r.memoEngine === "gemini" ? "Google Gemini (numbers constrained to cited facts)" : "deterministic template"} · <Attribution /></p>
          </div>

          <div className="card" id="flags">
            <b>Rule-based flags</b>
            <ul>
              {r.flags.map((f, i) => (
                <li key={i} className={f.level === "high" ? "error" : f.level === "medium" ? "warn" : f.level === "ok" ? "ok" : ""}>
                  [{f.level}] {f.text[r.lang]}
                </li>
              ))}
            </ul>
            <p className="muted">Score weights: high 25, medium 10, low 3 (capped at 100).</p>
          </div>

          {r.pools.length > 0 && (
            <div className="card">
              <b>Top pools</b> <Attribution />
              <table><thead><tr><th>Pool</th><th>DEX</th><th>Liquidity</th><th>24h vol</th><th>Created</th></tr></thead>
                <tbody>{r.pools.map((p) => (
                  <tr key={p.address}><td><a href={p.webUrl} target="_blank" rel="noreferrer">{p.name}</a></td><td>{p.dex}</td><td>{fmt(p.reserveUsd)}</td><td>{fmt(p.volume24hUsd)}</td><td>{p.createdAt?.slice(0, 10) ?? "n/a"}</td></tr>
                ))}</tbody></table>
            </div>
          )}

          {r.comparables.length > 0 && (
            <div className="card">
              <b>Comparables</b> <span className="muted">(top Solana pools by 24h volume, closest FDV)</span> <Attribution />
              <table><thead><tr><th>Token</th><th>FDV</th><th>24h vol</th><th>24h %</th><th>Pool liquidity</th></tr></thead>
                <tbody>{r.comparables.map((c) => (
                  <tr key={c.address}><td><a href={c.poolUrl} target="_blank" rel="noreferrer">{c.symbol}</a></td><td>{fmt(c.fdvUsd)}</td><td>{fmt(c.volume24hUsd)}</td><td>{c.priceChange24h === null ? "n/a" : `${c.priceChange24h.toFixed(1)}%`}</td><td>{fmt(c.reserveUsd)}</td></tr>
                ))}</tbody></table>
            </div>
          )}

          <div className="card">
            <details>
              <summary><b>Facts ({r.facts.length}) & sources ({r.sources.length})</b></summary>
              <table><thead><tr><th>ID</th><th>Fact</th><th>Value</th><th>Source</th></tr></thead>
                <tbody>{r.facts.map((f) => (
                  <tr key={f.id}><td>{f.id}</td><td>{f.label}</td><td>{f.display}</td><td><a href={linkOf(f.sourceId)} target="_blank" rel="noreferrer">{f.sourceId}</a></td></tr>
                ))}</tbody></table>
              <table style={{ marginTop: 12 }}><thead><tr><th>ID</th><th>Source</th><th>Endpoint</th></tr></thead>
                <tbody>{r.sources.map((s) => (
                  <tr key={s.id}><td>{s.id}</td><td>{s.webUrl ? <a href={s.webUrl} target="_blank" rel="noreferrer">{s.label}</a> : s.label}</td><td><code>{s.apiUrl}</code></td></tr>
                ))}</tbody></table>
            </details>
            <details style={{ marginTop: 10 }}>
              <summary><b>Agent trace</b></summary>
              <ol className="trace">{r.trace.map((t, i) => (
                <li key={i}><span className={t.status}>{t.status}</span> {t.step} ({t.ms} ms): {t.detail}</li>
              ))}</ol>
              {r.warnings.length > 0 && <ul className="muted">{r.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
            </details>
            <p className="muted">Data source: {r.provider === "coingecko-pro" ? "CoinGecko Pro onchain API" : "CoinGecko GeckoTerminal public onchain API"} + Solana mainnet RPC · generated {new Date(r.generatedAt).toLocaleString()}</p>
          </div>
        </>
      )}

      <footer className="muted">
        Not financial advice. Built for the Superteam × CoinGecko “Long Tail: AI Agents” track. <Attribution />
      </footer>
    </main>
  );
}
