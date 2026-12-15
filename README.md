# TickArena — Play the Market (Solana Blitz v11, MagicBlock)

> 90 seconds. One live chart. 2–8 players. Every position hidden until the buzzer.
> Trading as an arena game — not a dashboard.

Built for **Solana Blitz v11 · Play the Market / Entertainment Finance**
(MagicBlock, 15–22 Dec 2026). Virtual balance, real prices, zero stake.

## The game

1. **Lobby** — pick SOL / BTC / ETH (Pyth), round length, play as guest in one
   click. No wallet needed to try it.
2. **Round (90s)** — flip LONG / SHORT / FLAT with 1–20× leverage as often as
   you like. Score is real-time virtual PnL on a 10,000 balance, liquidation-
   floored. Three bots keep a solo demo alive.
3. **VRF Event Cards every 15s** — Volatility ×3, Black Swan (scoring inverts
   10s), Golden Candle (×2), Freeze-the-Leader. Randomness is meant to come
   from MagicBlock VRF, never a server RNG.
4. **Hidden positions** — opponents show only a SHA-256 commit hash of
   `position|leverage|salt`. No copy-trading; reveal is simultaneous.
5. **Buzzer** — positions revealed, podium, season points, downloadable
   replay (seed + actions, deterministic engine).

## Why MagicBlock

On plain Solana L1, flipping every second means fees, wallet popups and
400 ms slots; hidden positions are impossible; randomness needs a slow
external oracle. TickArena is designed around the MagicBlock stack:

- **Ephemeral Rollup delegation** — room + player accounts delegate to the ER
  for the round (~10 ms, gasless flips), then commit back to the base layer
  at the buzzer (`start_round` / `finish_round` in the Anchor program).
- **Session keys** — one guest approval in the lobby; the session key signs
  every flip silently. The program accepts wallet **or** registered session
  key as signer (`flip_position`).
- **VRF** — `request_card` / `consume_card` use MagicBlock VRF
  (`#[vrf]` / `#[vrf_callback]`); the draw byte maps to the card deck with
  exactly the same table as the client engine.
- **Hidden positions** — commit-hash on-chain now, Private ER as stretch.
- **Cranks** — scheduled card draws + buzzer, keeper-free rounds.

## Repo layout

- `app/` — zero-build playable frontend (vanilla JS + canvas chart).
  Live Pyth Hermes prices with a clearly labelled SIM fallback; MagicBlock
  devnet router/RPC probe + guest Ed25519 session key + commit hashes in
  `app/js/magicblock.js`. Status badges are honest: nothing claims to be
  on-chain before a transaction proves it.
- `app/js/engine.js` — pure deterministic game engine (scoring, cards,
  freeze, black swan, liquidation floor, bots, replay seed). The Anchor
  program mirrors these constants and formulas exactly.
- `program/tickarena/` — Anchor program: `create_room`, `join_room`,
  `start_round` (delegate), `flip_position`, `request_card` /
  `consume_card` (VRF), `finish_round` (commit + undelegate).
  SDK pin: `ephemeral-rollups-sdk 0.18` with `anchor-compat,vrf,crank`
  (0.20.x dropped anchor-compat; `#[vrf]` does not compile there) +
  Anchor 0.31.1.
- `tests/engine.test.mjs` — engine test suite (12 tests).
- `docs/` — architecture and build plan.

## Run it

```bash
npm test            # node --test tests/engine.test.mjs  (12/12)
npm run serve       # python3 -m http.server 4173 --directory app
# open http://localhost:4173
```

Program (devnet):

```bash
cd program && cargo fetch
anchor build        # anchor-cli 0.31.1
anchor deploy --provider.cluster devnet
```

## Status (15 Dec 2026, kickoff day)

- ✅ Playable guest demo: lobby, live/SIM feed, chart, flips, bots, hidden
  commit hashes, event cards, podium + reveal, season points, replay.
- ✅ Engine tests 12/12; all JS syntax-checked.
- 🔨 Anchor program source complete; program ID reserved
  `EERM5WGBEFRqvS7eyBdsZz7vLycMpQRkjbgoEq5A9m6M`, devnet build/deploy in
  progress (`MB.programId` + UI badge flip only after a proven transaction).
- 🔨 Client→program wiring (delegate / flip / VRF / commit txs), spectator
  mode, demo video, submission before 22 Dec 2026 17:00 WIB.

## License

MIT
