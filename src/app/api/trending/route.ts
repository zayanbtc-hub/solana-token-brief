import { NextResponse } from "next/server";
import { coingecko } from "@/lib/coingecko";

// Tokens that are usually the quote side of a pool; skip them in the trending list.
const QUOTES = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

export async function GET() {
  try {
    const res = await coingecko.trendingPools();
    const seen = new Set<string>();
    const tokens: { address: string; label: string }[] = [];
    for (const p of res?.data ?? []) {
      const base = p.relationships.base_token.data.id.replace(/^solana_/, "");
      if (QUOTES.has(base) || seen.has(base)) continue;
      seen.add(base);
      tokens.push({ address: base, label: p.attributes.name.split(" / ")[0] });
      if (tokens.length >= 5) break;
    }
    return NextResponse.json({ tokens }, { headers: { "cache-control": "no-store", "netlify-cdn-cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ tokens: [] }, { headers: { "cache-control": "no-store", "netlify-cdn-cache-control": "no-store" } });
  }
}
