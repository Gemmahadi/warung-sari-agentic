# DEMO SCRIPT — manual pass for judges / Adi (no key needed)

Open the live site (or `python3 -m http.server 8000` locally). Everything
below works in **local mode** — no LLM key required.

1. **Home** — menu of 13 Indonesian dishes with prices (IDR) and stock.
   Note Bakso: stock 0, marked HABIS.
2. **Ask:** "Apa menu vegetarian?" → Gado-Gado, Nasi Pecel, Tempe Mendoan,
   Es Teh, Es Jeruk, Kopi Tubruk, Es Kelapa, Pisang Goreng.
3. **Ask:** "Tambah 2 nasi goreng ke keranjang" → cart shows 2 items,
   total Rp 30.000. The visible cart updates — same state the agent uses.
4. **Ask:** "Berapa harga bakso?" → "Rp 15.000 — stok 0 (HABIS hari ini)."
   The agent does not invent availability.
5. **Ask:** "Berapa ongkir untuk jarak 5 km?" → a consent dialog appears
   (peer Antar). Approve → "Ongkir zona sedang (3-7 km): Rp 12.000,
   estimasi 40 menit." Check the activity log: the peer was loaded, and
   the key was never sent to it.
6. **Ask:** "checkout, nama Budi, pickup" → a confirmation dialog owned
   by the runtime appears (cart + total). Approve → order WS-DEMO-0001,
   status card appears. It is a DEMO: no payment, no real food.
7. **LLM mode (optional):** open "Pengaturan model AI", pick OpenRouter,
   paste a key, save → the same questions now run through the model with
   tool calls. Delete the profile to go back to local mode.
8. **Manifest Checker:** open `checker.html` → "Check this site" → all
   checks green. Paste any other agentic site URL to check it.
9. **Files:** `agent-manifest.json`, `warung.network.json`, `links.json`,
   `agent.js` (runtime), `antar/` (peer network) are all public in the repo.
