# Rencana Build 15–22 Des 2026 (WIB)

Prinsip: vertikal slice playable di hari-2, polish + bukti MagicBlock sesudahnya.
Submit TIDAK menunggu hari terakhir — target submit pertama 21 Des, revisi 22 Des
bila platform mengizinkan update.

| Hari | Tanggal | Target keluar (definition of done) |
|---|---|---|
| 0 | 12–14 Des | Scaffold ini; cek Luma v11 + build.magicblock.app tiap hari; siapkan akun builder directory + Telegram builders bila dibuka. JANGAN bangun entry sebelum jendela resmi bila aturan melarang pre-build (cek teks v11 saat terbit). |
| 1 | Sel 15 Des | Verifikasi aturan v11 final (Luma/build platform: deadline jam persis, syarat ER/VRF, format submit). Anchor program: Room/PlayerState/flip/skor. Delegate ke ER devnet terbukti (tx link). Keputusan Private ER vs commit-hash. |
| 2 | Rab 16 Des | Frontend playable: lobby, chart Pyth live, flip LONG/SHORT/FLAT gasless via session key, skor real-time, buzzer + podium. Bot lawan untuk demo solo. |
| 3 | Kam 17 Des | VRF Event Cards (request+callback+proof UI) + Cranks timer. Reveal posisi/commit-hash. Commit hasil ke base layer + leaderboard. |
| 4 | Jum 18 Des | Spectator mode + tebak pemenang, replay ronde, emote on-chain, polish visual (animasi kartu, podium, sound toggle), mobile responsive. Audit web wajib: semua tab/fitur diklik desktop+mobile, console bersih. |
| 5 | Sab 19 Des | Hardening: fallback Pyth mati, ER macet, session kedaluwarsa; load test room penuh 8 pemain; README publik + diagram + screenshot/GIF. |
| 6 | Min 20 Des | Video demo ≤2 menit (guest 1-klik → kartu VRF → reveal → tx commit). Repo GitHub publik @sdwous rapi. Draft teks submit. |
| 7 | Sen 21 Des | SUBMIT di build.magicblock.app (atau jalur resmi v11). Verifikasi submission tampil + link demo hidup dari browser bersih. |
| 8 | Sel 22 Des | Buffer: perbaiki temuan, update submission bila diizinkan sebelum deadline jam persis, pantau pengumuman/Telegram. |

## Risiko & mitigasi
- Luma/build platform belum buka → cron 15 Des cek ulang; daftar begitu buka.
- Private ER devnet tidak stabil → fallback commit-hash (sudah didesain).
- Pyth devnet mati → feed SIM berlabel, skor tetap jalan.
- Faucet devnet kering → guest session + relayer; siapkan SOL devnet cadangan.
- Aturan pre-build → scaffold konsep saja sebelum 15 Des; kode entry mulai 15 Des.
