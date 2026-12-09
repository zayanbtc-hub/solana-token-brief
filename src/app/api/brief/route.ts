import { NextResponse, type NextRequest } from "next/server";
import { researchToken } from "@/lib/agent";
import { writeBrief } from "@/lib/brief";
import { cached } from "@/lib/cache";
import { BriefError } from "@/lib/errors";
import type { BriefResponse } from "@/lib/types";

// Netlify's CDN caches responses from the Next.js server handler but does not vary
// on the ?address= query, so a cached brief for one token could be served for
// another. Tell the CDN not to store /api responses (the in-memory cache still
// avoids repeat upstream calls within 60s).
const NO_CDN_CACHE = {
  "cache-control": "no-store",
  "netlify-cdn-cache-control": "no-store",
};

const SOURCES = [
  { name: "CoinGecko API / GeckoTerminal", url: "https://www.coingecko.com/en/api" },
  { name: "Solana RPC (getAccountInfo)", url: "https://solana.com/docs/rpc/http/getaccountinfo" },
];

export async function GET(req: NextRequest) {
  const address = (req.nextUrl.searchParams.get("address") ?? "").trim();
  if (!address) {
    return NextResponse.json(
      { error: { code: "INVALID_ADDRESS", message: "Paste a Solana token mint address to get a brief." } },
      { status: 400, headers: NO_CDN_CACHE },
    );
  }
  try {
    const body = await cached<BriefResponse>(`brief:${address}`, 60_000, async () => {
      const { facts, trace } = await researchToken(address);
      const t0 = Date.now();
      const brief = await writeBrief(facts);
      trace.push({ step: `Write brief (${brief.writer})`, why: "Turn the facts into plain English", ms: Date.now() - t0, ok: true });
      return { facts, brief, trace, generatedAt: new Date().toISOString(), sources: SOURCES };
    });
    return NextResponse.json(body, { headers: NO_CDN_CACHE });
  } catch (e) {
    if (e instanceof BriefError) {
      return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.status, headers: NO_CDN_CACHE });
    }
    console.error("[brief] unexpected error:", (e as Error)?.message);
    return NextResponse.json(
      { error: { code: "UPSTREAM", message: "Something went wrong building this brief. Try again in a moment." } },
      { status: 500, headers: NO_CDN_CACHE },
    );
  }
}
