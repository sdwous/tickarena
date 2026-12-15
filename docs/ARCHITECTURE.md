# TickArena — Arsitektur

## Komponen
```
[Browser: Next.js] --wallet adapter--> [Solana devnet base layer]
      |  session key (gasless)              ^ commit hasil/skor
      v                                     |
[MagicBlock Ephemeral Rollup] --delegate/undelegate-- [Anchor program]
      |  VRF request/callback          Pyth price feed (base + ER mirror)
      v
[MagicBlock VRF]  [Cranks: timer kartu 15dtk + buzzer 90dtk]
```

## Akun on-chain (Anchor)
- `Room { code, asset, state: Lobby|Live|Reveal|Done, start_ts, card_seed_ref, players[8] }`
- `PlayerState { wallet, session_key, position: Long|Short|Flat, leverage, entry_price, virtual_balance, score, streak }`
- `EventCard { round, slot, kind, vrf_proof_ref, applied_ts }`
- `SeasonBoard { wallet, points, wins, best_score }` (commit dari hasil ronde)

## Alur MagicBlock (inti penilaian)
1. **Delegate**: saat ronde mulai, `Room` + `PlayerState` didelegasikan ke ER
   (`delegate` CPI MagicBlock). Semua aksi ronde jalan di ER: ~10ms, gasless.
2. **Session Keys**: pemain approve 1x di lobby; session key menandatangani
   `flip_position`, `set_leverage`, `emote` tanpa popup selama ronde.
3. **VRF**: crank memicu `request_randomness` tiap 15 dtk; callback VRF memilih
   kartu peristiwa; proof disimpan + ditautkan di UI ("verifiable, bukan server").
4. **Private ER (stretch hari 3–4)**: posisi pemain di state privat; reveal di
   buzzer. Fallback yang sudah dirancang: simpan `hash(position+salt)` publik di
   ER, reveal membuka salt — tetap anti-copy tanpa Private ER.
5. **Cranks**: tugas terjadwal untuk kartu + buzzer agar ronde jalan tanpa keeper
   manual; fallback crank lokal (script) bila devnet crank macet.
6. **Commit/undelegate**: hasil akhir + skor di-commit ke base layer; leaderboard
   season membaca base layer (permanen, bisa diaudit juri).

## Harga
Pyth devnet SOL/BTC/ETH USD; frontend streaming + program membaca harga saat
flip/buzzer untuk skor. Fallback: feed simulasi deterministik (seed dari VRF)
berlabel jelas "SIM" bila Pyth devnet mati — demo tidak pernah blank.

## Anti-cheat / fairness
- Skor dihitung program dari harga oracle, bukan klaim klien.
- Posisi tersembunyi/commit-hash mencegah copy-trading detik terakhir.
- Kartu peristiwa dari VRF, bukan server; semua pemain kena kartu yang sama.
- Modal virtual di MVP (tanpa stake uang asli) — hindari isu gambling/regulasi,
  fokus entertainment + skill; poin season = retensi.

## Permukaan juri (demo 60 detik)
Landing → "Play as guest" (session key otomatis, tanpa wallet) → room demo vs
3 bot on-chain → flip posisi gasless → kartu VRF muncul dengan proof → buzzer
reveal → podium + link tx commit. Tanpa install, tanpa SOL devnet manual
(faucet/relayer di belakang layar bila perlu).
