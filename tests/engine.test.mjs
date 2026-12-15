import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Position, CardKind, createPlayer, setPosition, unrealizedPnl, scoreAt,
  applyCard, activeFx, standings, seasonPoints, cardFromVrfByte,
  rngFromSeed, simTick, botDecision, START_BALANCE,
} from "../app/js/engine.js";

test("long profits when price rises, scaled by leverage", () => {
  const p = createPlayer("a", "A");
  setPosition(p, Position.LONG, 10, 100, 0);
  // +1% move * 10x * 10000 = +1000
  assert.equal(Math.round(unrealizedPnl(p, 101)), 1000);
  assert.equal(Math.round(scoreAt(p, 101)), START_BALANCE + 1000);
});

test("short profits when price falls", () => {
  const p = createPlayer("a", "A");
  setPosition(p, Position.SHORT, 5, 100, 0);
  assert.equal(Math.round(unrealizedPnl(p, 98)), 1000); // -2% * -1 * 5x
});

test("loss is floored at balance (liquidation)", () => {
  const p = createPlayer("a", "A");
  setPosition(p, Position.LONG, 20, 100, 0);
  assert.equal(unrealizedPnl(p, 50), -START_BALANCE);
});

test("flip realizes PnL and re-anchors entry", () => {
  const p = createPlayer("a", "A");
  setPosition(p, Position.LONG, 1, 100, 0);
  setPosition(p, Position.SHORT, 1, 110, 5); // realize +1000
  assert.equal(Math.round(p.realized), 1000);
  assert.equal(Math.round(scoreAt(p, 110)), START_BALANCE + 1000);
  assert.equal(Math.round(scoreAt(p, 99)), START_BALANCE + 1000 + 1000);
});

test("leverage is clamped 1..20", () => {
  const p = createPlayer("a", "A");
  setPosition(p, Position.LONG, 999, 100, 0);
  assert.equal(p.leverage, 20);
});

test("FREEZE card locks the leader only", () => {
  const a = createPlayer("a", "A"), b = createPlayer("b", "B");
  setPosition(a, Position.LONG, 10, 100, 0);
  const fx = applyCard(CardKind.FREEZE_LEADER, [a, b], 102, 15);
  assert.equal(fx.frozenPlayerId, "a");
  assert.equal(setPosition(a, Position.FLAT, 1, 102, 16).ok, false);
  assert.equal(setPosition(b, Position.LONG, 1, 102, 16).ok, true);
  assert.equal(setPosition(a, Position.FLAT, 1, 102, 21).ok, true);
});

test("BLACK SWAN inverts scoring inside its window only", () => {
  const p = createPlayer("a", "A");
  setPosition(p, Position.LONG, 1, 100, 0);
  const fx = applyCard(CardKind.BLACK_SWAN, [p], 110, 15);
  assert.ok(scoreAt(p, 110, activeFx(fx, 20)) < START_BALANCE);
  assert.ok(scoreAt(p, 110, activeFx(fx, 26)) > START_BALANCE);
});

test("VOLATILITY x3 triples PnL in window", () => {
  const p = createPlayer("a", "A");
  setPosition(p, Position.LONG, 1, 100, 0);
  const fx = applyCard(CardKind.VOLATILITY, [p], 101, 15);
  assert.equal(Math.round(unrealizedPnl(p, 101, activeFx(fx, 16))), 300);
});

test("VRF byte -> card mapping is deterministic and covers deck", () => {
  const seen = new Set([...Array(256).keys()].map(cardFromVrfByte));
  assert.equal(seen.size, 4);
  assert.equal(cardFromVrfByte(7), cardFromVrfByte(7));
});

test("standings sorted desc; season points table", () => {
  const a = createPlayer("a", "A"), b = createPlayer("b", "B");
  setPosition(a, Position.LONG, 10, 100, 0);
  const s = standings([b, a], 101);
  assert.equal(s[0].id, "a");
  assert.equal(seasonPoints(0, 3), 130);
  assert.equal(seasonPoints(7), 2);
});

test("seeded RNG + sim ticks are reproducible (replay)", () => {
  const run = () => {
    const rng = rngFromSeed(42); let price = 100;
    for (let i = 0; i < 90; i++) price = simTick(rng, price);
    return price;
  };
  assert.equal(run(), run());
  assert.notEqual(run(), (() => { const r = rngFromSeed(43); let p = 100;
    for (let i = 0; i < 90; i++) p = simTick(r, p); return p; })());
});

test("bots only return valid decisions", () => {
  const rng = rngFromSeed(7);
  const hist = Array.from({ length: 30 }, (_, i) => 100 + i * 0.1);
  for (let i = 0; i < 200; i++) {
    const d = botDecision(rng, hist, 0.8);
    if (d) {
      assert.ok([Position.LONG, Position.SHORT].includes(d.position));
      assert.ok(d.leverage >= 1 && d.leverage <= 20);
    }
  }
});
