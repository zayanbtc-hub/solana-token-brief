export type Level = "ok" | "info" | "caution" | "high";

export interface Signal {
  id: string;
  level: Level;
  title: string;
  detail: string;
}

export interface PoolSummary {
  address: string;
  name: string;
  dex: string;
  liquidityUsd: number;
  volume24hUsd: number;
  priceChange24h: number | null;
  buys24h: number;
  sells24h: number;
  createdAt: string | null;
}

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface CrossCheckRow {
  field: string;
  coingecko: string;
  chain: string;
  match: boolean | null; // null = could not compare
}

export interface TraceStep {
  step: string;
  why: string;
  ms: number;
  ok: boolean;
}

/** Everything the agent collected. This is what the brief writer reads. */
export interface Facts {
  address: string;
  token: {
    name: string;
    symbol: string;
    imageUrl: string | null;
    coingeckoId: string | null;
    priceUsd: number | null;
    fdvUsd: number | null;
    marketCapUsd: number | null;
    decimals: number | null;
    supply: number | null;
    description: string | null;
    categories: string[];
    websites: string[];
    twitter: string | null;
  };
  gt: {
    score: number | null;
    details: Record<string, number> | null;
    verified: boolean;
  };
  liquidity: {
    poolCount: number;
    totalLiquidityUsd: number;
    totalVolume24hUsd: number;
    topPool: PoolSummary | null;
    pools: PoolSummary[];
    buys24h: number;
    sells24h: number;
    /** Pools dropped because their reported USD liquidity looks mispriced. */
    excludedPools: { name: string; liquidityUsd: number }[];
  };
  price: {
    timeframe: "day";
    candles: Candle[];
    change24h: number | null;
    change7d: number | null;
    change30d: number | null;
    high30d: number | null;
    low30d: number | null;
    fromHighPct: number | null;
    hourly: Candle[] | null; // only fetched when the agent decides it is useful
  };
  holders: {
    count: number | null;
    top10Pct: number | null;
    top11to20Pct: number | null;
    top21to40Pct: number | null;
    restPct: number | null;
    devHoldingPct: number | null;
    updatedAt: string | null;
  };
  safety: {
    cgMintAuthority: string | null; // "yes" | "no" | null
    cgFreezeAuthority: string | null;
    cgHoneypot: string | null;
    chain: {
      available: boolean;
      error: string | null;
      program: string | null;
      mintAuthority: string | null;
      freezeAuthority: string | null;
      supply: number | null;
      decimals: number | null;
      extensions: string[];
      riskyExtensions: { name: string; detail: string }[];
      slot: number | null;
    };
    crossCheck: CrossCheckRow[];
  };
  signals: Signal[];
}

export interface Brief {
  writer: string; // e.g. "rules-v1" or "openai:gpt-4o-mini"
  headline: string;
  verdict: { level: Level; label: string; summary: string };
  sections: { id: string; title: string; body: string }[];
}

export interface BriefResponse {
  facts: Facts;
  brief: Brief;
  trace: TraceStep[];
  generatedAt: string;
  sources: { name: string; url: string }[];
}
