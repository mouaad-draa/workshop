# NOVA Store — Simple E-Commerce Test Platform

A lightweight full-stack e-commerce app (**Node.js + Express + optional PostgreSQL**) built for testing local development and cloud deployment on **Vercel** or **Render**.

It works out of the box with zero external dependencies (seeded in-memory catalog) and automatically switches to **PostgreSQL** with auto-created tables and seeded products when `DATABASE_URL` is configured.

```
nova-deploy-demo/
├── api/index.js        # Vercel serverless entry point
├── public/
│   ├── index.html      # Storefront, Orders, Admin & Cart drawer UI
│   ├── style.css       # Clean light responsive styling
│   ├── app.js          # Client logic (search, cart, checkout, admin CRUD)
│   └── images/         # Local SVG product illustrations
├── server.js           # Express app & REST API routes
├── store.js            # Data layer (PostgreSQL or in-memory fallback)
├── vercel.json         # Routes /api/* to the serverless function
├── render.yaml         # Optional Render blueprint
├── .env.example        # Example environment variables
└── package.json
```

## Features

- **Storefront**: Product catalog with search, category filter chips, sorting, stock badges, and crisp offline SVG product images.
- **Shopping Cart**: Slide-over drawer persisted in `localStorage`, live quantity controls capped by stock, automatic free shipping over `$100` (otherwise `$8`).
- **Checkout & Orders**: Server-side price calculation and stock deduction (transactional `FOR UPDATE` on PostgreSQL), order confirmation receipt, Orders tab with status updates (`confirmed`, `shipped`, `delivered`, `cancelled`).
- **Admin & Diagnostics**: Add, edit, and delete products; view platform/storage info, run `/api/health`, and trigger `/api/debug-error` for log testing. *(No authentication — intended for testing/demo only.)*

## API Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health check (`{ status: "ok", time }`) |
| `GET` | `/api/info` | Platform, Node version, environment, storage mode, uptime |
| `GET` | `/api/products` | List products (`?q=`, `?category=`, `?sort=`) and categories |
| `GET` | `/api/products/:id` | Get a single product |
| `POST` | `/api/products` | Create a product |
| `PUT` | `/api/products/:id` | Update a product |
| `DELETE` | `/api/products/:id` | Delete a product |
| `GET` | `/api/orders` | List orders with line items |
| `GET` | `/api/orders/:id` | Get a single order |
| `POST` | `/api/orders` | Place an order (recomputes totals & deducts stock server-side) |
| `PATCH` | `/api/orders/:id/status` | Update order status |
| `GET` | `/api/debug-error` | Intentional 500 error for practising log inspection |

## Run Locally

Requirements: [Node.js 18+](https://nodejs.org)

```powershell
npm install
npm start
```

Open <http://localhost:3000>. For auto-reload during edits, run `npm run dev`.

Without `DATABASE_URL`, products and orders are stored in memory (reset on restart).

### Optional: Connect PostgreSQL

1. Copy `.env.example` to `.env` and set `DATABASE_URL` (e.g. a local Postgres instance or a free [Neon](https://neon.com) / [Supabase](https://supabase.com) database).
2. Run:
   ```powershell
   node --env-file=.env server.js
   ```
   Tables (`products`, `orders`, `order_items`) are created and seeded automatically on first request.

## Deploy on Vercel or Render

- **Vercel**: Import the repo with Framework Preset **Other** and optionally set `DATABASE_URL`. `vercel.json` routes `/api/*` to `api/index.js`.
- **Render**: Use `render.yaml` (`New + > Blueprint`) or create a Node web service (`npm install` / `npm start`, health check `/api/health`) and optionally set `DATABASE_URL`.

## Security Notes

- All SQL queries are parameterized (`$1`, `$2`, ...) to prevent SQL injection.
- Order prices, shipping, and totals are always computed on the server.
- Dynamic UI text is rendered via `textContent` (never `innerHTML`).
- Admin routes are unauthenticated on purpose for quick testing — add auth before using in production.

## License

MIT
