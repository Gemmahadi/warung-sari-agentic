/* Warung Sari — browser agent runtime (written from scratch for this project).
   Implements the minimum profile of the Worldwide Agentic Web MVP spec (0.3):
   - publishes/consumes agent-manifest.json + resolved .network.json + links.json
   - validates a network before running it (fail closed)
   - runs the agent graph in the browser: front agent -> specialists -> site actions
   - pluggable inference: local deterministic mode by default; optional BYOK
     (OpenAI-compatible router) chosen by the visitor. The visitor's key is kept
     in the visitor's browser (localStorage, origin-scoped) and is sent ONLY to
     the selected router — never to this site, a peer site, a prompt, a manifest,
     or a tool argument.
   - peer loading by URL convention with explicit visitor consent per origin;
     the peer runs in the caller's browser on the caller's router and limits.
   - registered site actions with JSON-Schema validation; commit actions
     (demo checkout) need a visitor confirmation dialog owned by the
     runtime, not the model, while reversible draft edits (cart) run
     immediately and stay visible.
   - bounded execution: max tool calls, max turns, max delegation depth, timeout.
   - minimal MCP client (JSON-RPC over HTTP) with consent before any contact.
   No dependencies. No server. No data leaves the browser except LLM calls the
   visitor explicitly configured. */
"use strict";

const AgentRuntime = (() => {
  const MAX_TOOL_CALLS = 10;
  const MAX_TURNS = 12;
  const MAX_DEPTH = 3;
  const TIMEOUT_MS = 90000;
  const PROFILE_KEY = "warung-sari-llm-profile-v1";
  const CONSENT_KEY = "warung-sari-peer-consent-v1"; // session only (sessionStorage)

  let manifest = null;
  let network = null;
  let links = null;
  let siteBase = null;
  let peerCache = {};
  let logEl = null;
  let chatEl = null;
  let modeEl = null;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rupiah = (n) => "Rp " + Number(n || 0).toLocaleString("id-ID");

  /* ---------- observable execution log ---------- */
  function log(kind, text) {
    const line = `[${new Date().toLocaleTimeString("id-ID")}] ${kind}: ${text}`;
    if (logEl) {
      const div = document.createElement("div");
      div.className = "log-line log-" + kind;
      div.textContent = line;
      logEl.appendChild(div);
      logEl.scrollTop = logEl.scrollHeight;
    }
    console.log("[agent]", line);
  }

  function chat(role, text) {
    if (!chatEl) return;
    const div = document.createElement("div");
    div.className = "msg msg-" + role;
    div.textContent = text;
    chatEl.appendChild(div);
    chatEl.scrollTop = chatEl.scrollHeight;
  }

  /* ---------- loading & validation (fail closed) ---------- */
  async function fetchJSON(url) {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status} saat mengambil ${url}`);
    return res.json();
  }

  function validateNetwork(net, man) {
    const errs = [];
    if (!net || typeof net !== "object") errs.push("network bukan objek JSON");
    if (!net.metadata || !net.metadata.name) errs.push("metadata.name hilang");
    if (!net.metadata || !net.metadata.front_man) errs.push("metadata.front_man hilang");
    if (!Array.isArray(net.tools) || net.tools.length === 0) errs.push("tools kosong atau bukan array");
    const names = new Set();
    (net.tools || []).forEach((t, i) => {
      if (!t.name) errs.push(`tools[${i}] tanpa nama`);
      else if (names.has(t.name)) errs.push(`agen/tool duplikat: ${t.name}`);
      else names.add(t.name);
      if (t.tools && !Array.isArray(t.tools)) errs.push(`${t.name}: tools bukan array`);
    });
    if (net.metadata && net.metadata.front_man && !names.has(net.metadata.front_man)) {
      errs.push(`front_man '${net.metadata.front_man}' tidak ada di tools`);
    }
    (net.tools || []).forEach((t) => {
      (t.tools || []).forEach((ref) => {
        if (typeof ref === "string") {
          const known = names.has(ref) || isSiteAction(ref, man) || isPeerRef(ref, net);
          if (!known) errs.push(`${t.name}: referensi '${ref}' tidak dikenal (bukan agen, site action, atau peer)`);
        } else if (ref && typeof ref === "object" && ref.url) {
          if (!/^https?:\/\//.test(ref.url)) errs.push(`${t.name}: URL MCP '${ref.url}' bukan http(s)`);
        } else if (ref) errs.push(`${t.name}: referensi tool tidak valid`);
      });
    });
    return errs;
  }

  function validateManifest(man) {
    const errs = [];
    if (!man || typeof man !== "object") return ["manifest bukan objek JSON"];
    if (!Array.isArray(man.networks) || man.networks.length === 0) errs.push("manifest.networks kosong");
    (man.networks || []).forEach((n) => {
      if (!n.name || !n.front_man || !n.hocon) errs.push(`network di manifest tidak lengkap: ${JSON.stringify(n)}`);
    });
    return errs;
  }

  /* ---------- site actions ---------- */
  // Declarations come from agent-manifest.json `actions`; handlers are the
  // site's own functions (same state the visible page uses).
  function actionDeclarations(man) {
    return ((man || manifest) && (man || manifest).actions) || [];
  }
  function isSiteAction(name, man) {
    return actionDeclarations(man).some((a) => a.name === name);
  }
  function actionDecl(name, man) {
    return actionDeclarations(man).find((a) => a.name === name);
  }

  function validateArgs(decl, args) {
    const schema = decl.input_schema || { type: "object", properties: {} };
    const errs = [];
    if (typeof args !== "object" || args === null) return ["argumen harus objek"];
    (schema.required || []).forEach((k) => {
      if (args[k] === undefined || args[k] === "") errs.push(`argumen wajib '${k}' hilang`);
    });
    Object.entries(schema.properties || {}).forEach(([k, p]) => {
      if (args[k] === undefined) return;
      if (p.type === "integer" && !Number.isInteger(args[k])) errs.push(`'${k}' harus integer`);
      if (p.type === "number" && typeof args[k] !== "number") errs.push(`'${k}' harus number`);
      if (p.type === "string" && typeof args[k] !== "string") errs.push(`'${k}' harus string`);
      if (p.type === "boolean" && typeof args[k] !== "boolean") errs.push(`'${k}' harus boolean`);
      if (p.enum && !p.enum.includes(args[k])) errs.push(`'${k}' harus salah satu dari ${p.enum.join(", ")}`);
      if (typeof args[k] === "number" && p.minimum !== undefined && args[k] < p.minimum) errs.push(`'${k}' < ${p.minimum}`);
      if (typeof args[k] === "number" && p.maximum !== undefined && args[k] > p.maximum) errs.push(`'${k}' > ${p.maximum}`);
    });
    return errs;
  }

  const handlers = {
    website_get_menu: () => ({ ok: true, menu: Warung.getMenu() }),
    website_search_menu: (a) => ({ ok: true, results: Warung.searchMenu(a) }),
    website_get_cart: () => ({ ok: true, cart: Warung.getCart() }),
    website_add_to_cart: (a) => Warung.addToCart(a.item_id, a.quantity),
    website_set_cart_quantity: (a) => Warung.setCartQuantity(a.item_id, a.quantity),
    website_checkout_demo_order: (a) => Warung.checkoutDemoOrder(a),
    website_get_order_status: () => Warung.getOrderStatus(),
    website_get_delivery_quote: (a) => quoteDelivery(a),
  };

  function quoteDelivery({ zone, distance_km } = {}) {
    const tariff = [
      { zone: "dekat", zone_km: "< 3 km", fee_idr: 8000, eta_minutes: 25 },
      { zone: "sedang", zone_km: "3-7 km", fee_idr: 12000, eta_minutes: 40 },
      { zone: "jauh", zone_km: "> 7 km", fee_idr: 18000, eta_minutes: 60 },
    ];
    let row = null;
    if (zone) row = tariff.find((t) => t.zone === zone);
    else if (typeof distance_km === "number") row = distance_km < 3 ? tariff[0] : distance_km <= 7 ? tariff[1] : tariff[2];
    if (!row) return { ok: true, tariff, note: "Pilih zona (dekat/sedang/jauh) atau beri jarak km." };
    return { ok: true, quote: row };
  }

  async function confirmWrite(decl, args) {
    // The runtime — not the model — owns confirmation. Show destination + args.
    return new Promise((resolve) => {
      const modal = document.getElementById("confirm-modal");
      const body = document.getElementById("confirm-body");
      const okBtn = document.getElementById("confirm-ok");
      const cancelBtn = document.getElementById("confirm-cancel");
      if (!modal) return resolve(true); // no UI: fail open only when no modal exists (dev)
      body.innerHTML = `<p>Agen meminta tindakan <strong>${decl.name}</strong> (${decl.effect}).</p>
        <pre>${JSON.stringify(args, null, 2)}</pre>
        <p class="muted">Periksa dulu sebelum menyetujui. Tindakan ini berjalan di situs ini saja.</p>`;
      modal.classList.add("open");
      const done = (v) => { modal.classList.remove("open"); okBtn.onclick = null; cancelBtn.onclick = null; resolve(v); };
      okBtn.onclick = () => done(true);
      cancelBtn.onclick = () => done(false);
    });
  }

  async function dispatchSiteAction(name, args, opts = {}) {
    const decl = actionDecl(name, opts.manifest);
    if (!decl) return { ok: false, error: `Site action '${name}' tidak dideklarasikan di manifest.` };
    const errs = validateArgs(decl, args || {});
    if (errs.length) return { ok: false, error: "Argumen tidak valid: " + errs.join("; ") };
    if (decl.effect === "commit" && !opts.preConfirmed) {
      const approved = await confirmWrite(decl, args);
      if (!approved) {
        log("consent", `Tindakan ${name} DITOLAK oleh pengunjung.`);
        return { ok: false, error: "Pengunjung membatalkan tindakan ini." };
      }
      log("consent", `Tindakan ${name} DISETUJUI oleh pengunjung.`);
    }
    const fn = handlers[name];
    if (!fn) return { ok: false, error: `Site action '${name}' belum punya handler di situs ini.` };
    try {
      const res = await fn(args || {});
      log("tool", `${name}(${JSON.stringify(args || {})}) -> ${res.ok === false ? "GAGAL: " + res.error : "OK"}`);
      return res;
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  }

  /* ---------- peer loading ---------- */
  function isPeerRef(name, net) {
    const netName = (net && net.metadata && net.metadata.name) || (network && network.metadata && network.metadata.name);
    const map = (links && links.networks && links.networks[netName]) || {};
    return Object.prototype.hasOwnProperty.call(map, name);
  }
  function peerUrlFor(name) {
    const map = (links.networks[network.metadata.name] || {});
    const raw = map[name];
    if (!raw) return null;
    return new URL(raw, siteBase).href; // e.g. ./antar/antar -> https://site/antar/antar
  }
  function peerBaseFromUrl(peerUrl) {
    const u = new URL(peerUrl);
    const parts = u.pathname.split("/").filter(Boolean);
    parts.pop(); // network name is the final path component
    return `${u.origin}/${parts.join("/")}${parts.length ? "/" : ""}`;
  }

  function consentGiven(origin) {
    try {
      const set = JSON.parse(sessionStorage.getItem(CONSENT_KEY) || "[]");
      return set.includes(origin);
    } catch { return false; }
  }
  function rememberConsent(origin) {
    try {
      const set = JSON.parse(sessionStorage.getItem(CONSENT_KEY) || "[]");
      if (!set.includes(origin)) set.push(origin);
      sessionStorage.setItem(CONSENT_KEY, JSON.stringify(set));
    } catch { /* ignore */ }
  }

  async function askPeerConsent(origin, purpose) {
    if (consentGiven(origin)) return true;
    return new Promise((resolve) => {
      const modal = document.getElementById("peer-modal");
      const body = document.getElementById("peer-body");
      const okBtn = document.getElementById("peer-ok");
      const cancelBtn = document.getElementById("peer-cancel");
      if (!modal) return resolve(false);
      body.innerHTML = `<p>Agen ingin menghubungi situs peer:</p>
        <p><strong>Origin:</strong> ${origin}</p>
        <p><strong>Tujuan:</strong> ${purpose}</p>
        <p class="muted">Peer berjalan di browser kamu dengan router dan batasan kamu. Kunci LLM kamu TIDAK dikirim ke peer. Persetujuan ini hanya berlaku untuk sesi ini.</p>`;
      modal.classList.add("open");
      const done = (v) => { modal.classList.remove("open"); okBtn.onclick = null; cancelBtn.onclick = null; if (v) rememberConsent(origin); resolve(v); };
      okBtn.onclick = () => done(true);
      cancelBtn.onclick = () => done(false);
    });
  }

  async function loadPeer(name) {
    if (peerCache[name]) return peerCache[name];
    const peerUrl = peerUrlFor(name);
    if (!peerUrl) throw new Error(`Peer '${name}' tidak ada di links.json.`);
    const base = peerBaseFromUrl(peerUrl);
    const origin = new URL(base).origin;
    const allowed = (manifest.allowed_peers || []).some((p) => new URL(p, siteBase).origin === origin || new URL(p, siteBase).href === base);
    if (manifest.peer_policy !== "open" && !allowed) {
      throw new Error(`Origin peer ${origin} tidak ada di allowed_peers manifest (peer_policy: ${manifest.peer_policy}).`);
    }
    const ok = await askPeerConsent(origin, `Memuat network '${name}' (delivery) dari ${base}`);
    if (!ok) throw new Error("Pengunjung menolak menghubungi peer.");
    log("peer", `Memuat manifest peer dari ${base}agent-manifest.json`);
    const pman = await fetchJSON(base + "agent-manifest.json");
    const entry = (pman.networks || []).find((n) => n.name === name);
    if (!entry) throw new Error(`Peer tidak mempublikasikan network bernama persis '${name}'. Gagal tertutup — tidak memilih network lain.`);
    const pnet = await fetchJSON(new URL(entry.hocon, base).href);
    const errs = validateNetwork(pnet, pman);
    if (errs.length) throw new Error("Network peer tidak valid: " + errs.join("; "));
    const peer = { manifest: pman, network: pnet, base, origin };
    peerCache[name] = peer;
    log("peer", `Peer '${name}' dimuat. Kunci LLM TIDAK dikirim ke ${origin}; peer memakai router pengunjung.`);
    return peer;
  }

  /* ---------- minimal MCP client (consent first) ---------- */
  async function callMCP(url, allowedTools, method, params) {
    const origin = new URL(url).origin;
    const ok = await askPeerConsent(origin, `Memanggil MCP server ${url} (${method})`);
    if (!ok) throw new Error("Pengunjung menolak menghubungi MCP server.");
    const body = { jsonrpc: "2.0", id: Date.now(), method, params: params || {} };
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`MCP HTTP ${res.status}`);
    const data = await res.json();
    if (data.error) throw new Error("MCP error: " + JSON.stringify(data.error));
    return data.result;
  }

  /* ---------- inference: BYOK profile ---------- */
  function getProfile() {
    try { return JSON.parse(localStorage.getItem(PROFILE_KEY) || "null"); } catch { return null; }
  }
  function saveProfile(p) {
    if (p) localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
    else localStorage.removeItem(PROFILE_KEY);
    renderMode();
  }
  function llmMode() { const p = getProfile(); return !!(p && p.baseUrl && p.model && p.key); }

  async function callLLM(messages, tools, opts = {}) {
    const p = getProfile();
    if (!p) throw new Error("Mode LLM butuh kunci: isi pengaturan model di bawah chat.");
    const url = p.baseUrl.replace(/\/$/, "") + "/chat/completions";
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + p.key },
        body: JSON.stringify({ model: p.model, messages, tools: tools && tools.length ? tools : undefined, temperature: 0.2 }),
      });
      if (!res.ok) {
        const t = await res.text().catch(() => "");
        throw new Error(`Router LLM HTTP ${res.status}: ${t.slice(0, 200)}`);
      }
      return await res.json();
    } finally { clearTimeout(timer); }
  }

  function toolsForLLM(agent, ctx) {
    // Model-visible functions: site actions + delegation to sibling agents/peers.
    const fns = [];
    (agent.tools || []).forEach((ref) => {
      if (typeof ref !== "string") return; // MCP refs handled separately
      const decl = actionDecl(ref, ctx.man);
      if (decl) {
        fns.push({ type: "function", function: { name: decl.name, description: decl.description, parameters: decl.input_schema } });
      } else if (ref === "antar" || isPeerRef(ref, ctx.net)) {
        fns.push({ type: "function", function: { name: "ask_peer_" + ref, description: `Ask the peer network '${ref}' (delivery partner). Use for delivery fees/times.`, parameters: { type: "object", properties: { question: { type: "string" } }, required: ["question"] } } });
      } else {
        const sub = (ctx.net.tools || []).find((t) => t.name === ref);
        if (sub) fns.push({ type: "function", function: { name: "ask_" + ref, description: sub.function?.description || ref, parameters: { type: "object", properties: { question: { type: "string" } }, required: ["question"] } } });
      }
    });
    return fns;
  }

  /* ---------- local deterministic responder (no key needed) ---------- */
  const norm = (s) => (s || "").toLowerCase();
  function findMenuMention(text) {
    const t = norm(text);
    return Warung.getMenu().find((m) => t.includes(norm(m.name).split(" ").slice(0, 2).join(" ")) || m.tags.some((tag) => t.includes(tag)));
  }

  async function runLocal(agentName, userText, depth) {
    const t = norm(userText);
    const isPeer = agentName === "__peer_antar__";
    if (isPeer) {
      const m = t.match(/(\d+(?:[.,]\d+)?)\s*km/);
      const zone = t.includes("jauh") ? "jauh" : t.includes("sedang") || (m && +m[1].replace(",", ".") >= 3 && +m[1].replace(",", ".") <= 7) ? "sedang" : t.includes("dekat") || (m && +m[1].replace(",", ".") < 3) ? "dekat" : null;
      const q = quoteDelivery(zone ? { zone } : m ? { distance_km: parseFloat(m[1].replace(",", ".")) } : {});
      if (q.quote) return `Ongkir zona ${q.quote.zone} (${q.quote.zone_km}): ${rupiah(q.quote.fee_idr)}, estimasi ${q.quote.eta_minutes} menit.`;
      return `Ongkir Antar: dekat (<3 km) ${rupiah(8000)} ±25 mnt; sedang (3-7 km) ${rupiah(12000)} ±40 mnt; jauh (>7 km) ${rupiah(18000)} ±60 mnt. Sebutkan jarak atau zonanya, saya hitungkan.`;
    }
    // Delivery -> delegate to peer (with consent)
    if (/(ongkir|ongkos kirim|antar|delivery|diantar|berapa lama|jauh)/.test(t)) {
      try {
        const peer = await loadPeer("antar");
        log("delegate", "sari -> peer antar (kurir)");
        return await runLocal("__peer_antar__", userText, depth + 1);
      } catch (e) {
        return `Untuk ongkir saya perlu memuat network Antar, tapi: ${e.message}`;
      }
    }
    if (/(halo|hai|hi\b|selamat|pagi|siang|sore|malam)/.test(t) && t.length < 30) {
      return "Halo! Saya Sari dari Warung Sari. Mau lihat menu, cari yang vegetarian, atau pesan? Coba: “apa menu vegetarian?” atau “tambah 2 nasi goreng”.";
    }
    if (/(bantuan|help|bisa apa|fitur)/.test(t)) {
      return "Saya bisa: menampilkan menu, mencari menu vegetarian/pedas/budget, menambahkan ke keranjang, melihat keranjang, menyiapkan pesanan demo, dan menanyakan ongkir ke kurir Antar. Semua jawaban dari data warung yang asli — bukan karangan.";
    }
    if (/(keranjang|cart)/.test(t) && !/tambah/.test(t)) {
      const c = Warung.getCart();
      if (!c.items.length) return "Keranjang masih kosong.";
      return "Keranjang:\n" + c.items.map((i) => `• ${i.quantity}× ${i.name} — ${rupiah(i.subtotal)}`).join("\n") + `\nTotal: ${rupiah(c.total)}`;
    }
    if (/(status|pesanan saya|order saya)/.test(t)) {
      const s = Warung.getOrderStatus();
      if (!s.order) return "Belum ada pesanan demo di tab ini.";
      return `Pesanan ${s.order.order_id}: ${s.order.status}, total ${rupiah(s.order.total)} (${s.order.fulfillment}). Ini pesanan DEMO.`;
    }
    if (/(checkout|pesan|bayar|order)/.test(t) && !/tambah/.test(t)) {
      const c = Warung.getCart();
      if (!c.items.length) return "Keranjang masih kosong — tambah menu dulu sebelum checkout.";
      const nameM = t.match(/(?:nama|atas nama)\s+([a-z ]+)/);
      const fulfillment = /(delivery|diantar|antar ke|kirim)/.test(t) ? "delivery" : "pickup";
      const addrM = t.match(/alamat\s+(.+)/);
      if (!nameM) {
        return `Siap checkout (DEMO):\n${c.items.map((i) => `• ${i.quantity}× ${i.name}`).join("\n")}\nTotal: ${rupiah(c.total)}\nSebutkan nama + ambil sendiri (pickup) atau diantar (delivery + alamat). Contoh: “checkout, nama Budi, pickup”. Saya akan minta konfirmasi kamu sebelum memproses.`;
      }
      const rawName = nameM[1].trim();
      const capName = rawName.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
      const args = { name: capName, fulfillment, address: fulfillment === "delivery" ? (addrM ? addrM[1].trim() : "") : "" };
      if (fulfillment === "delivery" && !args.address) return "Untuk delivery, sebutkan alamatnya. Contoh: “checkout, nama Budi, delivery, alamat Jalan Malioboro 12”.";
      const r = await dispatchSiteAction("website_checkout_demo_order", args);
      if (!r.ok) return r.error;
      return `Pesanan demo ${r.order.order_id} diterima! Total ${rupiah(r.order.total)} (${fulfillment === "pickup" ? "ambil sendiri" : "delivery ke " + args.address}). Ingat: ini DEMO — tidak ada pembayaran dan tidak ada makanan yang benar-benar dipesan.`;
    }
    // Add to cart: "tambah 2 nasi goreng" / "tambah es teh"
    let m = t.match(/tambah\s+(\d+)?\s*(.+)/);
    if (m) {
      const qty = m[1] ? parseInt(m[1], 10) : 1;
      const item = findMenuMention(m[2]) || Warung.getMenu().find((x) => norm(x.name).includes(m[2].trim()));
      if (!item) return `Saya tidak menemukan menu “${m[2].trim()}”. Lihat daftar menu di atas, atau tanya saya.`;
      const r = await dispatchSiteAction("website_add_to_cart", { item_id: item.id, quantity: qty });
      if (!r.ok) return r.error;
      return `Ditambahkan: ${qty}× ${item.name}. Keranjang sekarang: ${r.cart.count} item, total ${rupiah(r.cart.total)}.`;
    }
    if (/(vegetarian|vegan|sayur|tanpa daging)/.test(t)) {
      const r = Warung.searchMenu({ vegetarian: true });
      const avail = r.filter((x) => x.stock > 0);
      return "Menu vegetarian yang tersedia:\n" + avail.map((x) => `• ${x.name} — ${rupiah(x.price)} (stok ${x.stock})`).join("\n");
    }
    if (/(pedas|pedes|sambal)/.test(t)) {
      const lvl = /level\s*1|ringan|tidak.*pedas/.test(t) ? 1 : /level\s*3|sangat/.test(t) ? 3 : 3;
      const r = Warung.searchMenu({ max_spice: lvl }).filter((x) => x.stock > 0);
      return `Menu dengan level pedas maks ${lvl}:\n` + r.map((x) => `• ${x.name} — ${rupiah(x.price)}`).join("\n");
    }
    if (/(harga|berapa|budget|murah|di bawah|dibawah)/.test(t)) {
      const num = t.match(/(\d+)\s*(ribu|rb|k\b)?/);
      const item = findMenuMention(t);
      if (item) return `${item.name}: ${rupiah(item.price)} — stok ${item.stock}${item.stock === 0 ? " (HABIS hari ini)" : ""}. ${item.desc}`;
      if (num) {
        const max = parseInt(num[1], 10) * (num[2] ? 1000 : 1);
        const r = Warung.searchMenu({ max_price: max }).filter((x) => x.stock > 0);
        if (!r.length) return `Tidak ada menu di bawah ${rupiah(max)}.`;
        return `Menu di bawah ${rupiah(max)}:\n` + r.map((x) => `• ${x.name} — ${rupiah(x.price)}`).join("\n");
      }
      const menu = Warung.getMenu();
      return "Daftar harga:\n" + menu.map((x) => `• ${x.name} — ${rupiah(x.price)}${x.stock === 0 ? " (HABIS)" : ""}`).join("\n");
    }
    if (/(menu|makan|makanan|minum|daftar)/.test(t)) {
      const menu = Warung.getMenu().filter((x) => x.stock > 0);
      return "Menu Warung Sari hari ini:\n" + menu.map((x) => `• ${x.name} — ${rupiah(x.price)}${x.vegetarian ? " (vegetarian)" : ""}`).join("\n") + "\nBakso sedang HABIS hari ini. Mau yang mana?";
    }
    // Fallback: grounded menu search on keywords
    const hits = Warung.searchMenu({ query: t.replace(/[^a-z0-9 ]/g, " ").split(" ").filter((w) => w.length > 3).slice(0, 3).join(" ") });
    if (hits.length) {
      return "Yang paling cocok dari menu kami:\n" + hits.filter((x) => x.stock > 0).map((x) => `• ${x.name} — ${rupiah(x.price)}: ${x.desc}`).join("\n");
    }
    return "Maaf, saya belum paham. Saya bisa bantu soal menu, harga, vegetarian, keranjang, pesanan demo, dan ongkir. Coba: “apa menu vegetarian?” atau “tambah 2 nasi goreng”.";
  }

  /* ---------- LLM agent loop ---------- */
  function groundedContext() {
    const menu = Warung.getMenu().map((m) => `${m.name} (${m.id}): ${rupiah(m.price)}, pedas ${m.spice}/3, ${m.vegetarian ? "vegetarian" : "non-veg"}, stok ${m.stock}`).join("\n");
    const c = Warung.getCart();
    const cart = c.items.length ? c.items.map((i) => `${i.quantity}x ${i.name} = ${rupiah(i.subtotal)}`).join("; ") + ` | Total ${rupiah(c.total)}` : "(kosong)";
    return `DATA WARUNG (sumber kebenaran — jangan dikarang):\nMENU:\n${menu}\nKERANJANG SAAT INI: ${cart}\nSemua harga IDR. Checkout adalah DEMO (tanpa pembayaran).`;
  }

  async function runLLMAgent(agent, userText, depth, history, ctx) {
    const tools = toolsForLLM(agent, ctx);
    const messages = [
      { role: "system", content: agent.instructions + "\n\n" + groundedContext() },
      ...(history || []),
      { role: "user", content: userText },
    ];
    let calls = 0;
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const data = await callLLM(messages, tools);
      const msg = data.choices?.[0]?.message;
      if (!msg) throw new Error("Router LLM mengembalikan respons kosong.");
      messages.push(msg);
      const toolCalls = msg.tool_calls || [];
      if (!toolCalls.length) return msg.content || "(agen tidak menjawab)";
      for (const tc of toolCalls) {
        if (++calls > MAX_TOOL_CALLS) throw new Error("Batas tool call tercapai (" + MAX_TOOL_CALLS + ") — eksekusi dihentikan.");
        const fname = tc.function?.name;
        let args = {};
        try { args = JSON.parse(tc.function?.arguments || "{}"); } catch { args = {}; }
        log("tool-call", `${agent.name} -> ${fname} ${JSON.stringify(args)}`);
        let result;
        if (fname.startsWith("ask_peer_")) {
          const peerName = fname.replace("ask_peer_", "");
          const peer = await loadPeer(peerName);
          const peerFront = peer.network.tools.find((t) => t.name === peer.network.metadata.front_man);
          result = { ok: true, answer: await runAgent(peer.network, peerFront, args.question || userText, depth + 1, [], true, { net: peer.network, man: peer.manifest }) };
        } else if (fname.startsWith("ask_")) {
          const sub = ctx.net.tools.find((t) => t.name === fname.replace("ask_", ""));
          result = sub ? { ok: true, answer: await runAgent(ctx.net, sub, args.question || userText, depth + 1, [], false, ctx) }
                       : { ok: false, error: "Sub-agen tidak ditemukan" };
        } else if (isSiteAction(fname, ctx.man)) {
          result = await dispatchSiteAction(fname, args, { manifest: ctx.man });
        } else {
          result = { ok: false, error: `Tool '${fname}' tidak dikenal.` };
        }
        messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(result).slice(0, 4000) });
      }
    }
    throw new Error("Batas giliran agen tercapai — jawaban tidak selesai.");
  }

  async function runAgent(net, agent, userText, depth, history, isPeer, ctx) {
    if (depth > MAX_DEPTH) throw new Error("Batas delegasi agen tercapai.");
    ctx = ctx || { net, man: manifest };
    if (llmMode()) {
      log("agent", `Menjalankan agen '${agent.name}' (mode LLM, depth ${depth})`);
      return runLLMAgent(agent, userText, depth, history, ctx);
    }
    log("agent", `Menjalankan agen '${agent.name}' (mode lokal deterministik, depth ${depth})`);
    // Local mode: front agent routes; specialists answer from their own slice.
    if (agent.name === "menu_guide") {
      const t = norm(userText);
      if (/vegetarian/.test(t)) return runLocal("sari", userText, depth);
      return runLocal("sari", userText, depth);
    }
    return runLocal(isPeer ? "__peer_antar__" : "sari", userText, depth);
  }

  async function handleUser(text) {
    const started = Date.now();
    chat("user", text);
    chat("agent", "…");
    const thinking = chatEl.lastChild;
    try {
      const front = network.tools.find((t) => t.name === network.metadata.front_man);
      const answer = await runAgent(network, front, text, 0, []);
      thinking.textContent = answer;
      log("done", `Selesai dalam ${Date.now() - started} ms (mode: ${llmMode() ? "LLM BYOK" : "lokal"}).`);
    } catch (e) {
      thinking.textContent = "Maaf, ada kendala: " + (e.message || e) + " (gagal tertutup — tidak ada jawaban karangan).";
      log("error", String(e && e.message || e));
    }
  }

  /* ---------- settings UI ---------- */
  function renderMode() {
    if (!modeEl) return;
    const p = getProfile();
    modeEl.innerHTML = llmMode()
      ? `Mode: <strong>LLM (BYOK)</strong> — ${p.label || p.providerId} • model ${p.model} • kunci hanya dikirim ke router. <button id="mode-clear" class="btn small">Hapus kunci</button>`
      : `Mode: <strong>Lokal (tanpa kunci LLM)</strong> — agen deterministik dari data warung asli. Isi kunci di bawah untuk mode LLM.`;
    const clear = document.getElementById("mode-clear");
    if (clear) clear.onclick = () => { saveProfile(null); chat("agent", "Kunci dihapus. Kembali ke mode lokal."); };
  }

  function bindSettings() {
    const providerSel = document.getElementById("llm-provider");
    const baseEl = document.getElementById("llm-base");
    const modelEl = document.getElementById("llm-model");
    const keyEl = document.getElementById("llm-key");
    const saveBtn = document.getElementById("llm-save");
    const delBtn = document.getElementById("llm-delete");
    if (!providerSel) return;
    const providers = manifest.router?.byok?.providers || [];
    providerSel.innerHTML = providers.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");
    const apply = () => {
      const p = providers.find((x) => x.id === providerSel.value);
      if (!p) return;
      if (p.id !== "custom") { baseEl.value = p.base_url; modelEl.value = p.default_model; baseEl.disabled = true; modelEl.disabled = false; }
      else { baseEl.disabled = false; baseEl.value = ""; modelEl.value = ""; }
    };
    providerSel.onchange = apply;
    apply();
    const saved = getProfile();
    if (saved) {
      providerSel.value = saved.providerId || "openrouter";
      apply();
      baseEl.value = saved.baseUrl || baseEl.value;
      modelEl.value = saved.model || modelEl.value;
      keyEl.value = "";
      keyEl.placeholder = "Kunci tersimpan (tidak ditampilkan) — isi ulang untuk mengganti";
    }
    saveBtn.onclick = () => {
      const key = keyEl.value.trim();
      if (!key) { alert("Isi API key dulu."); return; }
      if (!baseEl.value.trim() || !modelEl.value.trim()) { alert("Isi base URL dan model."); return; }
      saveProfile({ providerId: providerSel.value, label: providerSel.options[providerSel.selectedIndex].text, baseUrl: baseEl.value.trim(), model: modelEl.value.trim(), key });
      log("settings", `Profil LLM disimpan (provider ${providerSel.value}, model ${modelEl.value.trim()}). Kunci hanya di localStorage origin ini.`);
      chat("agent", "Pengaturan LLM disimpan. Sekarang saya menjawab lewat model yang kamu pilih — kunci hanya dikirim ke router itu.");
    };
    delBtn.onclick = () => { saveProfile(null); keyEl.value = ""; chat("agent", "Profil LLM dihapus."); };
  }

  /* ---------- boot ---------- */
  async function boot() {
    logEl = document.getElementById("agent-log");
    chatEl = document.getElementById("agent-chat");
    modeEl = document.getElementById("llm-mode");
    siteBase = new URL("./", window.location.href).href;
    try {
      manifest = await fetchJSON(siteBase + "agent-manifest.json");
      const merrs = validateManifest(manifest);
      if (merrs.length) throw new Error("Manifest tidak valid: " + merrs.join("; "));
      const entry = manifest.networks[0];
      network = await fetchJSON(new URL(entry.hocon, siteBase).href);
      links = await fetchJSON(siteBase + (manifest.links || "links.json"));
      const nerrs = validateNetwork(network, manifest);
      if (nerrs.length) throw new Error("Network tidak valid: " + nerrs.join("; "));
      log("boot", `Manifest OK: network '${network.metadata.name}', front agent '${network.metadata.front_man}'. Spec ${manifest.site?.spec || "?"}; peer_policy ${manifest.peer_policy}.`);
      log("boot", "Site actions terdaftar: " + actionDeclarations().map((a) => a.name).join(", "));
    } catch (e) {
      log("error", "Boot gagal: " + (e.message || e));
      if (chatEl) chat("agent", "Agen tidak bisa dimuat: " + (e.message || e));
      return false;
    }
    renderMode();
    bindSettings();
    const input = document.getElementById("agent-input");
    const send = document.getElementById("agent-send");
    const ask = () => {
      const v = (input.value || "").trim();
      if (!v) return;
      input.value = "";
      handleUser(v);
    };
    if (send) send.onclick = ask;
    if (input) input.addEventListener("keydown", (e) => { if (e.key === "Enter") ask(); });
    document.querySelectorAll("[data-ask]").forEach((b) => b.addEventListener("click", () => handleUser(b.dataset.ask)));
    chat("agent", "Halo! Saya Sari dari Warung Sari. Tanya menu, pesan, atau ongkir — saya jawab dari data warung yang asli. " + (llmMode() ? "Mode LLM aktif." : "Saat ini mode lokal (tanpa kunci LLM); pasang kunci di pengaturan untuk mode LLM."));
    return true;
  }

  return { boot, loadPeer, dispatchSiteAction, validateNetwork, validateManifest, getProfile, llmMode };
})();

document.addEventListener("DOMContentLoaded", () => AgentRuntime.boot());
