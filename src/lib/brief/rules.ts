import { compact, pct, usd } from "../format";
import type { Brief, Facts, Level } from "../types";
import type { BriefWriter } from "./writer";

function firstSentences(text: string, max = 2): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const parts = clean.match(/[^.!?]+[.!?]+/g) ?? [clean];
  return parts.slice(0, max).join(" ").trim();
}

export function verdictFor(f: Facts): Brief["verdict"] {
  const high = f.signals.filter((s) => s.level === "high");
  const caution = f.signals.filter((s) => s.level === "caution");
  let level: Level = "ok";
  let label = "No major red flags found";
  if (high.length) {
    level = "high";
    label = high.length > 1 ? `${high.length} high-risk signals` : "High-risk signal found";
  } else if (caution.length >= 2) {
    level = "caution";
    label = `${caution.length} things to watch`;
  } else if (caution.length === 1) {
    level = "caution";
    label = "Mostly clean, one thing to watch";
  }
  const lc = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
  const flags = [...high, ...caution].map((s) => lc(s.title));
  const positives = f.signals.filter((s) => s.level === "ok").map((s) => lc(s.title));
  let summary: string;
  if (flags.length) {
    summary = `Flags: ${flags.join("; ")}.`;
    if (positives.length) summary += ` On the plus side: ${positives.slice(0, 3).join("; ")}.`;
  } else {
    summary = `The checks came back clean: ${positives.slice(0, 4).join("; ")}.`;
  }
  summary += " These are risk signals from public data, not a recommendation to buy or sell.";
  return { level, label, summary };
}

/** Deterministic brief writer. Same facts in, same words out. */
export const rulesWriter: BriefWriter = {
  name: "rules-v1",
  async write(f: Facts): Promise<Brief> {
    const t = f.token;
    const sections: Brief["sections"] = [];

    // What it is
    let what = `${t.name} (${t.symbol}) is an SPL token on Solana`;
    if (f.safety.chain.program === "spl-token-2022") what += " using the newer Token-2022 program";
    what += ".";
    if (t.description) what += ` ${firstSentences(t.description)}`;
    if (t.categories.length) what += ` GeckoTerminal files it under ${t.categories.slice(0, 3).join(", ")}.`;
    if (t.priceUsd !== null) {
      what += ` It trades around ${usd(t.priceUsd, { precise: true })}`;
      const cap = t.marketCapUsd ?? t.fdvUsd;
      if (cap) what += ` with a ${t.marketCapUsd ? "market cap" : "fully diluted value"} near ${usd(cap)}`;
      what += ".";
    }
    sections.push({ id: "what", title: "What it is", body: what });

    // Liquidity
    const L = f.liquidity;
    let liq: string;
    if (!L.topPool) {
      liq = "GeckoTerminal lists no trading pools for this token, so there is nothing to trade against right now.";
    } else {
      liq = `CoinGecko counts ${usd(L.totalLiquidityUsd)} of ${t.symbol} liquidity across its pools, with ${usd(L.totalVolume24hUsd)} traded in the last 24 hours. The deepest pool is ${L.topPool.name} on ${L.topPool.dex} with ${usd(L.topPool.liquidityUsd)}.`;
      if (L.buys24h + L.sells24h > 0)
        liq += ` There were ${compact(L.buys24h)} buys and ${compact(L.sells24h)} sells in 24h.`;
      if (L.excludedPools.length)
        liq += ` ${L.excludedPools.length} pool${L.excludedPools.length > 1 ? "s were" : " was"} left out because ${L.excludedPools.length > 1 ? "their" : "its"} reported liquidity looked mispriced (e.g. ${L.excludedPools[0].name} claiming ${usd(L.excludedPools[0].liquidityUsd)}).`;
      if (L.topPool.liquidityUsd < 10_000) liq += " That is very thin: a few hundred dollars can move the price.";
    }
    sections.push({ id: "liquidity", title: "Liquidity & volume", body: liq });

    // Price
    const P = f.price;
    let px: string;
    if (!P.candles.length) {
      px = "Not enough trading history for a price chart yet.";
    } else {
      const bits = [
        P.change24h !== null ? `${pct(P.change24h)} over 24h` : null,
        P.change7d !== null ? `${pct(P.change7d)} over 7 days` : null,
        P.change30d !== null ? `${pct(P.change30d)} over ${Math.min(30, P.candles.length)} days` : null,
      ].filter(Boolean);
      px = `Price moved ${bits.join(", ")}.`;
      if (P.high30d !== null && P.low30d !== null)
        px += ` The 30-day range is ${usd(P.low30d, { precise: true })} to ${usd(P.high30d, { precise: true })}`;
      if (P.fromHighPct !== null) px += `, and it sits ${Math.abs(P.fromHighPct).toFixed(0)}% below that high.`;
      else px += ".";
      if (P.hourly?.length) {
        const hs = P.hourly;
        const biggest = hs.reduce((m, c) => (Math.abs(c.c - c.o) / c.o > Math.abs(m.c - m.o) / m.o ? c : m), hs[0]);
        const move = ((biggest.c - biggest.o) / biggest.o) * 100;
        px += ` The agent zoomed into hourly candles: the biggest single hour was ${pct(move)} at ${new Date(biggest.t * 1000).toISOString().slice(11, 16)} UTC.`;
      }
    }
    sections.push({ id: "price", title: "Price action", body: px });

    // Holders
    const H = f.holders;
    let hold: string;
    if (H.top10Pct === null && H.count === null) {
      hold = "GeckoTerminal has no holder data for this token yet.";
    } else {
      hold = H.count !== null ? `About ${compact(H.count)} wallets hold it. ` : "";
      if (H.top10Pct !== null)
        hold += `The top 10 wallets own ${H.top10Pct.toFixed(1)}% of supply, the next 10 own ${H.top11to20Pct?.toFixed(1) ?? "?"}%, and everyone outside the top 40 owns ${H.restPct?.toFixed(1) ?? "?"}%.`;
      hold += " Top wallets often include liquidity pools and exchanges, so concentration can look worse than it is.";
    }
    sections.push({ id: "holders", title: "Holder concentration", body: hold });

    // Safety
    const C = f.safety.chain;
    let safe: string;
    if (C.available) {
      safe = `Read straight from the Solana mint account: mint authority is ${C.mintAuthority ? "still active" : "renounced"} and freeze authority is ${C.freezeAuthority ? "still active" : "not set"}.`;
      const agree = f.safety.crossCheck.filter((r) => r.match === true).length;
      const disagree = f.safety.crossCheck.filter((r) => r.match === false);
      safe += disagree.length
        ? ` CoinGecko and the chain disagree on ${disagree.map((r) => r.field.toLowerCase()).join(", ")}.`
        : ` CoinGecko's data matches the chain on all ${agree} checks it could compare${agree < f.safety.crossCheck.length ? ` (CoinGecko had no value for the other ${f.safety.crossCheck.length - agree})` : ""}.`;
      if (C.riskyExtensions.length)
        safe += ` It also uses Token-2022 features that change transfers: ${C.riskyExtensions.map((r) => r.detail).join(" ")}`;
    } else {
      safe = `${C.error ?? "The on-chain check was unavailable."} CoinGecko reports mint authority ${f.safety.cgMintAuthority ?? "unknown"} and freeze authority ${f.safety.cgFreezeAuthority ?? "unknown"}.`;
    }
    if (f.safety.cgHoneypot === "yes") safe += " GeckoTerminal flags it as a possible honeypot.";
    else if (f.safety.cgHoneypot === "no") safe += " GeckoTerminal's honeypot check came back clear.";
    else safe += " GeckoTerminal has no honeypot verdict for it.";
    sections.push({ id: "safety", title: "Safety checks", body: safe });

    const verdict = verdictFor(f);
    const headline = `${t.symbol}: ${verdict.label.toLowerCase()}`;
    return { writer: this.name, headline, verdict, sections };
  },
};
