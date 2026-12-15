// TickArena core engine — pure, deterministic, testable.
// On-chain mirror: program/tickarena (Anchor + MagicBlock ER/VRF/session keys).
// This module is the exact scoring/card logic the program enforces; the
// browser uses it for instant feedback, the program is the source of truth.

export const ROUND_SECONDS = 90;
export const CARD_EVERY_SECONDS = 15;
export const START_BALANCE = 10_000;
export const MAX_LEVERAGE = 20;
export const MAX_PLAYERS = 8;

export const Position = { LONG: 1, SHORT: -1, FLAT: 0 };

export const CardKind = {
  VOLATILITY: "VOLATILITY_X3",
  BLACK_SWAN: "BLACK_SWAN",
  GOLDEN_CANDLE: "GOLDEN_CANDLE",
  FREEZE_LEADER: "FREEZE_LEADER",
  NONE: "NONE",
};
const CARD_DECK = [
  CardKind.VOLATILITY,
  CardKind.BLACK_SWAN,
  CardKind.GOLDEN_CANDLE,
  CardKind.FREEZE_LEADER,
  CardKind.VOLATILITY,
  CardKind.GOLDEN_CANDLE,
];

/** Deterministic PRNG (mulberry32) seeded from VRF bytes on-chain. */
export function rngFromSeed(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Card for a VRF draw. byte 0..255 -> deck; same mapping in Rust program. */
export function cardFromVrfByte(byte) {
  return CARD_DECK[byte % CARD_DECK.length];
}

export function createPlayer(id, name, isBot = false) {
  return {
    id, name, isBot,
    balance: START_BALANCE,
    position: Position.FLAT,
    leverage: 1,
    entryPrice: null,
    realized: 0,
    frozenUntil: 0, // round-second until which flips are locked (FREEZE card)
    commitHash: null, // sha256(position|leverage|salt) — hidden until reveal
    salt: null,
  };
}

/** Unrealized PnL at `price`, honoring an active score multiplier/inversion. */
export function unrealizedPnl(player, price, fx = { mult: 1, invert: false }) {
  if (player.position === Position.FLAT || !player.entryPrice) return 0;
  const move = (price - player.entryPrice) / player.entryPrice;
  let pnl = player.balance * player.leverage * player.position * move;
  pnl *= fx.mult;
  if (fx.invert) pnl = -pnl;
  // Liquidation floor: a player can never lose more than their balance.
  return Math.max(pnl, -player.balance);
}

export function scoreAt(player, price, fx) {
  return player.balance + player.realized + unrealizedPnl(player, price, fx);
}

/**
 * Flip/set position at `price`. Realizes current PnL into `realized`,
 * re-anchors entry. Returns {ok} or {ok:false, reason}.
 */
export function setPosition(player, position, leverage, price, nowSec, fx) {
  if (nowSec < player.frozenUntil) return { ok: false, reason: "FROZEN" };
  if (![Position.LONG, Position.SHORT, Position.FLAT].includes(position))
    return { ok: false, reason: "BAD_POSITION" };
  const lev = Math.min(MAX_LEVERAGE, Math.max(1, Math.round(leverage || 1)));
  player.realized += unrealizedPnl(player, price, fx);
  player.position = position;
  player.leverage = lev;
  player.entryPrice = position === Position.FLAT ? null : price;
  return { ok: true };
}

/** Apply an event card at round-second `nowSec`; returns active fx window. */
export function applyCard(kind, players, price, nowSec) {
  const fx = { mult: 1, invert: false, until: nowSec, kind };
  if (kind === CardKind.VOLATILITY) { fx.mult = 3; fx.until = nowSec + 10; }
  if (kind === CardKind.BLACK_SWAN) { fx.invert = true; fx.until = nowSec + 10; }
  if (kind === CardKind.GOLDEN_CANDLE) { fx.mult = 2; fx.until = nowSec + 15; }
  if (kind === CardKind.FREEZE_LEADER && players.length) {
    const leader = [...players].sort(
      (a, b) => scoreAt(b, price) - scoreAt(a, price))[0];
    leader.frozenUntil = nowSec + 5;
    fx.frozenPlayerId = leader.id;
  }
  return fx;
}

export function activeFx(fx, nowSec) {
  if (!fx || nowSec >= fx.until) return { mult: 1, invert: false };
  return { mult: fx.mult, invert: fx.invert };
}

/** Final standings at buzzer price. Ties broken by fewer flips if tracked. */
export function standings(players, price, fx) {
  return [...players]
    .map((p) => ({ id: p.id, name: p.name, isBot: p.isBot,
                   score: Math.round(scoreAt(p, price, fx) * 100) / 100,
                   position: p.position, leverage: p.leverage }))
    .sort((a, b) => b.score - a.score);
}

/** Season points: 100/60/40/25/15/10/5/2 by rank + win streak bonus. */
export function seasonPoints(rankIndex, streak = 0) {
  const table = [100, 60, 40, 25, 15, 10, 5, 2];
  return (table[rankIndex] ?? 0) + (rankIndex === 0 ? Math.min(streak, 5) * 10 : 0);
}

/** Simulated tick generator (SIM fallback when Pyth feed is unreachable). */
export function simTick(rng, price, volatility = 0.0016) {
  const drift = (rng() - 0.5) * 2 * volatility;
  const shock = rng() < 0.02 ? (rng() - 0.5) * 0.02 : 0;
  return Math.max(price * (1 + drift + shock), 0.0001);
}

/** Bot policy: trend-follow with noise; flips at most every ~4s. */
export function botDecision(rng, priceHistory, aggression = 0.5) {
  const n = priceHistory.length;
  if (n < 6 || rng() > 0.22 + aggression * 0.2) return null;
  const trend = priceHistory[n - 1] - priceHistory[n - 6];
  const follow = rng() < 0.72;
  const dir = (trend >= 0 ? Position.LONG : Position.SHORT) * (follow ? 1 : -1);
  return { position: dir, leverage: 1 + Math.floor(rng() * (4 + aggression * 12)) };
}
