import "server-only";
import { cached } from "./cache";
import { UpstreamError } from "./errors";

const DEFAULT_RPC = "https://api.mainnet-beta.solana.com";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export interface ChainMint {
  exists: boolean;
  isMint: boolean;
  program: "spl-token" | "spl-token-2022" | "other" | null;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  supplyRaw: string | null;
  decimals: number | null;
  /** Token-2022 extensions that can change how transfers behave. */
  riskyExtensions: { name: string; detail: string }[];
  extensions: string[];
  slot: number | null;
}

function rpcUrl() {
  return process.env.SOLANA_RPC_URL || DEFAULT_RPC;
}

async function rpc<T>(method: string, params: unknown[]): Promise<{ result: T; slot?: number }> {
  let lastErr: unknown;
  // The public RPC rate-limits aggressively; one short retry helps a lot.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(rpcUrl(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
      if (res.status === 429) throw new UpstreamError("solana-rpc", 429, "Solana RPC rate limit");
      if (!res.ok) throw new UpstreamError("solana-rpc", res.status, `Solana RPC HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) {
        const code = json.error.code === 429 ? 429 : 502;
        throw new UpstreamError("solana-rpc", code, json.error.message ?? "Solana RPC error");
      }
      return { result: json.result as T, slot: json.result?.context?.slot };
    } catch (e) {
      lastErr = e;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 600));
    }
  }
  throw lastErr;
}

const RISKY: Record<string, (state: Record<string, unknown>) => string | null> = {
  transferFeeConfig: (s) => {
    const fee = (s.newerTransferFee as { transferFeeBasisPoints?: number } | undefined)
      ?.transferFeeBasisPoints;
    return fee ? `Transfers pay a ${fee / 100}% fee to the token's fee authority.` : null;
  },
  transferHook: (s) =>
    s.programId ? "Every transfer calls a custom program, which could block or tax transfers." : null,
  permanentDelegate: (s) =>
    s.delegate ? "A permanent delegate can move or burn tokens from any holder's wallet." : null,
  nonTransferable: () => "Tokens cannot be transferred at all (soulbound).",
  defaultAccountState: (s) =>
    s.accountState === "frozen" ? "New token accounts start frozen by default." : null,
  pausableConfig: (s) => (s.authority ? "An authority can pause all transfers." : null),
};

export async function getMintFromChain(mint: string): Promise<ChainMint> {
  return cached(`rpc:mint:${mint}`, 30_000, async () => {
    type Resp = {
      context: { slot: number };
      value: null | {
        owner: string;
        data: unknown;
      };
    };
    const { result } = await rpc<Resp>("getAccountInfo", [
      mint,
      { encoding: "jsonParsed", commitment: "confirmed" },
    ]);
    const empty: ChainMint = {
      exists: false,
      isMint: false,
      program: null,
      mintAuthority: null,
      freezeAuthority: null,
      supplyRaw: null,
      decimals: null,
      riskyExtensions: [],
      extensions: [],
      slot: result.context?.slot ?? null,
    };
    if (!result.value) return empty;
    const owner = result.value.owner;
    type MintInfo = {
      mintAuthority: string | null;
      freezeAuthority: string | null;
      supply: string;
      decimals: number;
      extensions?: { extension: string; state?: Record<string, unknown> }[];
    };
    const data = result.value.data as { program?: string; parsed?: { type: string; info: MintInfo } };
    const program =
      owner === TOKEN_PROGRAM ? "spl-token" : owner === TOKEN_2022_PROGRAM ? "spl-token-2022" : "other";
    if (program === "other" || data?.parsed?.type !== "mint" || !data.parsed.info) {
      return { ...empty, exists: true, program };
    }
    const info = data.parsed.info;
    const exts: { extension: string; state?: Record<string, unknown> }[] = info.extensions ?? [];
    const riskyExtensions: ChainMint["riskyExtensions"] = [];
    for (const e of exts) {
      const check = RISKY[e.extension];
      const detail = check?.(e.state ?? {});
      if (detail) riskyExtensions.push({ name: e.extension, detail });
    }
    return {
      exists: true,
      isMint: true,
      program,
      mintAuthority: info.mintAuthority ?? null,
      freezeAuthority: info.freezeAuthority ?? null,
      supplyRaw: info.supply ?? null,
      decimals: typeof info.decimals === "number" ? info.decimals : null,
      riskyExtensions,
      extensions: exts.map((e) => e.extension),
      slot: result.context?.slot ?? null,
    };
  });
}
