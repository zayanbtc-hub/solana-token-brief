import { NextResponse, type NextRequest } from "next/server";
import { researchToken } from "@/lib/agent";
import { writeBrief } from "@/lib/brief";
import { cached } from "@/lib/cache";
import { BriefError } from "@/lib/errors";
import type { BriefResponse } from "@/lib/types";

const SOURCES = [
  { name: "CoinGecko API / GeckoTerminal", url: "https://www.coingecko.com/en/api" },
  { name: "Solana RPC (getAccountInfo)", url: "https://solana.com/docs/rpc/http/getaccountinfo" },
];

export async function GET(req: NextRequest) {
  const address = (req.nextUrl.searchParams.get("address") ?? "").trim();
  if (!address) {
    return NextResponse.json(
      { error: { code: "INVALID_ADDRESS", message: "Paste a Solana token mint address to get a brief." } },
      { status: 400 },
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
    return NextResponse.json(body, { headers: { "cache-control": "public, max-age=30, s-maxage=60" } });
  } catch (e) {
    if (e instanceof BriefError) {
      return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.status });
    }
    console.error("[brief] unexpected error:", (e as Error)?.message);
    return NextResponse.json(
      { error: { code: "UPSTREAM", message: "Something went wrong building this brief. Try again in a moment." } },
      { status: 500 },
    );
  }
}
