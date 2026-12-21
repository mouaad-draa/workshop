// NOVA Store - Simple full-stack e-commerce demo (Express)
// Works locally, on Vercel (serverless) and on Render (web service).
const express = require('express');
const path = require('path');
const { createStore, ALLOWED_STATUSES } = require('./store');

const app = express();
const PORT = process.env.PORT || 3000;
const startedAt = Date.now();
const store = createStore();

const VALID_IMAGE_URLS = new Set([
  '/images/headphones.svg',
  '/images/keyboard.svg',
  '/images/lamp.svg',
  '/images/mug.svg',
  '/images/backpack.svg',
  '/images/speaker.svg',
  '/images/hoodie.svg',
  '/images/stand.svg',
  '/images/box.svg'
]);

app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public')));

function detectPlatform() {
  if (process.env.VERCEL) return 'Vercel';
  if (process.env.RENDER) return 'Render';
  return 'Local machine (localhost)';
}

function parsePositiveInt(value) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function sanitizeImageUrl(raw) {
  const val = String(raw || '').trim();
  if (VALID_IMAGE_URLS.has(val)) return val;
  if (/^https:\/\//i.test(val) && val.length <= 200) return val;
  return '/images/box.svg';
}

function parsePriceCents(body) {
  if (body.price_cents !== undefined && body.price_cents !== '') {
    const n = Number(body.price_cents);
    return Number.isInteger(n) && n > 0 && n <= 10000000 ? n : null;
  }
  if (body.price !== undefined && body.price !== '') {
    const n = Number(body.price);
    if (!Number.isFinite(n) || n <= 0 || n > 100000) return null;
    return Math.round(n * 100);
  }
  return undefined;
}

/* ---------- Platform & Health Endpoints ---------- */
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

app.get('/api/info', (req, res) => {
  res.json({
    platform: detectPlatform(),
    node: process.version,
    environment: process.env.NODE_ENV || 'development',
    storage: store.storageLabel(),
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    host: req.headers.host,
    shippingThresholdCents: store.FREE_SHIPPING_THRESHOLD_CENTS,
    shippingFeeCents: store.STANDARD_SHIPPING_CENTS
  });
});

/* ---------- Products API ---------- */
app.get('/api/products', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 80);
    const category = String(req.query.category || '').trim().slice(0, 40);
    const sort = String(req.query.sort || '').trim();
    const [products, categories] = await Promise.all([
      store.listProducts({ q, category, sort }),
      store.listCategories()
    ]);
    res.json({ products, categories });
  } catch (e) {
    next(e);
  }
});

app.get('/api/products/:id', async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid product id' });
    const product = await store.getProduct(id);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.json(product);
  } catch (e) {
    next(e);
  }
});

app.post('/api/products', async (req, res, next) => {
  try {
    const body = req.body || {};
    const name = String(body.name || '').trim().slice(0, 80);
    const category = String(body.category || '').trim().slice(0, 40);
    const description = String(body.description || '').trim().slice(0, 300);
    const priceCents = parsePriceCents(body);
    const stock = Number(body.stock);
    const imageUrl = sanitizeImageUrl(body.image_url);

    if (!name) return res.status(400).json({ error: 'Product name is required' });
    if (!category) return res.status(400).json({ error: 'Category is required' });
    if (!priceCents) return res.status(400).json({ error: 'Price must be a positive number' });
    if (!Number.isInteger(stock) || stock < 0 || stock > 100000) {
      return res.status(400).json({ error: 'Stock must be a whole number (0 or more)' });
    }

    const created = await store.createProduct({
      name,
      category,
      description,
      price_cents: priceCents,
      stock,
      image_url: imageUrl
    });
    res.status(201).json(created);
  } catch (e) {
    next(e);
  }
});

app.put('/api/products/:id', async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid product id' });

    const body = req.body || {};
    const patch = {};

    if (body.name !== undefined) {
      const name = String(body.name).trim().slice(0, 80);
      if (!name) return res.status(400).json({ error: 'Product name cannot be empty' });
      patch.name = name;
    }
    if (body.category !== undefined) {
      const category = String(body.category).trim().slice(0, 40);
      if (!category) return res.status(400).json({ error: 'Category cannot be empty' });
      patch.category = category;
    }
    if (body.description !== undefined) {
      patch.description = String(body.description).trim().slice(0, 300);
    }
    if (body.price !== undefined || body.price_cents !== undefined) {
      const priceCents = parsePriceCents(body);
      if (!priceCents) return res.status(400).json({ error: 'Price must be a positive number' });
      patch.price_cents = priceCents;
    }
    if (body.stock !== undefined) {
      const stock = Number(body.stock);
      if (!Number.isInteger(stock) || stock < 0 || stock > 100000) {
        return res.status(400).json({ error: 'Stock must be a whole number (0 or more)' });
      }
      patch.stock = stock;
    }
    if (body.image_url !== undefined) {
      patch.image_url = sanitizeImageUrl(body.image_url);
    }

    const updated = await store.updateProduct(id, patch);
    if (!updated) return res.status(404).json({ error: 'Product not found' });
    res.json(updated);
  } catch (e) {
    next(e);
  }
});

app.delete('/api/products/:id', async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid product id' });
    const removed = await store.deleteProduct(id);
    if (!removed) return res.status(404).json({ error: 'Product not found' });
    res.json({ deleted: id });
  } catch (e) {
    next(e);
  }
});

/* ---------- Orders API ---------- */
app.get('/api/orders', async (req, res, next) => {
  try {
    res.json(await store.listOrders());
  } catch (e) {
    next(e);
  }
});

app.get('/api/orders/:id', async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid order id' });
    const order = await store.getOrder(id);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (e) {
    next(e);
  }
});

app.post('/api/orders', async (req, res, next) => {
  try {
    const body = req.body || {};
    const customer_name = String(body.customer_name || '').trim().slice(0, 80);
    const customer_email = String(body.customer_email || '').trim().slice(0, 120);
    const shipping_address = String(body.shipping_address || '').trim().slice(0, 300);
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (!customer_name) return res.status(400).json({ error: 'Customer name is required' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer_email)) {
      return res.status(400).json({ error: 'A valid email address is required' });
    }
    if (!shipping_address) return res.status(400).json({ error: 'Shipping address is required' });
    if (!rawItems.length || rawItems.length > 50) {
      return res.status(400).json({ error: 'Cart must contain between 1 and 50 items' });
    }

    const items = [];
    for (const raw of rawItems) {
      const productId = parsePositiveInt(raw && raw.productId);
      const quantity = parsePositiveInt(raw && raw.quantity);
      if (!productId || !quantity || quantity > 99) {
        return res.status(400).json({ error: 'Each cart item must have a valid productId and quantity (1-99)' });
      }
      items.push({ productId, quantity });
    }

    const order = await store.createOrder({
      customer_name,
      customer_email,
      shipping_address,
      items
    });
    res.status(201).json(order);
  } catch (e) {
    next(e);
  }
});

app.patch('/api/orders/:id/status', async (req, res, next) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid order id' });
    const status = String((req.body && req.body.status) || '').trim().toLowerCase();
    if (!ALLOWED_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Status must be one of: ${ALLOWED_STATUSES.join(', ')}` });
    }
    const updated = await store.updateOrderStatus(id, status);
    if (!updated) return res.status(404).json({ error: 'Order not found' });
    res.json(updated);
  } catch (e) {
    next(e);
  }
});

// Deliberate error: use it to practise reading logs
app.get('/api/debug-error', () => {
  throw new Error('Intentional demo error: check the platform logs!');
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Central error handler: pass through safe client errors, hide internal details
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err.status && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error('[error]', err.message);
  res.status(500).json({ error: 'Something went wrong on the server' });
});

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NOVA Store running on http://localhost:${PORT} (${store.storageLabel()})`);
  });
}

module.exports = app;
