"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CandleChart } from "./CandleChart";
import { compact, pct, shortAddr, usd } from "@/lib/format";
import type { BriefResponse, Level } from "@/lib/types";

const EXAMPLES = [
  { label: "JUP", address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
  { label: "BONK", address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  { label: "WIF", address: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm" },
  { label: "USDC", address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  { label: "PYUSD", address: "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo" },
];

const PLAN = [
  "Fetch token from CoinGecko",
  "Fetch GT score, holders & authorities",
  "Read mint account from Solana RPC",
  "Decide: pools → OHLCV → hourly zoom?",
  "Score risk signals & write the brief",
];

const LEVEL_LABEL: Record<Level, string> = { high: "High risk", caution: "Watch", info: "Info", ok: "Good" };

type ApiError = { code: string; message: string };

export function BriefApp() {
  const [address, setAddress] = useState("");
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<BriefResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [trending, setTrending] = useState<{ address: string; label: string }[]>([]);
  const [tick, setTick] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const run = useCallback(async (addr: string) => {
    const a = addr.trim();
    setAddress(a);
    setError(null);
    setData(null);
    if (!a) {
      setError({ code: "INVALID_ADDRESS", message: "Paste a Solana token mint address to get a brief." });
      return;
    }
    setLoading(true);
    setTick(0);
    timer.current = setInterval(() => setTick((t) => t + 1), 450);
    const url = new URL(window.location.href);
    url.searchParams.set("address", a);
    window.history.replaceState(null, "", url);
    try {
      const res = await fetch(`/api/brief?address=${encodeURIComponent(a)}`);
      const json = await res.json();
      if (!res.ok) setError(json.error ?? { code: "UPSTREAM", message: "Something went wrong." });
      else setData(json);
    } catch {
      setError({ code: "NETWORK", message: "Couldn't reach the server. Check your connection and try again." });
    } finally {
      if (timer.current) clearInterval(timer.current);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const a = new URLSearchParams(window.location.search).get("address");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (a) void run(a);
    fetch("/api/trending")
      .then((r) => r.json())
      .then((j) => setTrending(j.tokens ?? []))
      .catch(() => {});
  }, [run]);

  return (
    <main className="wrap">
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden>◎</span>
          <span>Solana Token Brief</span>
        </div>
        <span className="tag">AI research agent · CoinGecko API × Solana RPC</span>
      </header>

      <section className="hero">
        <h1>
          Paste a Solana token.
          <br />
          <span className="grad">Get the risk brief in seconds.</span>
        </h1>
        <p className="sub">
          Liquidity, price action, holders, GT score and mint/freeze authority, checked against the chain and
          written in plain English.
        </p>
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            void run(address);
          }}
        >
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Token mint address, e.g. EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"
            spellCheck={false}
            autoComplete="off"
            aria-label="Solana token mint address"
          />
          <button type="submit" disabled={loading}>
            {loading ? "Researching…" : "Get brief"}
          </button>
        </form>
        <div className="chips">
          <span className="chips-label">Try:</span>
          {EXAMPLES.map((ex) => (
            <button key={ex.address} className="chip" onClick={() => void run(ex.address)} disabled={loading}>
              {ex.label}
            </button>
          ))}
          {trending.length > 0 && <span className="chips-label sep">Trending now:</span>}
          {trending.map((ex) => (
            <button key={ex.address} className="chip chip-hot" onClick={() => void run(ex.address)} disabled={loading}>
              {ex.label}
            </button>
          ))}
        </div>
      </section>

      {loading && (
        <section className="card working">
          <div className="working-title">
            <span className="spinner" /> Agent is researching {shortAddr(address)}
          </div>
          <ol className="plan">
            {PLAN.map((p, i) => (
              <li key={p} className={i < Math.min(tick, PLAN.length - 1) ? "done" : i === Math.min(tick, PLAN.length - 1) ? "active" : ""}>
                {p}
              </li>
            ))}
          </ol>
        </section>
      )}

      {error && !loading && (
        <section className="card error" role="alert">
          <strong>{errorTitle(error.code)}</strong>
          <p>{error.message}</p>
        </section>
      )}

      {data && !loading && <BriefView d={data} />}

      <footer className="foot">
        Data: <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a> /{" "}
        <a href="https://www.geckoterminal.com/solana/pools" target="_blank" rel="noreferrer">GeckoTerminal</a> · Onchain
        check: Solana RPC · Not financial advice.
      </footer>
    </main>
  );
}

function errorTitle(code: string) {
  switch (code) {
    case "INVALID_ADDRESS":
      return "That address doesn't look right";
    case "NOT_FOUND":
      return "Token not found";
    case "RATE_LIMITED":
      return "Slow down a little";
    default:
      return "Couldn't build the brief";
  }
}

function BriefView({ d }: { d: BriefResponse }) {
  const { facts: f, brief: b } = d;
  const t = f.token;
  const gt = f.gt.score;
  const section = (id: string) => b.sections.find((s) => s.id === id);
  return (
    <article className="brief">
      <section className="card head">
        <div className="id">
          {t.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={t.imageUrl} alt="" className="tok-img" />
          ) : (
            <div className="tok-img ph">{t.symbol.slice(0, 2)}</div>
          )}
          <div>
            <h2>
              {t.name} <span className="sym">{t.symbol}</span>
            </h2>
            <a className="addr" href={`https://www.geckoterminal.com/solana/tokens/${f.address}`} target="_blank" rel="noreferrer">
              {f.address}
            </a>
          </div>
        </div>
        <div className="stats">
          <Stat k="Price" v={usd(t.priceUsd, { precise: true })} sub={pct(f.price.change24h)} tone={tone(f.price.change24h)} />
          <Stat k="Market cap" v={usd(t.marketCapUsd ?? t.fdvUsd)} sub={t.marketCapUsd ? "" : "FDV"} />
          <Stat k="Liquidity" v={usd(f.liquidity.totalLiquidityUsd)} sub={`top ${f.liquidity.poolCount} pools listed`} />
          <Stat k="24h volume" v={usd(f.liquidity.totalVolume24hUsd)} />
          <div className="gt">
            <Ring value={gt} />
            <span>GT score</span>
          </div>
        </div>
      </section>

      <section className={`card verdict v-${b.verdict.level}`}>
        <div className="verdict-top">
          <span className={`pill p-${b.verdict.level}`}>{b.verdict.label}</span>
          <span className="writer">Brief by {b.writer}</span>
        </div>
        <p className="verdict-sum">{b.verdict.summary}</p>
        <ul className="signals">
          {f.signals.map((s) => (
            <li key={s.id} className={`sig s-${s.level}`}>
              <span className="dot" />
              <div>
                <strong>{s.title}</strong>
                <span>{s.detail}</span>
              </div>
              <em>{LEVEL_LABEL[s.level]}</em>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid2">
        <section className="card">
          <h3>{section("what")?.title ?? "What it is"}</h3>
          <p>{section("what")?.body}</p>
          {t.categories.length > 0 && (
            <div className="cats">
              {t.categories.slice(0, 5).map((c) => (
                <span key={c}>{c}</span>
              ))}
            </div>
          )}
        </section>

        <section className="card">
          <h3>{section("price")?.title ?? "Price action"}</h3>
          <CandleChart candles={f.price.candles} />
          <div className="mini">
            <span>7d {pct(f.price.change7d)}</span>
            <span>30d {pct(f.price.change30d)}</span>
            <span>From high {pct(f.price.fromHighPct, 0)}</span>
          </div>
          <p>{section("price")?.body}</p>
        </section>
      </div>

      <section className="card">
        <h3>{section("liquidity")?.title ?? "Liquidity & volume"}</h3>
        <p>{section("liquidity")?.body}</p>
        {f.liquidity.pools.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Pool</th>
                  <th>DEX</th>
                  <th className="r">Liquidity</th>
                  <th className="r">24h volume</th>
                  <th className="r">24h buys / sells</th>
                </tr>
              </thead>
              <tbody>
                {f.liquidity.pools.map((p) => (
                  <tr key={p.address}>
                    <td>
                      <a href={`https://www.geckoterminal.com/solana/pools/${p.address}`} target="_blank" rel="noreferrer">
                        {p.name}
                      </a>
                    </td>
                    <td>{p.dex.replace(/[-_]/g, " ")}</td>
                    <td className={`r ${p.liquidityUsd < 10_000 ? "bad" : ""}`}>{usd(p.liquidityUsd)}</td>
                    <td className="r">{usd(p.volume24hUsd)}</td>
                    <td className="r">
                      {compact(p.buys24h)} / {compact(p.sells24h)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid2">
        <section className="card">
          <h3>{section("holders")?.title ?? "Holder concentration"}</h3>
          <HolderBar f={f} />
          <p>{section("holders")?.body}</p>
        </section>

        <section className="card">
          <h3>{section("safety")?.title ?? "Safety checks"}</h3>
          <table className="xcheck">
            <thead>
              <tr>
                <th>Check</th>
                <th>CoinGecko says</th>
                <th>The chain says</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {f.safety.crossCheck.map((r) => (
                <tr key={r.field}>
                  <td>{r.field}</td>
                  <td>{r.coingecko}</td>
                  <td className="mono">{r.chain}</td>
                  <td className="r">{r.match === null ? "–" : r.match ? <span className="ok">✓ match</span> : <span className="bad">✗ differs</span>}</td>
                </tr>
              ))}
              <tr>
                <td>Honeypot check</td>
                <td>{f.safety.cgHoneypot ?? "unknown"}</td>
                <td className="mono">
                  {f.safety.chain.available
                    ? f.safety.chain.riskyExtensions.length
                      ? `${f.safety.chain.riskyExtensions.length} risky Token-2022 ext.`
                      : "no transfer-blocking extensions"
                    : "unavailable"}
                </td>
                <td />
              </tr>
            </tbody>
          </table>
          <p>{section("safety")?.body}</p>
          {f.safety.chain.slot && <p className="fine">Chain read at slot {f.safety.chain.slot.toLocaleString("en-US")} · program {f.safety.chain.program}</p>}
        </section>
      </div>

      <details className="card trace" open>
        <summary>How the agent got here ({d.trace.length} steps)</summary>
        <ol>
          {d.trace.map((s, i) => (
            <li key={i} className={s.ok ? "" : "failed"}>
              <strong>{s.step}</strong>
              <span>{s.why}</span>
              {s.ms > 0 && <em>{s.ms} ms</em>}
            </li>
          ))}
        </ol>
      </details>

      <p className="attrib">
        Data: <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API / GeckoTerminal</a> ·
        Onchain check: <a href="https://solana.com/docs/rpc/http/getaccountinfo" target="_blank" rel="noreferrer">Solana RPC</a> · Generated{" "}
        {new Date(d.generatedAt).toLocaleString()} · Risk signals only, not financial advice.
      </p>
    </article>
  );
}

function tone(n: number | null) {
  if (n === null) return "";
  return n >= 0 ? "pos" : "neg";
}

function Stat({ k, v, sub, tone }: { k: string; v: string; sub?: string; tone?: string }) {
  return (
    <div className="stat">
      <span className="k">{k}</span>
      <span className="v">{v}</span>
      {sub ? <span className={`s ${tone ?? ""}`}>{sub}</span> : null}
    </div>
  );
}

function Ring({ value }: { value: number | null }) {
  const v = value ?? 0;
  const r = 26;
  const c = 2 * Math.PI * r;
  const color = value === null ? "#555" : v >= 70 ? "var(--ok)" : v >= 50 ? "var(--info)" : v >= 30 ? "var(--caution)" : "var(--high)";
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" className="ring">
      <circle cx="32" cy="32" r={r} stroke="#ffffff14" strokeWidth="6" fill="none" />
      <circle cx="32" cy="32" r={r} stroke={color} strokeWidth="6" fill="none" strokeLinecap="round"
        strokeDasharray={`${(v / 100) * c} ${c}`} transform="rotate(-90 32 32)" />
      <text x="32" y="37" textAnchor="middle">{value === null ? "?" : Math.round(v)}</text>
    </svg>
  );
}

function HolderBar({ f }: { f: BriefResponse["facts"] }) {
  const h = f.holders;
  if (h.top10Pct === null) return <div className="chart-empty">No holder data</div>;
  const parts = [
    { k: "Top 10", v: h.top10Pct, c: "var(--high)" },
    { k: "11–20", v: h.top11to20Pct ?? 0, c: "var(--caution)" },
    { k: "21–40", v: h.top21to40Pct ?? 0, c: "var(--info)" },
    { k: "Rest", v: h.restPct ?? 0, c: "var(--ok)" },
  ];
  return (
    <div className="holders">
      <div className="hbar">
        {parts.map((p) => (
          <span key={p.k} style={{ width: `${p.v}%`, background: p.c }} title={`${p.k}: ${p.v.toFixed(1)}%`} />
        ))}
      </div>
      <div className="hlegend">
        {parts.map((p) => (
          <span key={p.k}>
            <i style={{ background: p.c }} /> {p.k} {p.v.toFixed(1)}%
          </span>
        ))}
        {h.count !== null && <span className="muted">{compact(h.count)} holders</span>}
      </div>
    </div>
  );
}
