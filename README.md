# SoraShilp — Handicrafts & Local Goods E-Commerce Platform

A responsive, animated, **Render-deployable** full-stack e-commerce web application built with **HTML, Tailwind CSS, Vanilla JS, Node.js, Express, and SQLite (`sql.js`)**.

---

## ✨ Features

### Customer Storefront & Portal
- **Light Theme Default** with smooth **Light / Dark Toggle** (persisted in `localStorage`).
- **Curated Handicrafts Catalog** — Search, category filter pills, sort by price/rating/newest, stock badges, and custom editorial photography.
- **Shopping Cart Management** — Slide-over animated bag drawer + full checkout page, synced with SQLite for logged-in users and `localStorage` for guests.
- **Custom Gift & Personalization Notes** — Optional handmade gift wrap (+₹99/item), gift card message, and personalization request per item plus order-level note.
- **Wishlist / Saved Crafts** — Heart toggle on every card & product detail page, dedicated Wishlist tab in Account portal.
- **Multi-Address Delivery Book** — Add, delete, switch default shipping address, and choose any address during checkout.
- **Order History & Self-Service Cancellation** — View full order breakdowns and cancel eligible orders (`Pending` / `Confirmed` / `Packed`) with automatic stock restoration.
- **Coupon Discounts** — Live codes seeded: `CRAFT15` (15% off), `WELCOME200` (₹200 flat off), `FESTIVE25` (25% off).
- **10-Digit Contact Validation** — Enforced on both client inputs and backend API.
- **Password Hashing** — User and admin passwords are stored using **SHA-1** (`crypto.createHash('sha1')`) per project specification. *(Security note: for real-world commercial production, upgrade to salted `bcrypt` or `Argon2id`.)*

### Admin Console (2-Step OTP Verified)
- Default Admin: `sonurana1233.2006@gmail.com` / `Rana@2006`
- **OTP Verification**: Step 1 checks credentials and issues a cryptographic 6-digit OTP (5-min expiry, max 5 attempts, single-use).
  - If `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASS` are configured, OTP is emailed via **Nodemailer**.
  - Otherwise, **Demo OTP Mode** prints the OTP to the server console and shows it in the login UI banner for instant testing.
- **Admin Responsibilities**:
  - Add & delete **Categories**
  - Add, edit & delete **Items, Prices, Stock, Origin & Featured Flags**
  - Create, pause & delete **Discounts / Coupon Codes**
  - **View Orders & Update Fulfillment Status** (auto-restores stock if cancelled)
  - **Place Assisted / Walk-in Orders** directly for customers

### SEO & Technical Blogs
- Unique **Meta Title, Meta Description, Meta Keywords**, Canonical URL, Open Graph, and Twitter Card tags.
- **JSON-LD Structured Data** (`Store`, `Product`, `Blog`, `BlogPosting`) for rich Google & Bing search results.
- **Dynamic `/sitemap.xml`** and **`/robots.txt`** served automatically from Node.js.
- **3 In-Depth Technical Blogs with custom illustrations** at `/blogs.html`:
  1. *Building a Fast E-Commerce Backend with Node.js, Express, and SQLite*
  2. *Technical SEO & Core Web Vitals: How E-Commerce Sites Rank on Google and Bing*
  3. *Securing Admin Consoles with OTP Verification, RBAC, and Signed Sessions*

---

## 🚀 Local Setup

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`.

### Demo Accounts
- **Admin (OTP)**: `sonurana1233.2006@gmail.com` / `Rana@2006` at `/admin.html`
- **Sample Customer**: `aarav.mehta@example.com` / `Demo@1234` at `/account.html`

---

## ☁️ Deploy on Render

This repo includes a ready-to-use [`render.yaml`](render.yaml) Blueprint:

1. Push this project to a GitHub/GitLab repository.
2. Go to [Render Dashboard](https://dashboard.render.com) → **New** → **Blueprint** (or **Web Service**).
3. Settings (auto-detected from `render.yaml`):
   - **Runtime**: Node
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/api/health`
4. Optional environment variables:
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` — to deliver real admin OTP emails. Set `DEMO_OTP=false` once SMTP is verified.
   - `PUBLIC_URL` — your live `https://...` URL so `/sitemap.xml` emits canonical HTTPS URLs.
   - **Persistent Disk** (recommended on paid plans): mount a Render Disk at `/var/data` and set `DATA_DIR=/var/data` so your SQLite database persists across redeploys.

---

## 🔍 Google & Bing Indexing Checklist

No website can guarantee a #1 ranking within a fixed timeframe, but these steps give SoraShilp the fastest possible path to organic indexing:

1. After deploying, verify your domain in **Google Search Console** and **Bing Webmaster Tools**.
2. Submit your live sitemap URL: `https://your-domain/sitemap.xml`.
3. Use **URL Inspection → Request Indexing** for `/`, `/blogs.html`, and all 3 technical articles.
4. Keep publishing fresh craft guides & technical articles regularly to build organic search authority.
