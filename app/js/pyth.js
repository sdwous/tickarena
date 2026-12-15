// Pyth Hermes live price (mainnet feeds, read-only) with labelled SIM fallback.
// Feed ids are resolved by symbol at runtime — never hardcoded from memory.
// Every fetch is time-bounded so a slow network degrades to SIM fast
// instead of leaving the feed badge stuck on "…".
const HERMES = "https://hermes.pyth.network";
const cache = new Map();

async function fetchJson(url, timeoutMs = 5000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`hermes ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

export async function resolveFeedId(symbol) {
  if (cache.has(symbol)) return cache.get(symbol);
  const feeds = await fetchJson(
    `${HERMES}/v2/price_feeds?query=${encodeURIComponent(symbol)}&asset_type=crypto`);
  const exact = feeds.find((f) =>
    (f.attributes?.symbol || "").toUpperCase() === symbol.toUpperCase());
  if (!exact) throw new Error("feed not found");
  cache.set(symbol, exact.id);
  return exact.id;
}

export async function latestPrice(symbol) {
  const id = await resolveFeedId(symbol);
  const j = await fetchJson(
    `${HERMES}/v2/updates/price/latest?ids[]=${id}&parsed=true`);
  const p = j.parsed?.[0]?.price;
  if (!p) throw new Error("no parsed price");
  return Number(p.price) * 10 ** Number(p.expo);
}

export const ASSETS = [
  { symbol: "Crypto.SOL/USD", label: "SOL/USD", simStart: 140 },
  { symbol: "Crypto.BTC/USD", label: "BTC/USD", simStart: 97000 },
  { symbol: "Crypto.ETH/USD", label: "ETH/USD", simStart: 3400 },
];
