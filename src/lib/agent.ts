import "server-only";
import { coingecko, type CgPool } from "./coingecko";
import { getMintFromChain, type ChainMint } from "./solana";
import { isSolanaAddress } from "./base58";
import { BriefError, UpstreamError } from "./errors";
import { num, usd, pct, compact, shortAddr } from "./format";
import type { Candle, CrossCheckRow, Facts, PoolSummary, Signal, TraceStep } from "./types";

const LOW_LIQUIDITY_USD = 10_000;
const THIN_LIQUIDITY_USD = 100_000;

class Tracer {
  steps: TraceStep[] = [];
  async run<T>(step: string, why: string, fn: () => Promise<T>): Promise<T> {
    const t0 = Date.now();
    try {
      const out = await fn();
      this.steps.push({ step, why, ms: Date.now() - t0, ok: true });
      return out;
    } catch (e) {
      this.steps.push({ step, why, ms: Date.now() - t0, ok: false });
      throw e;
    }
  }
  note(step: string, why: string) {
    this.steps.push({ step, why, ms: 0, ok: true });
  }
}

function rethrowCg(e: unknown): never {
  if (e instanceof UpstreamError && e.source === "coingecko") {
    if (e.status === 429)
      throw new BriefError("RATE_LIMITED", "CoinGecko rate limit hit. Give it a few seconds and try again.", 429);
    if (e.status === 401 || e.status === 403)
      throw new BriefError("CONFIG", "The server's CoinGecko API key was rejected. The site owner needs to check it.", 502);
    if (e.status === 500 && e.message.includes("not set"))
      throw new BriefError("CONFIG", "Server is missing its CoinGecko API key.", 500);
    throw new BriefError("UPSTREAM", "CoinGecko is having trouble right now. Try again in a moment.", 502);
  }
  if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))
    throw new BriefError("UPSTREAM", "CoinGecko took too long to answer. Try again.", 504);
  throw e;
}

function toPool(p: CgPool, tokenAddr: string): PoolSummary {
  const a = p.attributes;
  const isBase = p.relationships.base_token.data.id === `solana_${tokenAddr}`;
  const tx = a.transactions?.h24 ?? { buys: 0, sells: 0 };
  return {
    address: a.address,
    name: a.name,
    dex: p.relationships.dex?.data?.id ?? "unknown",
    liquidityUsd: num(a.reserve_in_usd) ?? 0,
    volume24hUsd: num(a.volume_usd?.h24) ?? 0,
    // Price change and buy/sell counts are reported for the pool's base token.
    priceChange24h: isBase ? num(a.price_change_percentage?.h24) : null,
    buys24h: isBase ? tx.buys : tx.sells,
    sells24h: isBase ? tx.sells : tx.buys,
    createdAt: a.pool_created_at,
  };
}

function candles(list: [number, number, number, number, number, number][] | undefined): Candle[] {
  return (list ?? [])
    .map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }))
    .sort((x, y) => x.t - y.t);
}

function changeOver(cs: Candle[], periods: number): number | null {
  if (cs.length < 2) return null;
  const last = cs[cs.length - 1].c;
  const ref = cs[Math.max(0, cs.length - 1 - periods)].o;
  return ref ? ((last - ref) / ref) * 100 : null;
}

function cgYesNo(v: string | null | undefined): string | null {
  if (v === "yes" || v === "no") return v;
  return null;
}

function crossCheck(
  cgMint: string | null,
  cgFreeze: string | null,
  cgSupply: number | null,
  cgDecimals: number | null,
  chain: ChainMint | null,
): CrossCheckRow[] {
  const auth = (field: string, cg: string | null, onchain: string | null | undefined): CrossCheckRow => {
    if (!chain?.isMint)
      return { field, coingecko: cg === null ? "unknown" : cg === "yes" ? "Active" : "None", chain: "unavailable", match: null };
    const chainActive = !!onchain;
    return {
      field,
      coingecko: cg === null ? "unknown" : cg === "yes" ? "Active" : "None",
      chain: chainActive ? `Active (${shortAddr(onchain)})` : "None (renounced)",
      match: cg === null ? null : (cg === "yes") === chainActive,
    };
  };
  const chainSupply =
    chain?.isMint && chain.supplyRaw !== null && chain.decimals !== null
      ? Number(chain.supplyRaw) / 10 ** chain.decimals
      : null;
  const supplyMatch =
    cgSupply !== null && chainSupply !== null
      ? Math.abs(cgSupply - chainSupply) <= Math.max(1, chainSupply * 0.001) // 0.1% tolerance: CG is indexed, chain is live
      : null;
  return [
    auth("Mint authority", cgMint, chain?.mintAuthority),
    auth("Freeze authority", cgFreeze, chain?.freezeAuthority),
    {
      field: "Total supply",
      coingecko: cgSupply !== null ? compact(cgSupply) : "unknown",
      chain: chainSupply !== null ? compact(chainSupply) : "unavailable",
      match: supplyMatch,
    },
    {
      field: "Decimals",
      coingecko: cgDecimals !== null ? String(cgDecimals) : "unknown",
      chain: chain?.isMint && chain.decimals !== null ? String(chain.decimals) : "unavailable",
      match: cgDecimals !== null && chain?.isMint ? cgDecimals === chain.decimals : null,
    },
  ];
}

/**
 * The research agent. It always pulls the token, its GeckoTerminal info and the
 * on-chain mint account, then decides which extra calls are worth making.
 */
export async function researchToken(rawAddress: string): Promise<{ facts: Facts; trace: TraceStep[] }> {
  const address = rawAddress.trim();
  if (!isSolanaAddress(address)) {
    throw new BriefError(
      "INVALID_ADDRESS",
      "That doesn't look like a Solana token address. It should be 32–44 base58 characters, like EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm.",
      400,
    );
  }

  const tr = new Tracer();

  // Step 1: three independent lookups in parallel.
  const [token, info, chainResult] = await Promise.all([
    tr
      .run("CoinGecko: token", "Name, price, FDV, market cap, 24h volume and the list of top pools", () =>
        coingecko.token(address),
      )
      .catch(rethrowCg),
    tr
      .run("CoinGecko: token info", "GT score, holder distribution, mint/freeze authority, honeypot flag", () =>
        coingecko.tokenInfo(address),
      )
      .catch(rethrowCg),
    tr
      .run("Solana RPC: getAccountInfo", "Read the mint account straight from chain to confirm authorities and supply", () =>
        getMintFromChain(address),
      )
      .then((c) => ({ chain: c, error: null as string | null }))
      .catch((e: unknown) => ({
        chain: null,
        error:
          e instanceof UpstreamError && e.status === 429
            ? "The public Solana RPC is rate-limiting right now, so the on-chain check was skipped."
            : "The Solana RPC didn't answer in time, so the on-chain check was skipped.",
      })),
  ]);
  const chain = chainResult.chain;

  if (!token) {
    if (chain && chain.exists && !chain.isMint) {
      throw new BriefError(
        "NOT_FOUND",
        "That address exists on Solana but it isn't a token mint (it might be a wallet or a pool). Paste the token's mint address instead.",
        404,
      );
    }
    if (chain?.isMint) {
      throw new BriefError(
        "NOT_FOUND",
        "This is a real token mint on Solana, but GeckoTerminal has no market data for it yet. It may be brand new or have no DEX pool.",
        404,
      );
    }
    throw new BriefError("NOT_FOUND", "No token found at that address on Solana.", 404);
  }

  const t = token.data.attributes;
  const i = info?.data.attributes;
  const topPoolIds = token.data.relationships?.top_pools?.data ?? [];

  // Step 2: only fetch pools if CoinGecko says the token trades anywhere.
  const pools: PoolSummary[] = [];
  const excluded: PoolSummary[] = [];
  if (topPoolIds.length > 0) {
    const p = await tr
      .run("CoinGecko: token pools", `Token has ${topPoolIds.length}+ pools listed, so pull liquidity and volume per pool`, () =>
        coingecko.tokenPools(address),
      )
      .catch(rethrowCg);
    const all = (p?.data ?? []).map((x) => toPool(x, address)).sort((a, b) => b.liquidityUsd - a.liquidityUsd);
    // Sanity check: a pool pairing a mispriced token with this one can report billions in
    // "liquidity". CoinGecko's token-level total counts this token's side of every pool, so a
    // real pool (both sides) can't be much more than ~2x that total.
    const tokenTotal = num(token.data.attributes.total_reserve_in_usd);
    for (const pool of all) {
      const overTotal = tokenTotal !== null && tokenTotal > 0 && pool.liquidityUsd > tokenTotal * 2.5;
      // Huge "liquidity" that almost nobody trades against is another mispricing tell.
      const deadWeight = pool.liquidityUsd > 1_000_000 && pool.liquidityUsd > pool.volume24hUsd * 300;
      if (overTotal || deadWeight) excluded.push(pool);
      else pools.push(pool);
    }
    if (excluded.length) {
      tr.note(
        "Drop mispriced pools",
        `${excluded.length} pool${excluded.length > 1 ? "s" : ""} reported more liquidity than the token has in total (e.g. ${excluded[0].name} at ${usd(excluded[0].liquidityUsd)}), so they were left out`,
      );
    }
  } else {
    tr.note("Skip pools and OHLCV", "No pools listed for this token, so there is no price history to fetch");
  }
  const topPool = pools[0] ?? null;

  // Step 3: price history from the deepest pool (only if one exists).
  let daily: Candle[] = [];
  let hourly: Candle[] | null = null;
  if (topPool) {
    const o = await tr
      .run("CoinGecko: daily OHLCV", `30 daily candles from the deepest pool (${topPool.name}, ${usd(topPool.liquidityUsd)} liquidity)`, () =>
        coingecko.ohlcv(topPool.address, "day", 30, address),
      )
      .catch(() => null); // price history is nice-to-have, not fatal
    daily = candles(o?.data.attributes.ohlcv_list);

    const ageDays = topPool.createdAt ? (Date.now() - Date.parse(topPool.createdAt)) / 86_400_000 : null;
    const bigMove = topPool.priceChange24h !== null && Math.abs(topPool.priceChange24h) >= 15;
    if (bigMove || daily.length < 3 || (ageDays !== null && ageDays < 3)) {
      const why = bigMove
        ? `Price moved ${pct(topPool.priceChange24h)} in 24h, so zoom into hourly candles to see when`
        : "Pool is too new for useful daily candles, so use hourly candles instead";
      const h = await tr
        .run("CoinGecko: hourly OHLCV", why, () => coingecko.ohlcv(topPool.address, "hour", 24, address))
        .catch(() => null);
      hourly = h ? candles(h.data.attributes.ohlcv_list) : null;
    }
    if (topPool.liquidityUsd < LOW_LIQUIDITY_USD) {
      tr.note("Flag low liquidity", `Deepest pool holds only ${usd(topPool.liquidityUsd)}, under the $10K line`);
    }
  }

  // Assemble facts.
  const price = num(t.price_usd);
  const supply = num(t.normalized_total_supply);
  const dist = i?.holders?.distribution_percentage ?? null;
  const chainSupply =
    chain?.isMint && chain.supplyRaw !== null && chain.decimals !== null
      ? Number(chain.supplyRaw) / 10 ** chain.decimals
      : null;
  const highs = daily.map((c) => c.h);
  const high30d = highs.length ? Math.max(...highs) : null;
  const low30d = daily.length ? Math.min(...daily.map((c) => c.l)) : null;
  const lastClose = daily.length ? daily[daily.length - 1].c : price;

  const facts: Facts = {
    address,
    token: {
      name: t.name,
      symbol: t.symbol,
      imageUrl: t.image_url && t.image_url !== "missing.png" ? t.image_url : null,
      coingeckoId: t.coingecko_coin_id,
      priceUsd: price,
      fdvUsd: num(t.fdv_usd),
      marketCapUsd: num(t.market_cap_usd),
      decimals: t.decimals ?? null,
      supply,
      description: i?.description?.trim() || null,
      categories: i?.categories ?? [],
      websites: i?.websites ?? [],
      twitter: i?.twitter_handle ?? null,
    },
    gt: {
      score: i?.gt_score ?? null,
      details: i?.gt_score_details ?? null,
      verified: !!i?.gt_verified,
    },
    liquidity: {
      poolCount: pools.length,
      // Prefer CoinGecko's token-level aggregates; fall back to summing the listed pools.
      totalLiquidityUsd: num(t.total_reserve_in_usd) ?? pools.reduce((s, p) => s + p.liquidityUsd, 0),
      totalVolume24hUsd: num(t.volume_usd?.h24) ?? pools.reduce((s, p) => s + p.volume24hUsd, 0),
      topPool,
      pools: pools.slice(0, 6),
      buys24h: pools.reduce((s, p) => s + p.buys24h, 0),
      sells24h: pools.reduce((s, p) => s + p.sells24h, 0),
      excludedPools: excluded.map((p) => ({ name: p.name, liquidityUsd: p.liquidityUsd })),
    },
    price: {
      timeframe: "day",
      candles: daily,
      change24h: topPool?.priceChange24h ?? changeOver(daily, 1),
      change7d: changeOver(daily, 7),
      change30d: changeOver(daily, 30),
      high30d,
      low30d,
      fromHighPct: high30d && lastClose ? ((lastClose - high30d) / high30d) * 100 : null,
      hourly,
    },
    holders: {
      count: i?.holders?.count ?? null,
      top10Pct: num(dist?.top_10),
      top11to20Pct: num(dist?.["11_20"]),
      top21to40Pct: num(dist?.["21_40"]),
      restPct: num(dist?.rest),
      devHoldingPct: num(i?.developer_holding_percentage),
      updatedAt: i?.holders?.last_updated ?? null,
    },
    safety: {
      cgMintAuthority: cgYesNo(i?.mint_authority),
      cgFreezeAuthority: cgYesNo(i?.freeze_authority),
      cgHoneypot: typeof i?.is_honeypot === "boolean" ? (i.is_honeypot ? "yes" : "no") : (i?.is_honeypot ?? null),
      chain: {
        available: !!chain?.isMint,
        error: chainResult.error,
        program: chain?.program ?? null,
        mintAuthority: chain?.mintAuthority ?? null,
        freezeAuthority: chain?.freezeAuthority ?? null,
        supply: chainSupply,
        decimals: chain?.decimals ?? null,
        extensions: chain?.extensions ?? [],
        riskyExtensions: chain?.riskyExtensions ?? [],
        slot: chain?.slot ?? null,
      },
      crossCheck: crossCheck(cgYesNo(i?.mint_authority), cgYesNo(i?.freeze_authority), supply, t.decimals ?? null, chain),
    },
    signals: [],
  };
  facts.signals = deriveSignals(facts);
  tr.note("Score signals", `${facts.signals.filter((s) => s.level === "high" || s.level === "caution").length} risk flags from ${facts.signals.length} checks`);
  return { facts, trace: tr.steps };
}

export function deriveSignals(f: Facts): Signal[] {
  const s: Signal[] = [];
  const c = f.safety.chain;

  // Authorities: trust the chain when we have it, else CoinGecko.
  const mintActive = c.available ? !!c.mintAuthority : f.safety.cgMintAuthority === "yes";
  const freezeActive = c.available ? !!c.freezeAuthority : f.safety.cgFreezeAuthority === "yes";
  const authKnown = c.available || f.safety.cgMintAuthority !== null;
  if (authKnown) {
    s.push(
      mintActive
        ? { id: "mint", level: "caution", title: "Mint authority is active", detail: "Someone can still create new tokens, which can dilute holders. Normal for stablecoins and some project tokens, a red flag for a memecoin." }
        : { id: "mint", level: "ok", title: "Mint authority renounced", detail: "No one can create more of this token." },
    );
    s.push(
      freezeActive
        ? { id: "freeze", level: "caution", title: "Freeze authority is active", detail: "Someone can freeze token accounts so holders can't move or sell. Common for regulated stablecoins, risky for anything else." }
        : { id: "freeze", level: "ok", title: "No freeze authority", detail: "No one can freeze holders' token accounts." },
    );
  }

  for (const r of c.riskyExtensions) {
    const high = ["permanentDelegate", "nonTransferable", "pausableConfig", "defaultAccountState"].includes(r.name);
    s.push({ id: `ext-${r.name}`, level: high ? "high" : "caution", title: `Token-2022 extension: ${r.name}`, detail: r.detail });
  }

  if (f.safety.cgHoneypot === "yes") {
    s.push({ id: "honeypot", level: "high", title: "Flagged as a possible honeypot", detail: "GeckoTerminal's checks suggest buyers may not be able to sell." });
  }
  const { buys24h, sells24h } = f.liquidity;
  if (buys24h >= 20 && sells24h === 0) {
    s.push({ id: "nosells", level: "high", title: "Buys but no sells in 24h", detail: `${buys24h} buys and zero sells across its pools. That pattern can mean selling is blocked.` });
  }

  const top = f.liquidity.topPool;
  if (!top) {
    s.push({ id: "nopool", level: "high", title: "No trading pools found", detail: "There's no DEX liquidity to buy or sell against." });
  } else if (top.liquidityUsd < LOW_LIQUIDITY_USD) {
    s.push({ id: "liq", level: "high", title: "Very low liquidity", detail: `The deepest pool holds ${usd(top.liquidityUsd)}. Even small trades will move the price a lot.` });
  } else if (top.liquidityUsd < THIN_LIQUIDITY_USD) {
    s.push({ id: "liq", level: "caution", title: "Thin liquidity", detail: `The deepest pool holds ${usd(top.liquidityUsd)}. Larger trades will have noticeable slippage.` });
  } else if (f.liquidity.totalLiquidityUsd >= 1_000_000) {
    s.push({ id: "liq", level: "ok", title: "Deep liquidity", detail: `${usd(f.liquidity.totalLiquidityUsd)} of liquidity across its pools.` });
  } else {
    s.push({ id: "liq", level: "info", title: "Moderate liquidity", detail: `${usd(f.liquidity.totalLiquidityUsd)} of liquidity across its pools.` });
  }

  if (f.liquidity.totalLiquidityUsd > 0) {
    const turnover = f.liquidity.totalVolume24hUsd / f.liquidity.totalLiquidityUsd;
    if (turnover > 10) {
      s.push({ id: "turnover", level: "caution", title: "Volume is very high versus liquidity", detail: `24h volume is ${turnover.toFixed(0)}x the pool liquidity. That can mean a hype spike or wash trading.` });
    }
  }

  if (top?.createdAt) {
    const ageDays = (Date.now() - Date.parse(top.createdAt)) / 86_400_000;
    if (ageDays < 3) {
      s.push({ id: "age", level: "caution", title: "Very new pool", detail: `The main pool is ${ageDays < 1 ? "less than a day" : `${Math.floor(ageDays)} days`} old. New tokens are the most volatile and the most often rugged.` });
    }
  }

  const t10 = f.holders.top10Pct;
  if (t10 !== null) {
    if (t10 > 80) s.push({ id: "holders", level: "high", title: "Supply is highly concentrated", detail: `The top 10 wallets hold ${t10.toFixed(1)}% of supply. Some may be pools, exchanges or locked contracts, but a few wallets could move the price.` });
    else if (t10 > 50) s.push({ id: "holders", level: "caution", title: "Concentrated holders", detail: `The top 10 wallets hold ${t10.toFixed(1)}% of supply (this can include pools and exchange wallets).` });
    else s.push({ id: "holders", level: "ok", title: "Holders fairly spread out", detail: `The top 10 wallets hold ${t10.toFixed(1)}% of supply.` });
  }
  if (f.holders.devHoldingPct !== null && f.holders.devHoldingPct > 10) {
    s.push({ id: "dev", level: "caution", title: "Developer wallet holds a big share", detail: `The deployer wallet holds ${f.holders.devHoldingPct.toFixed(1)}% of supply.` });
  }

  const gt = f.gt.score;
  if (gt !== null) {
    if (gt < 30) s.push({ id: "gt", level: "high", title: `Low GT score (${gt.toFixed(0)}/100)`, detail: "GeckoTerminal's trust score, built from pool, transaction, holder and info checks, is weak." });
    else if (gt < 50) s.push({ id: "gt", level: "caution", title: `Middling GT score (${gt.toFixed(0)}/100)`, detail: "GeckoTerminal's trust score is below average." });
    else s.push({ id: "gt", level: gt >= 70 ? "ok" : "info", title: `GT score ${gt.toFixed(0)}/100`, detail: "GeckoTerminal's trust score from pool, transaction, holder and info checks." });
  }

  if (f.price.fromHighPct !== null && f.price.fromHighPct < -60) {
    s.push({ id: "drawdown", level: "caution", title: "Far below its 30-day high", detail: `Trading ${Math.abs(f.price.fromHighPct).toFixed(0)}% under the 30-day high.` });
  }

  const mism = f.safety.crossCheck.filter((r) => r.match === false && r.field !== "Total supply");
  if (mism.length) {
    s.push({ id: "mismatch", level: "caution", title: "Data sources disagree", detail: `CoinGecko and the chain disagree on: ${mism.map((r) => r.field.toLowerCase()).join(", ")}. The chain is the live source of truth.` });
  }
  if (!c.available && c.error) {
    s.push({ id: "rpc", level: "info", title: "On-chain check skipped", detail: c.error });
  }
  const order = { high: 0, caution: 1, info: 2, ok: 3 } as const;
  return s.sort((a, b) => order[a.level] - order[b.level]);
}
