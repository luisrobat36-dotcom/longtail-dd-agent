import { NextRequest, NextResponse } from "next/server";
import { runDueDiligence } from "@/lib/agent";
import type { Lang } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60; // Vercel: allow slow public-API retries

async function handle(query: string | null, langRaw: string | null) {
  const q = (query ?? "").trim();
  if (!q || q.length > 64) {
    return NextResponse.json({ error: "Provide ?q=<mint address or ticker>" }, { status: 400 });
  }
  const lang: Lang = langRaw === "pt" ? "pt" : "en";
  try {
    const report = await runDueDiligence(q, lang);
    return NextResponse.json(report, { headers: { "cache-control": "s-maxage=60, stale-while-revalidate=300" } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 422 });
  }
}

export async function GET(req: NextRequest) {
  const u = req.nextUrl;
  return handle(u.searchParams.get("q"), u.searchParams.get("lang"));
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  return handle(body.q ?? body.query ?? null, body.lang ?? null);
}
