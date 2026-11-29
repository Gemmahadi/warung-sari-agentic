/* Warung Sari — site state: menu, cart, demo checkout.
   Plain JavaScript, no dependencies, no backend. All state lives in this tab.
   The agent runtime (agent.js) calls these same functions through the
   registered site actions, so the agent and the visible page always agree. */
"use strict";

const Warung = (() => {
  const MENU = [
    { id: "nasi-goreng", name: "Nasi Goreng Kampung", price: 15000, spice: 2, vegetarian: false, stock: 20, desc: "Nasi, telur, ayam suwir, kerupuk. Favorit sejak 1998.", tags: ["nasi", "ayam", "telur"] },
    { id: "mie-ayam", name: "Mie Ayam Wonogiri", price: 13000, spice: 1, vegetarian: false, stock: 15, desc: "Mie kuning, ayam kecap, sawi, bakso kecil.", tags: ["mie", "ayam"] },
    { id: "soto-ayam", name: "Soto Ayam Lamongan", price: 14000, spice: 1, vegetarian: false, stock: 12, desc: "Kuah kuning bening, ayam suwir, koya, jeruk nipis.", tags: ["soto", "ayam", "kuah"] },
    { id: "gado-gado", name: "Gado-Gado Jakarta", price: 12000, spice: 1, vegetarian: true, stock: 10, desc: "Sayur rebus, tahu, tempe, telur, bumbu kacang.", tags: ["sayur", "tahu", "tempe", "telur"] },
    { id: "ayam-geprek", name: "Ayam Geprek Sambal Bawang", price: 16000, spice: 3, vegetarian: false, stock: 14, desc: "Ayam crispy digeprek, sambal bawang mentah. Paling pedas.", tags: ["ayam", "pedas", "sambal"] },
    { id: "nasi-pecel", name: "Nasi Pecel Madiun", price: 11000, spice: 2, vegetarian: true, stock: 9, desc: "Sayur, rempeyek, sambal pecel kacang.", tags: ["nasi", "sayur", "pecel"] },
    { id: "bakso", name: "Bakso Sapi", price: 15000, spice: 1, vegetarian: false, stock: 0, desc: "Bakso sapi, mie, tahu, seledri. HABIS hari ini.", tags: ["bakso", "sapi", "kuah"] },
    { id: "tempe-mendoan", name: "Tempe Mendoan (4 pcs)", price: 8000, spice: 0, vegetarian: true, stock: 18, desc: "Tempe tipis goreng setengah matang, sambal kecap.", tags: ["tempe", "gorengan"] },
    { id: "es-teh", name: "Es Teh Manis", price: 5000, spice: 0, vegetarian: true, stock: 30, desc: "Teh melati manis, es batu.", tags: ["teh", "minum", "es"] },
    { id: "es-jeruk", name: "Es Jeruk Peras", price: 6000, spice: 0, vegetarian: true, stock: 25, desc: "Jeruk peras asli, sedikit gula.", tags: ["jeruk", "minum", "es"] },
    { id: "kopi-tubruk", name: "Kopi Tubruk Gula Aren", price: 8000, spice: 0, vegetarian: true, stock: 16, desc: "Kopi robusta tubruk, gula aren.", tags: ["kopi", "minum"] },
    { id: "es-kelapa", name: "Es Kelapa Muda", price: 10000, spice: 0, vegetarian: true, stock: 2, desc: "Kelapa muda asli, hampir habis — sisa 2.", tags: ["kelapa", "minum", "es"] },
    { id: "pisang-goreng", name: "Pisang Goreng Coklat Keju", price: 10000, spice: 0, vegetarian: true, stock: 11, desc: "Pisang raja goreng, coklat, keju parut.", tags: ["pisang", "manis", "gorengan"] },
  ];

  const cart = new Map(); // item_id -> quantity
  let latestOrder = null;
  let orderSeq = 0;

  const rupiah = (n) => "Rp " + n.toLocaleString("id-ID");
  const findItem = (id) => MENU.find((m) => m.id === id);
  const findItemByName = (text) => {
    const t = (text || "").toLowerCase();
    return MENU.find((m) => m.name.toLowerCase().includes(t) || m.tags.some((tag) => t.includes(tag)));
  };

  function getMenu() {
    return MENU.map((m) => ({ ...m }));
  }

  function searchMenu({ query = "", vegetarian, max_spice, max_price } = {}) {
    const q = (query || "").toLowerCase().trim();
    return MENU.filter((m) => {
      if (vegetarian === true && !m.vegetarian) return false;
      if (typeof max_spice === "number" && m.spice > max_spice) return false;
      if (typeof max_price === "number" && m.price > max_price) return false;
      if (q) {
        const hay = (m.name + " " + m.desc + " " + m.tags.join(" ")).toLowerCase();
        if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
      }
      return true;
    }).map((m) => ({ ...m }));
  }

  function getCart() {
    const items = [];
    let total = 0;
    for (const [id, qty] of cart) {
      const item = findItem(id);
      if (!item) continue;
      items.push({ item_id: id, name: item.name, price: item.price, quantity: qty, subtotal: item.price * qty });
      total += item.price * qty;
    }
    return { items, total, count: items.reduce((s, i) => s + i.quantity, 0) };
  }

  function addToCart(item_id, quantity) {
    const item = findItem(item_id);
    if (!item) return { ok: false, error: `Menu '${item_id}' tidak ditemukan.` };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      return { ok: false, error: "Jumlah harus 1-20." };
    }
    if (item.stock <= 0) return { ok: false, error: `${item.name} sedang HABIS hari ini.` };
    const cur = cart.get(item_id) || 0;
    if (cur + quantity > item.stock) {
      return { ok: false, error: `Stok ${item.name} tinggal ${item.stock}. Kamu sudah punya ${cur} di keranjang.` };
    }
    cart.set(item_id, cur + quantity);
    renderCart();
    return { ok: true, item: item.name, quantity: cur + quantity, cart: getCart() };
  }

  function setCartQuantity(item_id, quantity) {
    const item = findItem(item_id);
    if (!item) return { ok: false, error: `Menu '${item_id}' tidak ditemukan.` };
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 20) {
      return { ok: false, error: "Jumlah harus 0-20." };
    }
    if (quantity > item.stock) return { ok: false, error: `Stok ${item.name} tinggal ${item.stock}.` };
    if (quantity === 0) cart.delete(item_id); else cart.set(item_id, quantity);
    renderCart();
    return { ok: true, item: item.name, quantity, cart: getCart() };
  }

  function checkoutDemoOrder({ name, fulfillment, address = "", notes = "" }) {
    const c = getCart();
    if (c.items.length === 0) return { ok: false, error: "Keranjang masih kosong." };
    if (!name || !name.trim()) return { ok: false, error: "Nama pemesan wajib diisi." };
    if (fulfillment !== "pickup" && fulfillment !== "delivery") {
      return { ok: false, error: "Pilih pickup (ambil sendiri) atau delivery (diantar)." };
    }
    if (fulfillment === "delivery" && !address.trim()) {
      return { ok: false, error: "Alamat wajib diisi untuk delivery." };
    }
    orderSeq += 1;
    const orderId = "WS-DEMO-" + String(orderSeq).padStart(4, "0");
    latestOrder = {
      order_id: orderId, status: "received", name: name.trim(), fulfillment,
      address: address.trim(), notes: notes.trim(), items: c.items,
      total: c.total, created_at: new Date().toISOString(), demo: true,
    };
    // Demo only: stock is NOT decremented and nothing is really ordered.
    cart.clear();
    renderCart();
    renderOrder(latestOrder);
    return { ok: true, order: latestOrder };
  }

  function getOrderStatus() {
    if (!latestOrder) return { ok: true, order: null, note: "Belum ada pesanan demo di tab ini." };
    return { ok: true, order: latestOrder };
  }

  /* ---- rendering (the same state the agent reads) ---- */
  function spiceLabel(n) { return ["tidak pedas", "pedas ringan", "pedas", "sangat pedas"][n] || ""; }

  function renderMenu() {
    const el = document.getElementById("menu-grid");
    if (!el) return;
    el.innerHTML = MENU.map((m) => {
      const out = m.stock <= 0;
      const low = !out && m.stock <= 2;
      return `<article class="dish${out ? " out" : ""}" data-id="${m.id}">
        <h3>${m.name}</h3>
        <p class="dish-desc">${m.desc}</p>
        <p class="dish-meta">${m.vegetarian ? '<span class="tag veg">Vegetarian</span>' : ""}<span class="tag">🌶 ${spiceLabel(m.spice)}</span>${low ? `<span class="tag low">Sisa ${m.stock}</span>` : ""}${out ? '<span class="tag out-tag">HABIS</span>' : ""}</p>
        <p class="dish-foot"><strong>${rupiah(m.price)}</strong><span class="stock">Stok: ${m.stock}</span></p>
        <button class="btn small" data-add="${m.id}" ${out ? "disabled" : ""}>+ Keranjang</button>
      </article>`;
    }).join("");
    el.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => {
      const r = addToCart(b.dataset.add, 1);
      if (!r.ok) alert(r.error);
    }));
  }

  function renderCart() {
    const el = document.getElementById("cart-body");
    const totalEl = document.getElementById("cart-total");
    const countEl = document.getElementById("cart-count");
    if (!el) return;
    const c = getCart();
    if (countEl) countEl.textContent = c.count;
    if (c.items.length === 0) {
      el.innerHTML = '<p class="muted">Keranjang masih kosong. Pilih dari menu, atau minta agen menambahkan.</p>';
    } else {
      el.innerHTML = c.items.map((i) => `<div class="cart-line">
        <span>${i.name}</span>
        <span class="qty"><button data-dec="${i.item_id}" aria-label="kurang">−</button> ${i.quantity} <button data-inc="${i.item_id}" aria-label="tambah">+</button></span>
        <span>${rupiah(i.subtotal)}</span></div>`).join("");
      el.querySelectorAll("[data-inc]").forEach((b) => b.addEventListener("click", () => { const r = setCartQuantity(b.dataset.inc, (cart.get(b.dataset.inc) || 0) + 1); if (!r.ok) alert(r.error); }));
      el.querySelectorAll("[data-dec]").forEach((b) => b.addEventListener("click", () => setCartQuantity(b.dataset.dec, (cart.get(b.dataset.dec) || 0) - 1)));
    }
    if (totalEl) totalEl.textContent = rupiah(c.total);
  }

  function renderOrder(order) {
    const el = document.getElementById("order-status");
    if (!el || !order) return;
    el.innerHTML = `<div class="order-card"><strong>${order.order_id}</strong> — ${order.status === "received" ? "Diterima (demo)" : order.status}<br>
      ${order.name} • ${order.fulfillment === "pickup" ? "Ambil sendiri" : "Delivery ke " + order.address}<br>
      Total: <strong>${rupiah(order.total)}</strong> • Ini pesanan DEMO — tidak ada pembayaran, tidak ada makanan yang benar-benar dipesan.</div>`;
  }

  function init() {
    renderMenu();
    renderCart();
  }

  return { MENU, getMenu, searchMenu, getCart, addToCart, setCartQuantity, checkoutDemoOrder, getOrderStatus, findItem, findItemByName, rupiah, init };
})();

document.addEventListener("DOMContentLoaded", () => Warung.init());
