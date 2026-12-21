const $ = (id) => document.getElementById(id);

const CART_KEY = 'nova-store-cart-v1';
const ORDER_STATUSES = ['confirmed', 'shipped', 'delivered', 'cancelled'];

const state = {
  view: 'shop',
  products: [],
  allProducts: [],
  categories: [],
  orders: [],
  category: 'All',
  q: '',
  sort: '',
  cart: loadCart(),
  shippingThresholdCents: 10000,
  shippingFeeCents: 800,
  checkoutOpen: false,
  lastOrder: null,
  info: null
};

let toastTimer = null;

function formatMoney(cents) {
  return '$' + (Number(cents || 0) / 100).toFixed(2);
}

function loadCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((i) => Number.isInteger(i.productId) && Number.isInteger(i.quantity) && i.quantity > 0);
  } catch {
    return [];
  }
}

function saveCart() {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
  } catch { /* ignore storage errors */ }
}

function toast(msg, isError = false) {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast' + (isError ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
}

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/* ---------- Navigation ---------- */
function setView(view) {
  state.view = view;
  document.querySelectorAll('.nav-link').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });
  document.querySelectorAll('.view').forEach((sec) => {
    sec.classList.toggle('hidden', sec.id !== 'view-' + view);
  });
  if (view === 'orders') loadOrders();
  if (view === 'admin') {
    loadInfo();
    renderAdminProducts();
  }
}

document.querySelectorAll('.nav-link').forEach((btn) => {
  btn.addEventListener('click', () => setView(btn.dataset.view));
});
$('brandBtn').addEventListener('click', () => setView('shop'));

/* ---------- Platform Info ---------- */
async function loadInfo() {
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const pill = $('envPill');
  pill.className = 'env-pill ' + (isLocal ? 'local' : 'live');

  try {
    const info = await api('/api/info');
    state.info = info;
    state.shippingThresholdCents = info.shippingThresholdCents ?? 10000;
    state.shippingFeeCents = info.shippingFeeCents ?? 800;

    const shortStorage = info.storage.startsWith('PostgreSQL') ? 'Postgres' : 'Memory';
    pill.textContent = `${isLocal ? 'Local' : 'Live'} · ${shortStorage}`;
    $('statStorage').textContent = shortStorage;

    const rows = [
      ['Origin', location.origin],
      ['Platform', info.platform],
      ['Node.js', info.node],
      ['Environment', info.environment],
      ['Storage', info.storage],
      ['Uptime', info.uptimeSeconds + ' s']
    ];
    const dl = $('systemInfo');
    dl.textContent = '';
    rows.forEach(([k, v]) => {
      const wrap = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      wrap.append(dt, dd);
      dl.append(wrap);
    });
  } catch (e) {
    pill.textContent = 'API offline';
    $('systemInfo').textContent = 'Could not reach API: ' + e.message;
  }
}

$('healthBtn').addEventListener('click', async () => {
  const out = $('healthOut');
  out.textContent = 'checking...';
  const t = performance.now();
  try {
    const r = await api('/api/health');
    out.textContent = `${r.status.toUpperCase()} in ${Math.round(performance.now() - t)} ms`;
  } catch (e) {
    out.textContent = 'FAILED: ' + e.message;
  }
});

/* ---------- Products ---------- */
async function loadProducts() {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.category && state.category !== 'All') params.set('category', state.category);
  if (state.sort) params.set('sort', state.sort);

  try {
    const [{ products, categories }, allRes] = await Promise.all([
      api('/api/products' + (params.toString() ? '?' + params.toString() : '')),
      params.toString() ? api('/api/products') : Promise.resolve(null)
    ]);
    state.products = products;
    state.allProducts = allRes ? allRes.products : products;
    state.categories = categories;

    $('statProducts').textContent = String(state.allProducts.length);
    $('statInStock').textContent = String(state.allProducts.filter((p) => p.stock > 0).length);

    renderCategories();
    renderProducts();
    renderAdminProducts();
    syncCartWithCatalog();
    renderCart();
  } catch (e) {
    $('productGrid').textContent = 'Failed to load products: ' + e.message;
  }
}

function renderCategories() {
  const wrap = $('categoryChips');
  wrap.textContent = '';
  const all = ['All', ...state.categories];
  all.forEach((cat) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip' + (state.category === cat ? ' active' : '');
    btn.textContent = cat;
    btn.addEventListener('click', () => {
      state.category = cat;
      loadProducts();
    });
    wrap.append(btn);
  });
}

function stockBadge(stock) {
  const span = document.createElement('span');
  if (stock <= 0) {
    span.className = 'stock-badge out';
    span.textContent = 'Out of stock';
  } else if (stock <= 5) {
    span.className = 'stock-badge low';
    span.textContent = `Only ${stock} left`;
  } else {
    span.className = 'stock-badge in';
    span.textContent = `${stock} in stock`;
  }
  return span;
}

function renderProducts() {
  const grid = $('productGrid');
  grid.textContent = '';

  if (!state.products.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.style.gridColumn = '1 / -1';
    empty.textContent = 'No products match your search.';
    grid.append(empty);
    return;
  }

  state.products.forEach((p) => {
    const card = document.createElement('article');
    card.className = 'product-card';

    const media = document.createElement('div');
    media.className = 'product-media';
    const img = document.createElement('img');
    img.src = p.image_url || '/images/box.svg';
    img.alt = p.name;
    img.loading = 'lazy';
    media.append(img, stockBadge(p.stock));

    const body = document.createElement('div');
    body.className = 'product-body';

    const cat = document.createElement('span');
    cat.className = 'product-cat';
    cat.textContent = p.category;

    const title = document.createElement('h3');
    title.className = 'product-title';
    title.textContent = p.name;

    const desc = document.createElement('p');
    desc.className = 'product-desc';
    desc.textContent = p.description || 'Quality everyday essential.';

    const foot = document.createElement('div');
    foot.className = 'product-foot';

    const price = document.createElement('span');
    price.className = 'price';
    price.textContent = formatMoney(p.price_cents);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-primary';
    if (p.stock <= 0) {
      btn.textContent = 'Sold out';
      btn.disabled = true;
    } else {
      btn.textContent = 'Add to cart';
      btn.addEventListener('click', () => addToCart(p.id));
    }

    foot.append(price, btn);
    body.append(cat, title, desc, foot);
    card.append(media, body);
    grid.append(card);
  });
}

let searchTimer = null;
$('searchInput').addEventListener('input', (e) => {
  state.q = e.target.value.trim();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadProducts, 180);
});

$('sortSelect').addEventListener('change', (e) => {
  state.sort = e.target.value;
  loadProducts();
});

/* ---------- Cart ---------- */
function syncCartWithCatalog() {
  const byId = new Map(state.allProducts.map((p) => [p.id, p]));
  let changed = false;
  state.cart = state.cart
    .map((item) => {
      const p = byId.get(item.productId);
      if (!p || p.stock <= 0) {
        changed = true;
        return null;
      }
      if (item.quantity > p.stock) {
        changed = true;
        return { ...item, quantity: p.stock };
      }
      return item;
    })
    .filter(Boolean);
  if (changed) saveCart();
}

function addToCart(productId) {
  const product = state.allProducts.find((p) => p.id === productId);
  if (!product || product.stock <= 0) return;

  state.lastOrder = null;
  const existing = state.cart.find((i) => i.productId === productId);
  if (existing) {
    if (existing.quantity >= product.stock) {
      toast(`Max stock reached for ${product.name}`, true);
      return;
    }
    existing.quantity += 1;
  } else {
    state.cart.push({ productId, quantity: 1 });
  }
  saveCart();
  renderCart();
  toast(`Added ${product.name} to cart`);
}

function updateCartQty(productId, delta) {
  const product = state.allProducts.find((p) => p.id === productId);
  const item = state.cart.find((i) => i.productId === productId);
  if (!item) return;

  const next = item.quantity + delta;
  if (next <= 0) {
    state.cart = state.cart.filter((i) => i.productId !== productId);
  } else if (product && next > product.stock) {
    toast(`Only ${product.stock} in stock`, true);
    return;
  } else {
    item.quantity = next;
  }
  saveCart();
  renderCart();
}

function removeFromCart(productId) {
  state.cart = state.cart.filter((i) => i.productId !== productId);
  if (!state.cart.length) state.checkoutOpen = false;
  saveCart();
  renderCart();
}

function openCart() {
  $('cartBackdrop').classList.remove('hidden');
  $('cartDrawer').classList.remove('hidden');
  $('cartDrawer').setAttribute('aria-hidden', 'false');
  renderCart();
}

function closeCart() {
  $('cartBackdrop').classList.add('hidden');
  $('cartDrawer').classList.add('hidden');
  $('cartDrawer').setAttribute('aria-hidden', 'true');
}

$('openCartBtn').addEventListener('click', openCart);
$('closeCartBtn').addEventListener('click', closeCart);
$('cartBackdrop').addEventListener('click', closeCart);

$('startCheckoutBtn').addEventListener('click', () => {
  if (!state.cart.length) return;
  state.checkoutOpen = true;
  renderCart();
  $('custName').focus();
});

function renderCart() {
  const totalCount = state.cart.reduce((sum, i) => sum + i.quantity, 0);
  $('cartCount').textContent = String(totalCount);

  const itemsWrap = $('cartItems');
  const confirmWrap = $('orderConfirmation');
  const checkoutWrap = $('checkoutSection');
  const foot = $('cartFoot');

  itemsWrap.textContent = '';

  if (state.lastOrder && !state.cart.length) {
    confirmWrap.classList.remove('hidden');
    checkoutWrap.classList.add('hidden');
    foot.classList.add('hidden');
    confirmWrap.textContent = '';

    const h3 = document.createElement('h3');
    h3.textContent = `Order #${state.lastOrder.id} confirmed!`;
    const p1 = document.createElement('p');
    p1.textContent = `Thank you, ${state.lastOrder.customer_name}. Total charged: ${formatMoney(state.lastOrder.total_cents)}.`;
    const p2 = document.createElement('p');
    p2.textContent = `Shipping to: ${state.lastOrder.shipping_address}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-secondary';
    btn.textContent = 'View orders';
    btn.addEventListener('click', () => {
      closeCart();
      setView('orders');
    });
    confirmWrap.append(h3, p1, p2, btn);
    return;
  }

  confirmWrap.classList.add('hidden');
  foot.classList.remove('hidden');

  if (!state.cart.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Your cart is empty. Add products from the shop to test checkout.';
    itemsWrap.append(empty);
    checkoutWrap.classList.add('hidden');
    $('cartSubtotal').textContent = '$0.00';
    $('cartShipping').textContent = '$0.00';
    $('cartTotal').textContent = '$0.00';
    $('freeShipHint').textContent = `Free shipping on orders over ${formatMoney(state.shippingThresholdCents)}.`;
    $('startCheckoutBtn').disabled = true;
    return;
  }

  const byId = new Map(state.allProducts.map((p) => [p.id, p]));
  let subtotal = 0;

  state.cart.forEach((item) => {
    const p = byId.get(item.productId);
    if (!p) return;
    subtotal += p.price_cents * item.quantity;

    const row = document.createElement('div');
    row.className = 'cart-item';

    const img = document.createElement('img');
    img.src = p.image_url || '/images/box.svg';
    img.alt = p.name;

    const mid = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'cart-item-title';
    title.textContent = p.name;
    const price = document.createElement('div');
    price.className = 'cart-item-price mono';
    price.textContent = `${formatMoney(p.price_cents)} each`;

    const qtyRow = document.createElement('div');
    qtyRow.className = 'qty-row';
    const minus = document.createElement('button');
    minus.type = 'button';
    minus.className = 'qty-btn';
    minus.textContent = '−';
    minus.addEventListener('click', () => updateCartQty(p.id, -1));
    const qty = document.createElement('span');
    qty.className = 'mono';
    qty.textContent = String(item.quantity);
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'qty-btn';
    plus.textContent = '+';
    plus.addEventListener('click', () => updateCartQty(p.id, 1));
    const rem = document.createElement('button');
    rem.type = 'button';
    rem.className = 'remove-btn';
    rem.textContent = 'Remove';
    rem.addEventListener('click', () => removeFromCart(p.id));
    qtyRow.append(minus, qty, plus, rem);

    mid.append(title, price, qtyRow);

    const lineTotal = document.createElement('div');
    lineTotal.className = 'mono';
    lineTotal.style.fontWeight = '600';
    lineTotal.textContent = formatMoney(p.price_cents * item.quantity);

    row.append(img, mid, lineTotal);
    itemsWrap.append(row);
  });

  const shipping = subtotal >= state.shippingThresholdCents ? 0 : state.shippingFeeCents;
  $('cartSubtotal').textContent = formatMoney(subtotal);
  $('cartShipping').textContent = shipping === 0 ? 'Free' : formatMoney(shipping);
  $('cartTotal').textContent = formatMoney(subtotal + shipping);

  const remaining = state.shippingThresholdCents - subtotal;
  $('freeShipHint').textContent = remaining > 0
    ? `Add ${formatMoney(remaining)} more for free shipping.`
    : 'You unlocked free shipping!';

  $('startCheckoutBtn').disabled = false;
  $('startCheckoutBtn').classList.toggle('hidden', state.checkoutOpen);
  checkoutWrap.classList.toggle('hidden', !state.checkoutOpen);
}

$('checkoutForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!state.cart.length) return;
  const btn = $('placeOrderBtn');
  btn.disabled = true;
  btn.textContent = 'Placing order...';

  try {
    const order = await api('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: $('custName').value.trim(),
        customer_email: $('custEmail').value.trim(),
        shipping_address: $('custAddress').value.trim(),
        items: state.cart
      })
    });
    state.lastOrder = order;
    state.cart = [];
    state.checkoutOpen = false;
    saveCart();
    $('checkoutForm').reset();
    toast(`Order #${order.id} placed!`);
    await Promise.all([loadProducts(), loadOrders()]);
    renderCart();
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Place test order';
  }
});

/* ---------- Orders ---------- */
async function loadOrders() {
  try {
    const orders = await api('/api/orders');
    state.orders = orders;
    $('ordersCount').textContent = String(orders.length);
    renderOrders();
  } catch (e) {
    $('ordersList').textContent = 'Could not load orders: ' + e.message;
  }
}

$('refreshOrdersBtn').addEventListener('click', loadOrders);

function renderOrders() {
  const wrap = $('ordersList');
  wrap.textContent = '';

  if (!state.orders.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No orders yet. Add an item to your cart and place a test order.';
    wrap.append(empty);
    return;
  }

  state.orders.forEach((o) => {
    const card = document.createElement('article');
    card.className = 'order-card';

    const top = document.createElement('div');
    top.className = 'order-top';
    const left = document.createElement('div');
    const idEl = document.createElement('span');
    idEl.className = 'order-id mono';
    idEl.textContent = `Order #${o.id}`;
    const dateEl = document.createElement('span');
    dateEl.className = 'muted small';
    dateEl.textContent = ' · ' + new Date(o.created_at).toLocaleString();
    left.append(idEl, dateEl);

    const pill = document.createElement('span');
    pill.className = `status-pill status-${o.status}`;
    pill.textContent = o.status;
    top.append(left, pill);

    const meta = document.createElement('div');
    meta.className = 'order-meta';
    const cust = document.createElement('div');
    const cname = document.createElement('strong');
    cname.textContent = o.customer_name;
    const cemail = document.createElement('span');
    cemail.className = 'muted';
    cemail.textContent = ` (${o.customer_email})`;
    const br = document.createElement('br');
    const addr = document.createElement('span');
    addr.className = 'muted small';
    addr.textContent = o.shipping_address;
    cust.append(cname, cemail, br, addr);

    const total = document.createElement('div');
    total.className = 'mono';
    total.style.fontWeight = '700';
    total.textContent = `Total: ${formatMoney(o.total_cents)}`;
    meta.append(cust, total);

    const ul = document.createElement('ul');
    ul.className = 'order-items';
    (o.items || []).forEach((it) => {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = `${it.quantity}× ${it.product_name}`;
      const amt = document.createElement('span');
      amt.className = 'mono';
      amt.textContent = formatMoney(it.unit_price_cents * it.quantity);
      li.append(label, amt);
      ul.append(li);
    });

    const foot = document.createElement('div');
    foot.className = 'order-foot';
    const shipInfo = document.createElement('span');
    shipInfo.className = 'tiny muted';
    shipInfo.textContent = `Subtotal ${formatMoney(o.subtotal_cents)} · Shipping ${o.shipping_cents === 0 ? 'Free' : formatMoney(o.shipping_cents)}`;

    const sel = document.createElement('select');
    sel.setAttribute('aria-label', `Status for order ${o.id}`);
    ORDER_STATUSES.forEach((st) => {
      const opt = document.createElement('option');
      opt.value = st;
      opt.textContent = 'Status: ' + st;
      opt.selected = st === o.status;
      sel.append(opt);
    });
    sel.addEventListener('change', async () => {
      try {
        await api(`/api/orders/${o.id}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: sel.value })
        });
        toast(`Order #${o.id} updated to ${sel.value}`);
        loadOrders();
      } catch (e) {
        toast(e.message, true);
        loadOrders();
      }
    });

    foot.append(shipInfo, sel);
    card.append(top, meta, ul, foot);
    wrap.append(card);
  });
}

/* ---------- Admin Product CRUD ---------- */
function resetProductForm() {
  $('prodId').value = '';
  $('productForm').reset();
  $('prodImage').value = '/images/box.svg';
  $('productFormTitle').textContent = 'Add new product';
  $('saveProdBtn').textContent = 'Add product';
  $('cancelEditBtn').classList.add('hidden');
}

function startEditProduct(p) {
  $('prodId').value = String(p.id);
  $('prodName').value = p.name;
  $('prodCategory').value = p.category;
  $('prodPrice').value = (p.price_cents / 100).toFixed(2);
  $('prodStock').value = String(p.stock);
  $('prodImage').value = p.image_url || '/images/box.svg';
  $('prodDesc').value = p.description || '';
  $('productFormTitle').textContent = `Edit product #${p.id}`;
  $('saveProdBtn').textContent = 'Save changes';
  $('cancelEditBtn').classList.remove('hidden');
  $('prodName').focus();
}

$('cancelEditBtn').addEventListener('click', resetProductForm);

$('productForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const id = $('prodId').value;
  const payload = {
    name: $('prodName').value.trim(),
    category: $('prodCategory').value.trim(),
    price: Number($('prodPrice').value),
    stock: Number($('prodStock').value),
    image_url: $('prodImage').value,
    description: $('prodDesc').value.trim()
  };

  try {
    if (id) {
      await api(`/api/products/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      toast('Product updated');
    } else {
      await api('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      toast('Product added');
    }
    resetProductForm();
    loadProducts();
  } catch (e) {
    toast(e.message, true);
  }
});

function renderAdminProducts() {
  $('adminProdCount').textContent = String(state.allProducts.length);
  const tbody = $('adminProductsBody');
  tbody.textContent = '';

  state.allProducts.forEach((p) => {
    const tr = document.createElement('tr');

    const tdProd = document.createElement('td');
    const wrap = document.createElement('div');
    wrap.className = 'table-prod';
    const img = document.createElement('img');
    img.src = p.image_url || '/images/box.svg';
    img.alt = p.name;
    const name = document.createElement('strong');
    name.textContent = p.name;
    wrap.append(img, name);
    tdProd.append(wrap);

    const tdCat = document.createElement('td');
    tdCat.textContent = p.category;

    const tdPrice = document.createElement('td');
    tdPrice.className = 'mono';
    tdPrice.textContent = formatMoney(p.price_cents);

    const tdStock = document.createElement('td');
    tdStock.className = 'mono';
    tdStock.textContent = String(p.stock);

    const tdAct = document.createElement('td');
    tdAct.className = 'right';
    const acts = document.createElement('div');
    acts.className = 'table-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn-secondary';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => startEditProduct(p));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      if (!confirm(`Delete "${p.name}"?`)) return;
      try {
        await api(`/api/products/${p.id}`, { method: 'DELETE' });
        toast('Product deleted');
        loadProducts();
      } catch (e) {
        toast(e.message, true);
      }
    });

    acts.append(editBtn, delBtn);
    tdAct.append(acts);

    tr.append(tdProd, tdCat, tdPrice, tdStock, tdAct);
    tbody.append(tr);
  });
}

/* ---------- Init ---------- */
loadInfo();
loadProducts();
loadOrders();
