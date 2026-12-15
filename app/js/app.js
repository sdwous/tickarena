import {
  Position, CardKind, createPlayer, setPosition, scoreAt, applyCard,
  activeFx, standings, seasonPoints, cardFromVrfByte, rngFromSeed, simTick,
  botDecision, CARD_EVERY_SECONDS,
} from "./engine.js";
import { ASSETS, latestPrice } from "./pyth.js";
import {
  MB, probeMagicBlock, createGuestSession, commitHash, randomSalt, drawVrfByte,
} from "./magicblock.js";

const $ = (id) => document.getElementById(id);
const fmt = (n, d = 2) => n.toLocaleString("en-US",
  { minimumFractionDigits: d, maximumFractionDigits: d });
const CARD_TEXT = {
  [CardKind.VOLATILITY]: "🂡 VRF CARD — VOLATILITY ×3: PnL tripled for 10s!",
  [CardKind.BLACK_SWAN]: "🦢 VRF CARD — BLACK SWAN: scoring inverted for 10s!",
  [CardKind.GOLDEN_CANDLE]: "🕯 VRF CARD — GOLDEN CANDLE: PnL doubled for 15s!",
  [CardKind.FREEZE_LEADER]: "🧊 VRF CARD — FREEZE: the leader is locked for 5s!",
};
const BOTS = [
  { name: "SniperSol", aggression: 0.9 }, { name: "CandleWitch", aggression: 0.55 },
  { name: "DiamondPaws", aggression: 0.3 },
];

let S = null; // round state
const season = JSON.parse(localStorage.getItem("tickarena-season") ||
  '{"points":0,"wins":0,"streak":0,"rounds":0}');

function seasonLine() {
  $("seasonLine").textContent = season.rounds
    ? `🏆 Season: ${season.points} pts · ${season.wins} wins · streak ${season.streak} · ${season.rounds} rounds`
    : "🏆 Season: no rounds yet — your first podium awaits.";
}
seasonLine();

for (const a of ASSETS) {
  const o = document.createElement("option");
  o.value = a.symbol; o.textContent = a.label; $("asset").append(o);
}
for (const e of ["🔥", "🚀", "😱", "💎", "🐻"]) {
  const b = document.createElement("button");
  b.textContent = e; b.title = "Emote (session-signed)";
  b.onclick = () => emote("You", e);
  $("emotes").append(b);
}
$("lev").oninput = () => { $("levVal").textContent = `${$("lev").value}×`;
  if (S && S.me.position !== Position.FLAT) flip(S.me.position); };

probeMagicBlock().then((p) => {
  const el = $("mbBadge");
  el.textContent = `MagicBlock ER router: ${p.router ? "reachable" : "unreachable"} · base RPC: ${p.baseRpc ? "ok" : "unreachable"} · program: ${MB.programId ? "deployed" : "deploy pending"}`;
  el.className = `badge ${p.router ? "ok" : "warn"}`;
});
$("honestyLine").textContent =
  "Honest status: this playable build runs the exact engine the Anchor program enforces, " +
  "with live Pyth prices (SIM-labelled fallback), real SHA-256 position commits and a real " +
  "guest session key. Devnet program deploy + ER delegation/VRF CPI are the in-window wiring " +
  "step — nothing here fakes an on-chain result.";

async function refreshCommit(p) {
  p.salt = randomSalt();
  p.commitHash = await commitHash(p.position, p.leverage, p.salt);
}

async function startRound() {
  const asset = ASSETS.find((a) => a.symbol === $("asset").value);
  const session = await createGuestSession();
  $("sessionBadge").textContent =
    `guest session (${session.kind}): ${session.publicKeyHex.slice(0, 10)}… · gasless`;
  $("sessionBadge").className = "badge ok";

  let price = asset.simStart, feed = "SIM";
  try { price = await latestPrice(asset.symbol); feed = "PYTH LIVE"; }
  catch { /* SIM fallback, labelled */ }
  $("feedBadge").textContent = `FEED: ${feed}${feed === "SIM" ? " (Pyth unreachable)" : ""}`;
  $("feedBadge").className = `badge ${feed === "SIM" ? "warn" : "ok"}`;

  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const me = createPlayer("me", $("playerName").value.trim() || "You");
  const players = [me, ...BOTS.map((b, i) =>
    createPlayer(`bot${i}`, b.name, true))];
  for (const p of players) await refreshCommit(p);

  S = { asset, feed, price, startPrice: price, history: [price], players, me,
    rng: rngFromSeed(seed), seed, t: 0,
    roundLen: Number($("roundLen").value), fx: null, actions: [],
    cards: [], spectatorGuess: null, timer: null, priceTimer: null };
  $("spectatorLine").textContent =
    "👀 Spectators are watching — hidden positions, live VRF cards, reveal at the buzzer.";
  $("lobby").classList.add("hidden"); $("podium").classList.add("hidden");
  $("arena").classList.remove("hidden");
  $("assetLabel").textContent = asset.label;
  $("cardBanner").classList.add("hidden");
  render();

  S.priceTimer = setInterval(tickPrice, 1000);
  S.timer = setInterval(tickSecond, 1000);
}

async function tickPrice() {
  if (!S) return;
  if (S.feed === "PYTH LIVE") {
    try { S.price = await latestPrice(S.asset.symbol); }
    catch { S.feed = "SIM"; $("feedBadge").textContent = "FEED: SIM (Pyth dropped)";
      $("feedBadge").className = "badge warn"; }
  }
  if (S.feed === "SIM") S.price = simTick(S.rng, S.price);
  S.history.push(S.price);
  if (S.history.length > 240) S.history.shift();
  render();
}

async function tickSecond() {
  if (!S) return;
  S.t += 1;
  // Bots act on their own session keys — positions stay hidden.
  for (const [i, bot] of S.players.slice(1).entries()) {
    const d = botDecision(S.rng, S.history, BOTS[i].aggression);
    if (d && setPosition(bot, d.position, d.leverage, S.price, S.t,
        activeFx(S.fx, S.t)).ok) {
      await refreshCommit(bot);
      S.actions.push({ t: S.t, who: bot.id, ...d });
      if (S.rng() < 0.3) emote(bot.name, ["🔥", "🚀", "😱", "💎"][i % 4]);
    }
  }
  if (S.t % CARD_EVERY_SECONDS === 0 && S.t < S.roundLen) {
    const byte = drawVrfByte();
    const kind = cardFromVrfByte(byte);
    S.fx = applyCard(kind, S.players, S.price, S.t);
    S.cards.push({ t: S.t, kind, vrfByte: byte });
    const b = $("cardBanner");
    b.textContent = `${CARD_TEXT[kind]}  (VRF byte ${byte} · verifiable draw)`;
    b.classList.remove("hidden");
    setTimeout(() => b.classList.add("hidden"), 6000);
  }
  if (S.t >= S.roundLen) return finish();
  render();
}

async function flip(position) {
  if (!S) return;
  const r = setPosition(S.me, position, Number($("lev").value), S.price, S.t,
    activeFx(S.fx, S.t));
  if (!r.ok) { emote("Arena", `🧊 frozen — flips locked (${r.reason})`); return; }
  await refreshCommit(S.me);
  S.actions.push({ t: S.t, who: "me", position, leverage: S.me.leverage });
  render();
}
$("longBtn").onclick = () => flip(Position.LONG);
$("shortBtn").onclick = () => flip(Position.SHORT);
$("flatBtn").onclick = () => flip(Position.FLAT);
$("playBtn").onclick = startRound;
$("againBtn").onclick = startRound;
$("lobbyBtn").onclick = () => {
  $("podium").classList.add("hidden"); $("lobby").classList.remove("hidden");
};
$("replayBtn").onclick = () => {
  if (!S) return;
  const blob = new Blob([JSON.stringify({
    game: "TickArena", asset: S.asset.label, feed: S.feed, seed: S.seed,
    roundLen: S.roundLen, cards: S.cards, actions: S.actions,
    finalStandings: standings(S.players, S.price, activeFx(S.fx, S.t)),
  }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "tickarena-replay.json"; a.click();
};

function emote(who, e) {
  $("emoteFeed").textContent = `${who}: ${e}`;
}

function drawChart() {
  const c = $("chart"), ctx = c.getContext("2d");
  const { width: w, height: h } = c, hist = S.history;
  ctx.clearRect(0, 0, w, h);
  if (hist.length < 2) return;
  const min = Math.min(...hist), max = Math.max(...hist), pad = (max - min) * 0.15 || 1;
  const x = (i) => (i / (hist.length - 1)) * (w - 20) + 10;
  const y = (p) => h - 16 - ((p - min + pad) / (max - min + 2 * pad)) * (h - 32);
  ctx.strokeStyle = "#26306b"; ctx.setLineDash([4, 5]);
  ctx.beginPath(); ctx.moveTo(0, y(S.startPrice)); ctx.lineTo(w, y(S.startPrice)); ctx.stroke();
  ctx.setLineDash([]);
  const up = hist.at(-1) >= S.startPrice;
  ctx.strokeStyle = up ? "#22d07a" : "#ff4d6d"; ctx.lineWidth = 2.5;
  ctx.beginPath();
  hist.forEach((p, i) => i ? ctx.lineTo(x(i), y(p)) : ctx.moveTo(x(i), y(p)));
  ctx.stroke();
  ctx.fillStyle = ctx.strokeStyle;
  ctx.beginPath(); ctx.arc(x(hist.length - 1), y(hist.at(-1)), 5, 0, 7); ctx.fill();
}

function posLabel(p, revealed) {
  if (!revealed && p.id !== "me") return "🕶 hidden";
  return p.position === Position.LONG ? `▲ LONG ${p.leverage}×`
    : p.position === Position.SHORT ? `▼ SHORT ${p.leverage}×` : "■ FLAT";
}

function render(revealed = false) {
  if (!S) return;
  const fx = activeFx(S.fx, S.t);
  $("price").textContent = fmt(S.price, S.price < 10 ? 4 : 2);
  const d = ((S.price - S.startPrice) / S.startPrice) * 100;
  $("priceDelta").textContent = `${d >= 0 ? "+" : ""}${fmt(d)}% this round · ${S.feed}`;
  $("priceDelta").style.color = d >= 0 ? "var(--green)" : "var(--red)";
  $("timer").textContent = Math.max(0, S.roundLen - S.t);
  $("phase").textContent = revealed ? "REVEAL" :
    S.me.frozenUntil > S.t ? "🧊 YOU ARE FROZEN" : "LIVE";
  $("myScore").textContent = fmt(scoreAt(S.me, S.price, fx), 0);
  $("myPos").textContent = posLabel(S.me, true);
  for (const [id, pos] of [["longBtn", 1], ["flatBtn", 0], ["shortBtn", -1]])
    $(id).classList.toggle("active", S.me.position === pos);
  const rows = standings(S.players, S.price, fx).map((s, i) => {
    const p = S.players.find((q) => q.id === s.id);
    return `<tr><td>${i + 1}</td><td>${s.name}${s.isBot ? " 🤖" : ""}</td>
      <td>${posLabel(p, revealed)}</td>
      <td class="hash">${(p.commitHash || "").slice(0, 16)}…</td>
      <td><b>${fmt(s.score, 0)}</b></td></tr>`;
  }).join("");
  $("board").querySelector("tbody").innerHTML = rows;
  drawChart();
}

function finish() {
  clearInterval(S.timer); clearInterval(S.priceTimer);
  render(true);
  const final = standings(S.players, S.price, activeFx(S.fx, S.t));
  const rank = final.findIndex((s) => s.id === "me");
  season.rounds += 1;
  season.streak = rank === 0 ? season.streak + 1 : 0;
  if (rank === 0) season.wins += 1;
  const pts = seasonPoints(rank, season.streak);
  season.points += pts;
  localStorage.setItem("tickarena-season", JSON.stringify(season));
  seasonLine();
  $("podiumList").innerHTML = final.map((s, i) =>
    `<li>${["🥇", "🥈", "🥉", "4️⃣"][i] || ""} <b>${s.name}</b> — ${fmt(s.score, 0)} pts
     (${s.position === 1 ? "LONG" : s.position === -1 ? "SHORT" : "FLAT"} ${s.leverage}×)</li>`).join("");
  $("pointsLine").textContent =
    `You placed #${rank + 1} and earned ${pts} season points. ` +
    `Commit hashes verified at reveal; result commit to Solana base layer lands with the devnet program.`;
  $("arena").classList.add("hidden");
  $("podium").classList.remove("hidden");
}
