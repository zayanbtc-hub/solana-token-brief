import "server-only";
import { cached } from "./cache";
import { UpstreamError } from "./errors";

const BASE = "https://pro-api.coingecko.com/api/v3";
const TTL_MS = 60_000;

function apiKey(): string {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new UpstreamError("coingecko", 500, "COINGECKO_API_KEY is not set");
  return key;
}

/** Server-only GET against the CoinGecko Pro API, cached briefly. Returns null on 404. */
export async function cgGet<T>(path: string, ttlMs = TTL_MS): Promise<T | null> {
  return cached(`cg:${path}`, ttlMs, async () => {
    const res = await fetch(`${BASE}${path}`, {
      headers: { "x-cg-pro-api-key": apiKey(), accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new UpstreamError("coingecko", res.status, `CoinGecko returned HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  });
}

// ---- Response shapes (only the fields we use) ----

export type TxWindow = { buys: number; sells: number; buyers: number; sellers: number };

export interface CgToken {
  data: {
    attributes: {
      address: string;
      name: string;
      symbol: string;
      decimals: number;
      image_url: string | null;
      coingecko_coin_id: string | null;
      total_supply: string | null;
      normalized_total_supply: string | null;
      price_usd: string | null;
      fdv_usd: string | null;
      market_cap_usd: string | null;
      total_reserve_in_usd: string | null;
      volume_usd: { h24: string | null };
    };
    relationships?: { top_pools?: { data: { id: string }[] } };
  };
}

export interface CgTokenInfo {
  data: {
    attributes: {
      description: string | null;
      websites: string[];
      twitter_handle: string | null;
      telegram_handle: string | null;
      gt_score: number | null;
      gt_score_details?: Record<string, number> | null;
      gt_verified?: boolean;
      categories: string[];
      holders?: {
        count: number | null;
        distribution_percentage?: Record<string, string | null> | null;
        last_updated?: string | null;
      } | null;
      mint_authority?: string | null;
      freeze_authority?: string | null;
      is_honeypot?: string | boolean | null;
      developer_address?: string | null;
      developer_holding_percentage?: string | null;
    };
  };
}

export interface CgPool {
  id: string;
  attributes: {
    address: string;
    name: string;
    pool_created_at: string | null;
    reserve_in_usd: string | null;
    base_token_price_usd: string | null;
    price_change_percentage: Record<string, string | null>;
    transactions: Record<string, TxWindow>;
    volume_usd: Record<string, string | null>;
  };
  relationships: {
    base_token: { data: { id: string } };
    quote_token: { data: { id: string } };
    dex: { data: { id: string } };
  };
}

export interface CgPools {
  data: CgPool[];
}

export interface CgOhlcv {
  data: { attributes: { ohlcv_list: [number, number, number, number, number, number][] } };
}

const net = "/onchain/networks/solana";

export const coingecko = {
  token: (addr: string) => cgGet<CgToken>(`${net}/tokens/${addr}`),
  tokenInfo: (addr: string) => cgGet<CgTokenInfo>(`${net}/tokens/${addr}/info`),
  tokenPools: (addr: string) => cgGet<CgPools>(`${net}/tokens/${addr}/pools?page=1`),
  ohlcv: (pool: string, timeframe: "day" | "hour", limit: number, tokenAddr: string) =>
    cgGet<CgOhlcv>(
      `${net}/pools/${pool}/ohlcv/${timeframe}?limit=${limit}&currency=usd&token=${tokenAddr}`,
    ),
  trendingPools: () => cgGet<CgPools>(`${net}/trending_pools?duration=24h&page=1`, 5 * 60_000),
};
