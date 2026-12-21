// Data layer for NOVA Store.
// Uses PostgreSQL when DATABASE_URL is set, otherwise falls back to in-memory storage.

const FREE_SHIPPING_THRESHOLD_CENTS = 10000; // $100.00
const STANDARD_SHIPPING_CENTS = 800;         // $8.00

const SEED_PRODUCTS = [
  {
    name: 'Studio Wireless Headphones',
    category: 'Audio',
    description: 'Over-ear ANC headphones with 38-hour battery life and warm, balanced sound.',
    price_cents: 12900,
    stock: 14,
    image_url: '/images/headphones.svg'
  },
  {
    name: 'Compact Mechanical Keyboard',
    category: 'Desk',
    description: '75% layout with tactile switches, aluminum frame, and USB-C detachable cable.',
    price_cents: 9400,
    stock: 9,
    image_url: '/images/keyboard.svg'
  },
  {
    name: 'Minimal Desk Lamp',
    category: 'Desk',
    description: 'Dimmable warm-to-cool LED bar with weighted matte base and touch controls.',
    price_cents: 5600,
    stock: 18,
    image_url: '/images/lamp.svg'
  },
  {
    name: 'Insulated Travel Mug',
    category: 'Accessories',
    description: 'Double-wall stainless steel tumbler (350 ml) that keeps drinks hot for 6 hours.',
    price_cents: 2800,
    stock: 30,
    image_url: '/images/mug.svg'
  },
  {
    name: 'Canvas Commuter Backpack',
    category: 'Accessories',
    description: 'Water-resistant 18L daypack with padded 16-inch laptop sleeve and quick pocket.',
    price_cents: 7900,
    stock: 6,
    image_url: '/images/backpack.svg'
  },
  {
    name: 'Bluetooth Mini Speaker',
    category: 'Audio',
    description: 'Pocket-sized speaker with crisp vocals, passive bass radiator, and IPX5 rating.',
    price_cents: 4500,
    stock: 22,
    image_url: '/images/speaker.svg'
  },
  {
    name: 'Heavyweight Cotton Hoodie',
    category: 'Apparel',
    description: 'Relaxed fit 400 gsm brushed cotton pullover with double-lined hood.',
    price_cents: 6400,
    stock: 11,
    image_url: '/images/hoodie.svg'
  },
  {
    name: 'Aluminum Laptop Stand',
    category: 'Desk',
    description: 'Ergonomic anodized riser that lifts screens to eye level with open airflow.',
    price_cents: 3900,
    stock: 0,
    image_url: '/images/stand.svg'
  }
];

const ALLOWED_STATUSES = ['confirmed', 'shipped', 'delivered', 'cancelled'];

function computeShipping(subtotalCents) {
  return subtotalCents >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : STANDARD_SHIPPING_CENTS;
}

function createStore() {
  let pool = null;
  let schemaReady = null;

  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    const url = process.env.DATABASE_URL;
    const isLocal = /localhost|127\.0\.0\.1/.test(url);
    pool = new Pool({
      connectionString: url,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 5
    });
  }

  // In-memory state (used when DATABASE_URL is not configured)
  const memProducts = [];
  const memOrders = [];
  let nextProductId = 1;
  let nextOrderId = 1;
  let nextOrderItemId = 1;

  SEED_PRODUCTS.forEach((p) => {
    memProducts.push({
      id: nextProductId++,
      ...p,
      created_at: new Date().toISOString()
    });
  });

  function isPostgres() {
    return Boolean(pool);
  }

  function storageLabel() {
    return pool ? 'PostgreSQL (persistent)' : 'In-memory (resets on restart)';
  }

  function ensureSchema() {
    if (!pool) return Promise.resolve();
    if (!schemaReady) {
      schemaReady = (async () => {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS products (
            id SERIAL PRIMARY KEY,
            name VARCHAR(80) NOT NULL,
            category VARCHAR(40) NOT NULL,
            description VARCHAR(300) NOT NULL DEFAULT '',
            price_cents INTEGER NOT NULL CHECK (price_cents > 0),
            stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
            image_url VARCHAR(200) NOT NULL DEFAULT '/images/box.svg',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
        await pool.query(`
          CREATE TABLE IF NOT EXISTS orders (
            id SERIAL PRIMARY KEY,
            customer_name VARCHAR(80) NOT NULL,
            customer_email VARCHAR(120) NOT NULL,
            shipping_address VARCHAR(300) NOT NULL,
            subtotal_cents INTEGER NOT NULL,
            shipping_cents INTEGER NOT NULL,
            total_cents INTEGER NOT NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'confirmed',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
        await pool.query(`
          CREATE TABLE IF NOT EXISTS order_items (
            id SERIAL PRIMARY KEY,
            order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
            product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
            product_name VARCHAR(80) NOT NULL,
            unit_price_cents INTEGER NOT NULL,
            quantity INTEGER NOT NULL CHECK (quantity > 0)
          )
        `);

        const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM products');
        if (rows[0].count === 0) {
          for (const p of SEED_PRODUCTS) {
            await pool.query(
              `INSERT INTO products (name, category, description, price_cents, stock, image_url)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [p.name, p.category, p.description, p.price_cents, p.stock, p.image_url]
            );
          }
        }
      })().catch((err) => {
        schemaReady = null;
        throw err;
      });
    }
    return schemaReady;
  }

  function applyFilters(list, { q, category, sort } = {}) {
    let out = list.slice();
    if (category && category !== 'All') {
      const target = category.toLowerCase();
      out = out.filter((p) => p.category.toLowerCase() === target);
    }
    if (q) {
      const term = q.toLowerCase();
      out = out.filter(
        (p) =>
          p.name.toLowerCase().includes(term) ||
          p.description.toLowerCase().includes(term) ||
          p.category.toLowerCase().includes(term)
      );
    }
    if (sort === 'price_asc') {
      out.sort((a, b) => a.price_cents - b.price_cents || a.id - b.id);
    } else if (sort === 'price_desc') {
      out.sort((a, b) => b.price_cents - a.price_cents || a.id - b.id);
    } else if (sort === 'name') {
      out.sort((a, b) => a.name.localeCompare(b.name));
    } else {
      out.sort((a, b) => a.id - b.id);
    }
    return out;
  }

  async function listProducts(filters = {}) {
    if (!pool) {
      return applyFilters(memProducts, filters);
    }
    await ensureSchema();
    const conditions = [];
    const params = [];

    if (filters.category && filters.category !== 'All') {
      params.push(filters.category);
      conditions.push(`LOWER(category) = LOWER($${params.length})`);
    }
    if (filters.q) {
      params.push(`%${filters.q}%`);
      const idx = params.length;
      conditions.push(`(name ILIKE $${idx} OR description ILIKE $${idx} OR category ILIKE $${idx})`);
    }

    let orderBy = 'id ASC';
    if (filters.sort === 'price_asc') orderBy = 'price_cents ASC, id ASC';
    else if (filters.sort === 'price_desc') orderBy = 'price_cents DESC, id ASC';
    else if (filters.sort === 'name') orderBy = 'name ASC';

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const r = await pool.query(
      `SELECT id, name, category, description, price_cents, stock, image_url, created_at
       FROM products ${where} ORDER BY ${orderBy}`,
      params
    );
    return r.rows;
  }

  async function listCategories() {
    if (!pool) {
      return [...new Set(memProducts.map((p) => p.category))].sort();
    }
    await ensureSchema();
    const r = await pool.query('SELECT DISTINCT category FROM products ORDER BY category ASC');
    return r.rows.map((row) => row.category);
  }

  async function getProduct(id) {
    if (!pool) {
      return memProducts.find((p) => p.id === id) || null;
    }
    await ensureSchema();
    const r = await pool.query(
      `SELECT id, name, category, description, price_cents, stock, image_url, created_at
       FROM products WHERE id = $1`,
      [id]
    );
    return r.rows[0] || null;
  }

  async function createProduct(data) {
    if (!pool) {
      const product = {
        id: nextProductId++,
        name: data.name,
        category: data.category,
        description: data.description,
        price_cents: data.price_cents,
        stock: data.stock,
        image_url: data.image_url,
        created_at: new Date().toISOString()
      };
      memProducts.push(product);
      return product;
    }
    await ensureSchema();
    const r = await pool.query(
      `INSERT INTO products (name, category, description, price_cents, stock, image_url)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, name, category, description, price_cents, stock, image_url, created_at`,
      [data.name, data.category, data.description, data.price_cents, data.stock, data.image_url]
    );
    return r.rows[0];
  }

  async function updateProduct(id, data) {
    if (!pool) {
      const p = memProducts.find((item) => item.id === id);
      if (!p) return null;
      if (data.name !== undefined) p.name = data.name;
      if (data.category !== undefined) p.category = data.category;
      if (data.description !== undefined) p.description = data.description;
      if (data.price_cents !== undefined) p.price_cents = data.price_cents;
      if (data.stock !== undefined) p.stock = data.stock;
      if (data.image_url !== undefined) p.image_url = data.image_url;
      return { ...p };
    }
    await ensureSchema();
    const sets = [];
    const params = [];
    for (const key of ['name', 'category', 'description', 'price_cents', 'stock', 'image_url']) {
      if (data[key] !== undefined) {
        params.push(data[key]);
        sets.push(`${key} = $${params.length}`);
      }
    }
    if (!sets.length) return getProduct(id);
    params.push(id);
    const r = await pool.query(
      `UPDATE products SET ${sets.join(', ')} WHERE id = $${params.length}
       RETURNING id, name, category, description, price_cents, stock, image_url, created_at`,
      params
    );
    return r.rows[0] || null;
  }

  async function deleteProduct(id) {
    if (!pool) {
      const idx = memProducts.findIndex((p) => p.id === id);
      if (idx === -1) return false;
      memProducts.splice(idx, 1);
      return true;
    }
    await ensureSchema();
    const r = await pool.query('DELETE FROM products WHERE id = $1 RETURNING id', [id]);
    return r.rowCount > 0;
  }

  function makeClientError(status, message) {
    const err = new Error(message);
    err.status = status;
    return err;
  }

  async function createOrder({ customer_name, customer_email, shipping_address, items }) {
    if (!pool) {
      // Consolidate duplicate productIds
      const qtyById = new Map();
      for (const item of items) {
        qtyById.set(item.productId, (qtyById.get(item.productId) || 0) + item.quantity);
      }

      const resolved = [];
      let subtotalCents = 0;
      for (const [productId, quantity] of qtyById.entries()) {
        const product = memProducts.find((p) => p.id === productId);
        if (!product) {
          throw makeClientError(400, `Product #${productId} was not found.`);
        }
        if (product.stock < quantity) {
          throw makeClientError(
            409,
            `Not enough stock for "${product.name}" (available: ${product.stock}).`
          );
        }
        resolved.push({ product, quantity });
        subtotalCents += product.price_cents * quantity;
      }

      const shippingCents = computeShipping(subtotalCents);
      const totalCents = subtotalCents + shippingCents;
      const orderId = nextOrderId++;

      const orderItems = resolved.map(({ product, quantity }) => {
        product.stock -= quantity;
        return {
          id: nextOrderItemId++,
          order_id: orderId,
          product_id: product.id,
          product_name: product.name,
          unit_price_cents: product.price_cents,
          quantity
        };
      });

      const order = {
        id: orderId,
        customer_name,
        customer_email,
        shipping_address,
        subtotal_cents: subtotalCents,
        shipping_cents: shippingCents,
        total_cents: totalCents,
        status: 'confirmed',
        created_at: new Date().toISOString(),
        items: orderItems
      };
      memOrders.unshift(order);
      if (memOrders.length > 100) memOrders.pop();
      return order;
    }

    await ensureSchema();
    const qtyById = new Map();
    for (const item of items) {
      qtyById.set(item.productId, (qtyById.get(item.productId) || 0) + item.quantity);
    }
    const sortedIds = [...qtyById.keys()].sort((a, b) => a - b);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const resolved = [];
      let subtotalCents = 0;

      for (const productId of sortedIds) {
        const quantity = qtyById.get(productId);
        const r = await client.query(
          'SELECT id, name, price_cents, stock FROM products WHERE id = $1 FOR UPDATE',
          [productId]
        );
        const product = r.rows[0];
        if (!product) {
          throw makeClientError(400, `Product #${productId} was not found.`);
        }
        if (product.stock < quantity) {
          throw makeClientError(
            409,
            `Not enough stock for "${product.name}" (available: ${product.stock}).`
          );
        }
        resolved.push({ product, quantity });
        subtotalCents += product.price_cents * quantity;
      }

      const shippingCents = computeShipping(subtotalCents);
      const totalCents = subtotalCents + shippingCents;

      const orderRes = await client.query(
        `INSERT INTO orders (customer_name, customer_email, shipping_address, subtotal_cents, shipping_cents, total_cents, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'confirmed')
         RETURNING id, customer_name, customer_email, shipping_address, subtotal_cents, shipping_cents, total_cents, status, created_at`,
        [customer_name, customer_email, shipping_address, subtotalCents, shippingCents, totalCents]
      );
      const order = orderRes.rows[0];
      order.items = [];

      for (const { product, quantity } of resolved) {
        await client.query(
          'UPDATE products SET stock = stock - $1 WHERE id = $2',
          [quantity, product.id]
        );
        const itemRes = await client.query(
          `INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, quantity)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, order_id, product_id, product_name, unit_price_cents, quantity`,
          [order.id, product.id, product.name, product.price_cents, quantity]
        );
        order.items.push(itemRes.rows[0]);
      }

      await client.query('COMMIT');
      return order;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async function listOrders() {
    if (!pool) {
      return memOrders.map((o) => ({ ...o, items: o.items.slice() }));
    }
    await ensureSchema();
    const ordersRes = await pool.query(
      `SELECT id, customer_name, customer_email, shipping_address, subtotal_cents, shipping_cents, total_cents, status, created_at
       FROM orders ORDER BY id DESC LIMIT 50`
    );
    const orders = ordersRes.rows;
    if (!orders.length) return [];

    const ids = orders.map((o) => o.id);
    const itemsRes = await pool.query(
      `SELECT id, order_id, product_id, product_name, unit_price_cents, quantity
       FROM order_items WHERE order_id = ANY($1::int[]) ORDER BY id ASC`,
      [ids]
    );
    const byOrder = new Map();
    for (const item of itemsRes.rows) {
      if (!byOrder.has(item.order_id)) byOrder.set(item.order_id, []);
      byOrder.get(item.order_id).push(item);
    }
    return orders.map((o) => ({ ...o, items: byOrder.get(o.id) || [] }));
  }

  async function getOrder(id) {
    if (!pool) {
      const o = memOrders.find((item) => item.id === id);
      return o ? { ...o, items: o.items.slice() } : null;
    }
    await ensureSchema();
    const r = await pool.query(
      `SELECT id, customer_name, customer_email, shipping_address, subtotal_cents, shipping_cents, total_cents, status, created_at
       FROM orders WHERE id = $1`,
      [id]
    );
    const order = r.rows[0];
    if (!order) return null;
    const itemsRes = await pool.query(
      `SELECT id, order_id, product_id, product_name, unit_price_cents, quantity
       FROM order_items WHERE order_id = $1 ORDER BY id ASC`,
      [id]
    );
    order.items = itemsRes.rows;
    return order;
  }

  async function updateOrderStatus(id, status) {
    if (!pool) {
      const o = memOrders.find((item) => item.id === id);
      if (!o) return null;
      o.status = status;
      return { ...o, items: o.items.slice() };
    }
    await ensureSchema();
    const r = await pool.query(
      `UPDATE orders SET status = $1 WHERE id = $2
       RETURNING id, customer_name, customer_email, shipping_address, subtotal_cents, shipping_cents, total_cents, status, created_at`,
      [status, id]
    );
    if (!r.rows[0]) return null;
    const itemsRes = await pool.query(
      `SELECT id, order_id, product_id, product_name, unit_price_cents, quantity
       FROM order_items WHERE order_id = $1 ORDER BY id ASC`,
      [id]
    );
    return { ...r.rows[0], items: itemsRes.rows };
  }

  return {
    isPostgres,
    storageLabel,
    listProducts,
    listCategories,
    getProduct,
    createProduct,
    updateProduct,
    deleteProduct,
    createOrder,
    listOrders,
    getOrder,
    updateOrderStatus,
    ALLOWED_STATUSES,
    FREE_SHIPPING_THRESHOLD_CENTS,
    STANDARD_SHIPPING_CENTS
  };
}

module.exports = { createStore, ALLOWED_STATUSES };
