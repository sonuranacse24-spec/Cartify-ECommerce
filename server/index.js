const path = require('path');
const express = require('express');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');

const db = require('./db');
const {
  hashPasswordSha1,
  verifyPasswordSha1,
  signToken,
  verifyToken,
  extractToken,
  setSessionCookie,
  clearSessionCookie,
  generateOtp,
  isValidEmail,
  normalizeContactNo,
  isValidContactNo,
  slugify,
  generateOrderNumber,
} = require('./auth');
const { sendAdminOtpEmail } = require('./mailer');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const GIFT_WRAP_FEE = 99;
const FREE_SHIPPING_THRESHOLD = 1499;
const FLAT_SHIPPING_FEE = 79;
const CANCELLABLE_STATUSES = new Set(['Pending', 'Confirmed', 'Packed']);
const ALL_ORDER_STATUSES = ['Pending', 'Confirmed', 'Packed', 'Shipped', 'Delivered', 'Cancelled'];

app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'https:', 'blob:'],
        connectSrc: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);
app.use(compression());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// ---------------------------------------------------------------------------
// Helpers & Middleware
// ---------------------------------------------------------------------------
function safeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    contact_no: row.contact_no,
    address: row.address || '',
    role: row.role,
    created_at: row.created_at,
  };
}

function attachUser(req, _res, next) {
  const token = extractToken(req);
  if (token) {
    const payload = verifyToken(token);
    if (payload && payload.sub) {
      const user = db.get('SELECT * FROM users WHERE id = ?', [payload.sub]);
      if (user) {
        req.user = user;
      }
    }
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Please sign in to continue.' });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator access required.' });
  }
  next();
}

app.use(attachUser);

function parseOrderRow(order) {
  if (!order) return null;
  let shippingAddress = {};
  try {
    shippingAddress = JSON.parse(order.shipping_address_json || '{}');
  } catch {
    shippingAddress = {};
  }
  const items = db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC', [order.id]);
  return {
    ...order,
    shipping_address: shippingAddress,
    items,
  };
}

function computeDiscount(code, subtotal) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  if (!normalizedCode) return { discount: null, amount: 0, error: null };

  const discount = db.get('SELECT * FROM discounts WHERE UPPER(code) = ? AND is_active = 1', [normalizedCode]);
  if (!discount) {
    return { discount: null, amount: 0, error: 'Invalid or inactive discount code.' };
  }

  const today = new Date().toISOString().slice(0, 10);
  if (discount.valid_from && today < discount.valid_from) {
    return { discount: null, amount: 0, error: `Code ${normalizedCode} is not active yet.` };
  }
  if (discount.valid_until && today > discount.valid_until) {
    return { discount: null, amount: 0, error: `Code ${normalizedCode} has expired.` };
  }
  if (discount.usage_limit && discount.used_count >= discount.usage_limit) {
    return { discount: null, amount: 0, error: `Code ${normalizedCode} usage limit has been reached.` };
  }
  if (subtotal < Number(discount.min_order_amount || 0)) {
    return {
      discount: null,
      amount: 0,
      error: `Minimum order of ₹${Number(discount.min_order_amount).toLocaleString('en-IN')} required for ${normalizedCode}.`,
    };
  }

  let amount = 0;
  if (discount.type === 'percent') {
    amount = (subtotal * Number(discount.value)) / 100;
    if (discount.max_discount && amount > Number(discount.max_discount)) {
      amount = Number(discount.max_discount);
    }
  } else {
    amount = Number(discount.value);
  }
  amount = Math.min(Math.round(amount * 100) / 100, subtotal);

  return { discount, amount, error: null };
}

function getBaseUrl(req) {
  const envUrl = process.env.PUBLIC_URL;
  if (envUrl) return envUrl.replace(/\/$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

function restoreOrderStock(orderId) {
  const items = db.all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', [orderId]);
  for (const item of items) {
    if (item.product_id) {
      db.run('UPDATE products SET stock = stock + ? WHERE id = ?', [item.quantity, item.product_id], false);
    }
  }
}

// ---------------------------------------------------------------------------
// Health Check (Render)
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'sorashilp', timestamp: new Date().toISOString() });
});

// ---------------------------------------------------------------------------
// Dynamic SEO Endpoints (robots.txt & sitemap.xml)
// ---------------------------------------------------------------------------
app.get('/robots.txt', (req, res) => {
  const baseUrl = getBaseUrl(req);
  res.type('text/plain').send(
`User-agent: *
Allow: /
Disallow: /admin.html
Disallow: /api/
Disallow: /checkout.html
Disallow: /account.html

Sitemap: ${baseUrl}/sitemap.xml
`
  );
});

app.get('/sitemap.xml', (req, res) => {
  const baseUrl = getBaseUrl(req);
  const today = new Date().toISOString().slice(0, 10);
  const products = db.all('SELECT slug, created_at FROM products WHERE is_active = 1 ORDER BY id DESC');
  const blogs = db.all('SELECT slug, published_at FROM blogs WHERE is_published = 1 ORDER BY published_at DESC');

  const urls = [
    { loc: `${baseUrl}/`, lastmod: today, changefreq: 'daily', priority: '1.0' },
    { loc: `${baseUrl}/blogs.html`, lastmod: today, changefreq: 'weekly', priority: '0.9' },
    ...products.map((p) => ({
      loc: `${baseUrl}/product.html?slug=${encodeURIComponent(p.slug)}`,
      lastmod: (p.created_at || today).slice(0, 10),
      changefreq: 'weekly',
      priority: '0.8',
    })),
    ...blogs.map((b) => ({
      loc: `${baseUrl}/blog.html?slug=${encodeURIComponent(b.slug)}`,
      lastmod: (b.published_at || today).slice(0, 10),
      changefreq: 'monthly',
      priority: '0.85',
    })),
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u) => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
  )
  .join('\n')}
</urlset>`;

  res.type('application/xml').send(xml);
});

// ---------------------------------------------------------------------------
// Auth Routes (User & Admin with OTP)
// ---------------------------------------------------------------------------
app.get('/api/auth/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  res.json({ user: safeUser(req.user) });
});

app.post('/api/auth/register', (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').toLowerCase().trim();
  const contactNo = normalizeContactNo(req.body.contact_no || req.body.contactNo);
  const address = String(req.body.address || '').trim();
  const password = String(req.body.password || '');

  if (name.length < 2) {
    return res.status(400).json({ error: 'Please enter your full name (min 2 characters).' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  if (!isValidContactNo(contactNo)) {
    return res.status(400).json({ error: 'Contact number must be exactly 10 digits.' });
  }
  if (address.length < 5) {
    return res.status(400).json({ error: 'Please enter your delivery address.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  const existing = db.get('SELECT id FROM users WHERE LOWER(email) = ?', [email]);
  if (existing) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }

  const passwordHash = hashPasswordSha1(password);
  const result = db.transaction(() => {
    const insertUser = db.run(
      `INSERT INTO users (name, email, contact_no, address, password_hash, role)
       VALUES (?, ?, ?, ?, ?, 'user')`,
      [name, email, contactNo, address, passwordHash],
      false
    );
    const userId = insertUser.lastInsertRowid;

    // Seed initial default address in address book
    db.run(
      `INSERT INTO addresses (user_id, label, recipient_name, contact_no, line1, line2, city, state, pincode, is_default)
       VALUES (?, 'Home', ?, ?, ?, '', 'Local City', 'India', '000000', 1)`,
      [userId, name, contactNo, address],
      false
    );
    return userId;
  });

  const user = db.get('SELECT * FROM users WHERE id = ?', [result]);
  const token = signToken({ sub: user.id, role: user.role, email: user.email });
  setSessionCookie(res, token);
  res.status(201).json({ user: safeUser(user), token, message: 'Welcome to SoraShilp!' });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();
  const password = String(req.body.password || '');

  if (!isValidEmail(email) || !password) {
    return res.status(400).json({ error: 'Please enter your email and password.' });
  }

  const user = db.get('SELECT * FROM users WHERE LOWER(email) = ?', [email]);
  if (!user || !verifyPasswordSha1(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  if (user.role === 'admin') {
    return res.status(403).json({
      error: 'Admin accounts require OTP verification. Please sign in through the Admin Console.',
      requireAdminOtp: true,
    });
  }

  const token = signToken({ sub: user.id, role: user.role, email: user.email });
  setSessionCookie(res, token);
  res.json({ user: safeUser(user), token });
});

app.post('/api/auth/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

// Update user profile (name, contact no, primary address)
app.put('/api/auth/profile', requireAuth, (req, res) => {
  const name = String(req.body.name || req.user.name).trim();
  const contactNo = normalizeContactNo(req.body.contact_no || req.user.contact_no);
  const address = String(req.body.address ?? req.user.address).trim();

  if (name.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters.' });
  if (!isValidContactNo(contactNo)) return res.status(400).json({ error: 'Contact number must be 10 digits.' });

  db.run('UPDATE users SET name = ?, contact_no = ?, address = ? WHERE id = ?', [
    name,
    contactNo,
    address,
    req.user.id,
  ]);
  const updated = db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ user: safeUser(updated), message: 'Profile updated successfully.' });
});

// Admin Login Step 1: Verify email + password -> issue 6-digit OTP
app.post('/api/admin/auth/request-otp', async (req, res) => {
  try {
    const email = String(req.body.email || '').toLowerCase().trim();
    const password = String(req.body.password || '');

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ error: 'Please enter admin email and password.' });
    }

    const admin = db.get("SELECT * FROM users WHERE LOWER(email) = ? AND role = 'admin'", [email]);
    if (!admin || !verifyPasswordSha1(password, admin.password_hash)) {
      return res.status(401).json({ error: 'Invalid administrator credentials.' });
    }

    // Invalidate older unused OTPs for this admin
    db.run('UPDATE admin_otps SET used = 1 WHERE LOWER(email) = ? AND used = 0', [email]);

    const otpCode = generateOtp();
    const expiresAt = Date.now() + 5 * 60 * 1000; // 5 minutes
    db.run(
      'INSERT INTO admin_otps (email, otp_code, expires_at, attempts, used) VALUES (?, ?, ?, 0, 0)',
      [email, otpCode, expiresAt]
    );

    const delivery = await sendAdminOtpEmail(email, otpCode);
    const payload = {
      ok: true,
      email,
      expiresInSeconds: 300,
      deliveryMode: delivery.deliveryMode,
      message:
        delivery.deliveryMode === 'smtp'
          ? `A 6-digit verification OTP has been sent to ${email}.`
          : `Demo OTP mode active (SMTP not configured). Use the OTP shown below or check server logs.`,
    };
    if (delivery.demoOtp) {
      payload.demoOtp = delivery.demoOtp;
    }
    res.json(payload);
  } catch (err) {
    console.error('[Admin OTP Error]', err);
    res.status(500).json({ error: 'Unable to send OTP right now. Please try again.' });
  }
});

// Admin Login Step 2: Verify OTP -> issue admin session
app.post('/api/admin/auth/verify-otp', (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();
  const otp = String(req.body.otp || '').trim();

  if (!isValidEmail(email) || !/^\d{6}$/.test(otp)) {
    return res.status(400).json({ error: 'Enter a valid 6-digit verification OTP.' });
  }

  const record = db.get(
    'SELECT * FROM admin_otps WHERE LOWER(email) = ? AND used = 0 ORDER BY id DESC LIMIT 1',
    [email]
  );
  if (!record) {
    return res.status(400).json({ error: 'No active OTP found. Please request a new OTP.' });
  }
  if (Date.now() > Number(record.expires_at)) {
    db.run('UPDATE admin_otps SET used = 1 WHERE id = ?', [record.id]);
    return res.status(400).json({ error: 'OTP has expired. Please request a new OTP.' });
  }
  if (Number(record.attempts) >= 5) {
    db.run('UPDATE admin_otps SET used = 1 WHERE id = ?', [record.id]);
    return res.status(429).json({ error: 'Too many invalid attempts. Request a new OTP.' });
  }

  if (record.otp_code !== otp) {
    db.run('UPDATE admin_otps SET attempts = attempts + 1 WHERE id = ?', [record.id]);
    const remaining = 4 - Number(record.attempts);
    return res.status(401).json({
      error: `Incorrect OTP. ${Math.max(0, remaining)} attempt(s) remaining.`,
    });
  }

  db.run('UPDATE admin_otps SET used = 1 WHERE id = ?', [record.id]);
  const admin = db.get("SELECT * FROM users WHERE LOWER(email) = ? AND role = 'admin'", [email]);
  if (!admin) return res.status(404).json({ error: 'Admin account not found.' });

  const token = signToken({ sub: admin.id, role: 'admin', email: admin.email });
  setSessionCookie(res, token);
  res.json({ user: safeUser(admin), token, message: 'OTP verified. Welcome back, Admin!' });
});

// ---------------------------------------------------------------------------
// Public Catalog Routes
// ---------------------------------------------------------------------------
app.get('/api/categories', (_req, res) => {
  const rows = db.all(
    `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.is_active = 1) AS product_count
     FROM categories c
     WHERE c.is_active = 1
     ORDER BY c.display_order ASC, c.name ASC`
  );
  res.json({ categories: rows });
});

app.get('/api/products', (req, res) => {
  const { category, search, sort, featured, minPrice, maxPrice } = req.query;
  const conditions = ['p.is_active = 1'];
  const params = [];

  if (category && category !== 'all') {
    conditions.push('c.slug = ?');
    params.push(String(category));
  }
  if (featured === '1' || featured === 'true') {
    conditions.push('p.is_featured = 1');
  }
  if (search && String(search).trim()) {
    const q = `%${String(search).trim().toLowerCase()}%`;
    conditions.push(
      '(LOWER(p.name) LIKE ? OR LOWER(p.short_desc) LIKE ? OR LOWER(p.description) LIKE ? OR LOWER(p.artisan_name) LIKE ? OR LOWER(p.origin_region) LIKE ? OR LOWER(c.name) LIKE ?)'
    );
    params.push(q, q, q, q, q, q);
  }
  if (minPrice !== undefined && minPrice !== '') {
    conditions.push('p.price >= ?');
    params.push(Number(minPrice));
  }
  if (maxPrice !== undefined && maxPrice !== '') {
    conditions.push('p.price <= ?');
    params.push(Number(maxPrice));
  }

  let orderBy = 'p.is_featured DESC, p.created_at DESC';
  switch (sort) {
    case 'price_asc':
      orderBy = 'p.price ASC';
      break;
    case 'price_desc':
      orderBy = 'p.price DESC';
      break;
    case 'rating':
      orderBy = 'p.rating DESC, p.reviews_count DESC';
      break;
    case 'newest':
      orderBy = 'p.created_at DESC';
      break;
    default:
      break;
  }

  const products = db.all(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${orderBy}`,
    params
  );
  res.json({ products });
});

app.get('/api/products/:slugOrId', (req, res) => {
  const key = req.params.slugOrId;
  const isNumeric = /^\d+$/.test(key);
  const product = db.get(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE ${isNumeric ? 'p.id = ?' : 'p.slug = ?'} AND p.is_active = 1`,
    [isNumeric ? Number(key) : key]
  );
  if (!product) return res.status(404).json({ error: 'Product not found.' });

  const related = db.all(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.is_active = 1 AND p.id != ? AND (p.category_id = ? OR p.is_featured = 1)
     ORDER BY (p.category_id = ?) DESC, p.rating DESC
     LIMIT 4`,
    [product.id, product.category_id, product.category_id]
  );
  res.json({ product, related });
});

app.get('/api/discounts/active', (_req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const rows = db.all(
    `SELECT id, code, description, type, value, min_order_amount, max_discount, valid_until
     FROM discounts
     WHERE is_active = 1
       AND (valid_from IS NULL OR valid_from = '' OR valid_from <= ?)
       AND (valid_until IS NULL OR valid_until = '' OR valid_until >= ?)
     ORDER BY created_at DESC`,
    [today, today]
  );
  res.json({ discounts: rows });
});

app.post('/api/discounts/validate', (req, res) => {
  const code = String(req.body.code || '').trim();
  const subtotal = Math.max(0, Number(req.body.subtotal || 0));
  const result = computeDiscount(code, subtotal);
  if (result.error) {
    return res.status(400).json({ valid: false, error: result.error });
  }
  if (!result.discount) {
    return res.status(400).json({ valid: false, error: 'Please enter a coupon code.' });
  }
  res.json({
    valid: true,
    code: result.discount.code,
    description: result.discount.description,
    type: result.discount.type,
    value: result.discount.value,
    discountAmount: result.amount,
  });
});

// ---------------------------------------------------------------------------
// Public Blogs & Newsletter Routes
// ---------------------------------------------------------------------------
app.get('/api/blogs', (req, res) => {
  const { category, search } = req.query;
  const conditions = ['is_published = 1'];
  const params = [];
  if (category && category !== 'all') {
    conditions.push('category = ?');
    params.push(String(category));
  }
  if (search && String(search).trim()) {
    const q = `%${String(search).trim().toLowerCase()}%`;
    conditions.push('(LOWER(title) LIKE ? OR LOWER(excerpt) LIKE ? OR LOWER(meta_keywords) LIKE ?)');
    params.push(q, q, q);
  }
  const blogs = db.all(
    `SELECT id, title, slug, excerpt, cover_image, author, category, meta_title, meta_description, meta_keywords, reading_time, published_at
     FROM blogs
     WHERE ${conditions.join(' AND ')}
     ORDER BY published_at DESC, id DESC`,
    params
  );
  res.json({ blogs });
});

app.get('/api/blogs/:slug', (req, res) => {
  const blog = db.get('SELECT * FROM blogs WHERE slug = ? AND is_published = 1', [req.params.slug]);
  if (!blog) return res.status(404).json({ error: 'Article not found.' });
  const related = db.all(
    'SELECT id, title, slug, excerpt, cover_image, category, reading_time, published_at FROM blogs WHERE is_published = 1 AND id != ? ORDER BY published_at DESC LIMIT 2',
    [blog.id]
  );
  res.json({ blog, related });
});

app.post('/api/newsletter', (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  const existing = db.get('SELECT id FROM newsletter_subscribers WHERE email = ?', [email]);
  if (existing) {
    return res.json({ ok: true, message: 'You are already subscribed to SoraShilp stories & offers!' });
  }
  db.run('INSERT INTO newsletter_subscribers (email) VALUES (?)', [email]);
  res.status(201).json({ ok: true, message: 'Subscribed! Use code WELCOME200 for ₹200 off your first craft order.' });
});

// ---------------------------------------------------------------------------
// Authenticated User: Addresses CRUD
// ---------------------------------------------------------------------------
app.get('/api/addresses', requireAuth, (req, res) => {
  const addresses = db.all(
    'SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC',
    [req.user.id]
  );
  res.json({ addresses });
});

app.post('/api/addresses', requireAuth, (req, res) => {
  const label = String(req.body.label || 'Home').trim().slice(0, 40);
  const recipientName = String(req.body.recipient_name || req.user.name).trim();
  const contactNo = normalizeContactNo(req.body.contact_no || req.user.contact_no);
  const line1 = String(req.body.line1 || '').trim();
  const line2 = String(req.body.line2 || '').trim();
  const city = String(req.body.city || '').trim();
  const state = String(req.body.state || '').trim();
  const pincode = String(req.body.pincode || '').replace(/\D/g, '').slice(0, 6);
  const isDefault = req.body.is_default ? 1 : 0;

  if (recipientName.length < 2) return res.status(400).json({ error: 'Recipient name is required.' });
  if (!isValidContactNo(contactNo)) return res.status(400).json({ error: 'Contact number must be 10 digits.' });
  if (line1.length < 4) return res.status(400).json({ error: 'Street / house address is required.' });
  if (!city || !state) return res.status(400).json({ error: 'City and state are required.' });
  if (pincode.length < 5) return res.status(400).json({ error: 'Enter a valid postal/PIN code.' });

  const newId = db.transaction(() => {
    const existingCount = db.get('SELECT COUNT(*) AS cnt FROM addresses WHERE user_id = ?', [req.user.id]).cnt;
    const makeDefault = isDefault || existingCount === 0 ? 1 : 0;
    if (makeDefault) {
      db.run('UPDATE addresses SET is_default = 0 WHERE user_id = ?', [req.user.id], false);
    }
    const r = db.run(
      `INSERT INTO addresses (user_id, label, recipient_name, contact_no, line1, line2, city, state, pincode, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, label, recipientName, contactNo, line1, line2, city, state, pincode, makeDefault],
      false
    );
    if (makeDefault) {
      db.run('UPDATE users SET address = ? WHERE id = ?', [
        `${line1}${line2 ? ', ' + line2 : ''}, ${city}, ${state} - ${pincode}`,
        req.user.id,
      ], false);
    }
    return r.lastInsertRowid;
  });

  const address = db.get('SELECT * FROM addresses WHERE id = ?', [newId]);
  res.status(201).json({ address, message: 'Delivery address saved.' });
});

app.put('/api/addresses/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.get('SELECT * FROM addresses WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (!existing) return res.status(404).json({ error: 'Address not found.' });

  const label = String(req.body.label ?? existing.label).trim().slice(0, 40);
  const recipientName = String(req.body.recipient_name ?? existing.recipient_name).trim();
  const contactNo = normalizeContactNo(req.body.contact_no ?? existing.contact_no);
  const line1 = String(req.body.line1 ?? existing.line1).trim();
  const line2 = String(req.body.line2 ?? existing.line2).trim();
  const city = String(req.body.city ?? existing.city).trim();
  const state = String(req.body.state ?? existing.state).trim();
  const pincode = String(req.body.pincode ?? existing.pincode).replace(/\D/g, '').slice(0, 6);
  const isDefault = req.body.is_default !== undefined ? (req.body.is_default ? 1 : 0) : existing.is_default;

  if (!isValidContactNo(contactNo)) return res.status(400).json({ error: 'Contact number must be 10 digits.' });
  if (!line1 || !city || !state) return res.status(400).json({ error: 'Complete address fields are required.' });

  db.transaction(() => {
    if (isDefault) {
      db.run('UPDATE addresses SET is_default = 0 WHERE user_id = ?', [req.user.id], false);
      db.run('UPDATE users SET address = ? WHERE id = ?', [
        `${line1}${line2 ? ', ' + line2 : ''}, ${city}, ${state} - ${pincode}`,
        req.user.id,
      ], false);
    }
    db.run(
      `UPDATE addresses
       SET label = ?, recipient_name = ?, contact_no = ?, line1 = ?, line2 = ?, city = ?, state = ?, pincode = ?, is_default = ?
       WHERE id = ? AND user_id = ?`,
      [label, recipientName, contactNo, line1, line2, city, state, pincode, isDefault, id, req.user.id],
      false
    );
  });

  const updated = db.get('SELECT * FROM addresses WHERE id = ?', [id]);
  res.json({ address: updated, message: 'Address updated.' });
});

app.patch('/api/addresses/:id/default', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.get('SELECT * FROM addresses WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (!existing) return res.status(404).json({ error: 'Address not found.' });

  db.transaction(() => {
    db.run('UPDATE addresses SET is_default = 0 WHERE user_id = ?', [req.user.id], false);
    db.run('UPDATE addresses SET is_default = 1 WHERE id = ? AND user_id = ?', [id, req.user.id], false);
    db.run('UPDATE users SET address = ? WHERE id = ?', [
      `${existing.line1}${existing.line2 ? ', ' + existing.line2 : ''}, ${existing.city}, ${existing.state} - ${existing.pincode}`,
      req.user.id,
    ], false);
  });
  res.json({ ok: true, message: 'Default delivery address updated.' });
});

app.delete('/api/addresses/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.get('SELECT * FROM addresses WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (!existing) return res.status(404).json({ error: 'Address not found.' });

  db.transaction(() => {
    db.run('DELETE FROM addresses WHERE id = ? AND user_id = ?', [id, req.user.id], false);
    if (existing.is_default) {
      const next = db.get('SELECT id FROM addresses WHERE user_id = ? ORDER BY id DESC LIMIT 1', [req.user.id]);
      if (next) {
        db.run('UPDATE addresses SET is_default = 1 WHERE id = ?', [next.id], false);
      }
    }
  });
  res.json({ ok: true, message: 'Address removed.' });
});

// ---------------------------------------------------------------------------
// Authenticated User: Cart (with Gift & Personalization Notes)
// ---------------------------------------------------------------------------
function getUserCartItems(userId) {
  return db.all(
    `SELECT ci.*, p.name, p.slug, p.price, p.compare_price, p.stock, p.image_url, p.artisan_name, p.origin_region
     FROM cart_items ci
     JOIN products p ON p.id = ci.product_id
     WHERE ci.user_id = ? AND p.is_active = 1
     ORDER BY ci.updated_at DESC, ci.id DESC`,
    [userId]
  );
}

app.get('/api/cart', requireAuth, (req, res) => {
  const items = getUserCartItems(req.user.id);
  res.json({ items });
});

app.post('/api/cart', requireAuth, (req, res) => {
  const productId = Number(req.body.product_id || req.body.productId);
  const quantity = Math.max(1, Math.min(20, Number(req.body.quantity || 1)));
  const isGift = req.body.is_gift ? 1 : 0;
  const giftWrap = req.body.gift_wrap ? 1 : 0;
  const giftMessage = String(req.body.gift_message || '').trim().slice(0, 300);
  const personalizationNote = String(req.body.personalization_note || '').trim().slice(0, 300);

  const product = db.get('SELECT * FROM products WHERE id = ? AND is_active = 1', [productId]);
  if (!product) return res.status(404).json({ error: 'Product not found.' });
  if (product.stock < 1) return res.status(400).json({ error: 'This craft is currently out of stock.' });

  const existing = db.get(
    'SELECT * FROM cart_items WHERE user_id = ? AND product_id = ?',
    [req.user.id, productId]
  );
  if (existing) {
    const newQty = Math.min(product.stock, existing.quantity + quantity);
    db.run(
      `UPDATE cart_items
       SET quantity = ?,
           is_gift = ?,
           gift_wrap = ?,
           gift_message = ?,
           personalization_note = ?,
           updated_at = datetime('now')
       WHERE id = ?`,
      [
        newQty,
        req.body.is_gift !== undefined ? isGift : existing.is_gift,
        req.body.gift_wrap !== undefined ? giftWrap : existing.gift_wrap,
        req.body.gift_message !== undefined ? giftMessage : existing.gift_message,
        req.body.personalization_note !== undefined ? personalizationNote : existing.personalization_note,
        existing.id,
      ]
    );
  } else {
    db.run(
      `INSERT INTO cart_items (user_id, product_id, quantity, is_gift, gift_wrap, gift_message, personalization_note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, productId, Math.min(product.stock, quantity), isGift, giftWrap, giftMessage, personalizationNote]
    );
  }

  res.status(201).json({ items: getUserCartItems(req.user.id), message: 'Added to your SoraShilp bag.' });
});

app.put('/api/cart/:itemId', requireAuth, (req, res) => {
  const itemId = Number(req.params.itemId);
  const existing = db.get('SELECT * FROM cart_items WHERE id = ? AND user_id = ?', [itemId, req.user.id]);
  if (!existing) return res.status(404).json({ error: 'Cart item not found.' });

  const product = db.get('SELECT stock FROM products WHERE id = ?', [existing.product_id]);
  const quantity =
    req.body.quantity !== undefined
      ? Math.max(1, Math.min(product ? product.stock : 20, Number(req.body.quantity)))
      : existing.quantity;
  const isGift = req.body.is_gift !== undefined ? (req.body.is_gift ? 1 : 0) : existing.is_gift;
  const giftWrap = req.body.gift_wrap !== undefined ? (req.body.gift_wrap ? 1 : 0) : existing.gift_wrap;
  const giftMessage =
    req.body.gift_message !== undefined
      ? String(req.body.gift_message).trim().slice(0, 300)
      : existing.gift_message;
  const personalizationNote =
    req.body.personalization_note !== undefined
      ? String(req.body.personalization_note).trim().slice(0, 300)
      : existing.personalization_note;

  db.run(
    `UPDATE cart_items
     SET quantity = ?, is_gift = ?, gift_wrap = ?, gift_message = ?, personalization_note = ?, updated_at = datetime('now')
     WHERE id = ? AND user_id = ?`,
    [quantity, isGift, giftWrap, giftMessage, personalizationNote, itemId, req.user.id]
  );

  res.json({ items: getUserCartItems(req.user.id) });
});

app.delete('/api/cart/:itemId', requireAuth, (req, res) => {
  const itemId = Number(req.params.itemId);
  db.run('DELETE FROM cart_items WHERE id = ? AND user_id = ?', [itemId, req.user.id]);
  res.json({ items: getUserCartItems(req.user.id) });
});

app.post('/api/cart/sync', requireAuth, (req, res) => {
  const incoming = Array.isArray(req.body.items) ? req.body.items : [];
  for (const item of incoming) {
    const productId = Number(item.product_id || item.productId);
    const product = db.get('SELECT id, stock FROM products WHERE id = ? AND is_active = 1', [productId]);
    if (!product || product.stock < 1) continue;
    const qty = Math.max(1, Math.min(product.stock, Number(item.quantity || 1)));
    const existing = db.get('SELECT id FROM cart_items WHERE user_id = ? AND product_id = ?', [req.user.id, productId]);
    if (!existing) {
      db.run(
        `INSERT INTO cart_items (user_id, product_id, quantity, is_gift, gift_wrap, gift_message, personalization_note)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          req.user.id,
          productId,
          qty,
          item.is_gift ? 1 : 0,
          item.gift_wrap ? 1 : 0,
          String(item.gift_message || '').slice(0, 300),
          String(item.personalization_note || '').slice(0, 300),
        ]
      );
    }
  }
  res.json({ items: getUserCartItems(req.user.id) });
});

// ---------------------------------------------------------------------------
// Authenticated User: Wishlist / Saved Crafts
// ---------------------------------------------------------------------------
app.get('/api/wishlist', requireAuth, (req, res) => {
  const items = db.all(
    `SELECT w.id AS wishlist_id, w.created_at AS saved_at, p.*, c.name AS category_name, c.slug AS category_slug
     FROM wishlist w
     JOIN products p ON p.id = w.product_id
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE w.user_id = ? AND p.is_active = 1
     ORDER BY w.created_at DESC`,
    [req.user.id]
  );
  res.json({ items, productIds: items.map((i) => i.id) });
});

app.post('/api/wishlist/toggle', requireAuth, (req, res) => {
  const productId = Number(req.body.product_id || req.body.productId);
  const product = db.get('SELECT id FROM products WHERE id = ? AND is_active = 1', [productId]);
  if (!product) return res.status(404).json({ error: 'Product not found.' });

  const existing = db.get('SELECT id FROM wishlist WHERE user_id = ? AND product_id = ?', [req.user.id, productId]);
  let saved = false;
  if (existing) {
    db.run('DELETE FROM wishlist WHERE id = ?', [existing.id]);
    saved = false;
  } else {
    db.run('INSERT INTO wishlist (user_id, product_id) VALUES (?, ?)', [req.user.id, productId]);
    saved = true;
  }
  const ids = db.all('SELECT product_id FROM wishlist WHERE user_id = ?', [req.user.id]).map((r) => r.product_id);
  res.json({
    saved,
    productIds: ids,
    message: saved ? 'Saved to your Wishlist.' : 'Removed from your Wishlist.',
  });
});

// ---------------------------------------------------------------------------
// Authenticated User: Orders & Self-Service Cancellation
// ---------------------------------------------------------------------------
app.get('/api/orders', requireAuth, (req, res) => {
  const rows = db.all('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, id DESC', [req.user.id]);
  res.json({ orders: rows.map(parseOrderRow) });
});

app.post('/api/orders', requireAuth, (req, res) => {
  try {
    const addressId = req.body.address_id ? Number(req.body.address_id) : null;
    const inlineAddress = req.body.shipping_address || null;
    const discountCode = String(req.body.discount_code || '').trim().toUpperCase();
    const paymentMethod = ['COD', 'UPI', 'Card'].includes(req.body.payment_method) ? req.body.payment_method : 'COD';
    const orderGiftNote = String(req.body.order_gift_note || '').trim().slice(0, 400);

    let shippingAddress = null;
    if (addressId) {
      const addr = db.get('SELECT * FROM addresses WHERE id = ? AND user_id = ?', [addressId, req.user.id]);
      if (!addr) return res.status(400).json({ error: 'Selected delivery address not found.' });
      shippingAddress = {
        label: addr.label,
        recipient_name: addr.recipient_name,
        contact_no: addr.contact_no,
        line1: addr.line1,
        line2: addr.line2,
        city: addr.city,
        state: addr.state,
        pincode: addr.pincode,
      };
    } else if (inlineAddress && inlineAddress.line1) {
      const cleanPhone = normalizeContactNo(inlineAddress.contact_no || req.user.contact_no);
      if (!isValidContactNo(cleanPhone)) {
        return res.status(400).json({ error: 'Delivery phone number must be 10 digits.' });
      }
      shippingAddress = {
        label: String(inlineAddress.label || 'Delivery').trim(),
        recipient_name: String(inlineAddress.recipient_name || req.user.name).trim(),
        contact_no: cleanPhone,
        line1: String(inlineAddress.line1).trim(),
        line2: String(inlineAddress.line2 || '').trim(),
        city: String(inlineAddress.city || '').trim(),
        state: String(inlineAddress.state || '').trim(),
        pincode: String(inlineAddress.pincode || '').replace(/\D/g, '').slice(0, 6),
      };
    } else {
      return res.status(400).json({ error: 'Please select or add a delivery address.' });
    }

    const cartRows = getUserCartItems(req.user.id);
    if (cartRows.length === 0) {
      return res.status(400).json({ error: 'Your shopping cart is empty.' });
    }

    const orderId = db.transaction(() => {
      let subtotal = 0;
      let giftWrapFee = 0;
      const preparedItems = [];

      for (const item of cartRows) {
        const fresh = db.get('SELECT id, name, price, stock, image_url FROM products WHERE id = ? AND is_active = 1', [
          item.product_id,
        ]);
        if (!fresh) throw new Error(`Product "${item.name}" is no longer available.`);
        if (fresh.stock < item.quantity) {
          throw new Error(`Only ${fresh.stock} left in stock for "${fresh.name}".`);
        }
        const lineTotal = Number(fresh.price) * Number(item.quantity);
        subtotal += lineTotal;
        if (item.gift_wrap) {
          giftWrapFee += GIFT_WRAP_FEE * Number(item.quantity);
        }
        preparedItems.push({
          product_id: fresh.id,
          product_name: fresh.name,
          product_image: fresh.image_url,
          unit_price: fresh.price,
          quantity: item.quantity,
          is_gift: item.is_gift ? 1 : 0,
          gift_wrap: item.gift_wrap ? 1 : 0,
          gift_message: item.gift_message || '',
          personalization_note: item.personalization_note || '',
          line_total: lineTotal,
        });

        db.run('UPDATE products SET stock = stock - ? WHERE id = ?', [item.quantity, fresh.id], false);
      }

      const disc = computeDiscount(discountCode, subtotal);
      if (discountCode && disc.error) {
        throw new Error(disc.error);
      }

      const afterDiscount = Math.max(0, subtotal - disc.amount);
      const shippingFee = afterDiscount >= FREE_SHIPPING_THRESHOLD ? 0 : FLAT_SHIPPING_FEE;
      const total = Math.round((afterDiscount + giftWrapFee + shippingFee) * 100) / 100;
      const orderNumber = generateOrderNumber();
      const paymentStatus = paymentMethod === 'COD' ? 'Pending' : 'Paid';

      const ins = db.run(
        `INSERT INTO orders
         (order_number, user_id, customer_name, customer_email, customer_phone, shipping_address_json, subtotal, discount_code, discount_amount, gift_wrap_fee, shipping_fee, total, payment_method, payment_status, status, order_gift_note, placed_by_admin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Confirmed', ?, 0)`,
        [
          orderNumber,
          req.user.id,
          shippingAddress.recipient_name || req.user.name,
          req.user.email,
          shippingAddress.contact_no || req.user.contact_no,
          JSON.stringify(shippingAddress),
          subtotal,
          disc.discount ? disc.discount.code : '',
          disc.amount,
          giftWrapFee,
          shippingFee,
          total,
          paymentMethod,
          paymentStatus,
          orderGiftNote,
        ],
        false
      );

      for (const line of preparedItems) {
        db.run(
          `INSERT INTO order_items (order_id, product_id, product_name, product_image, unit_price, quantity, is_gift, gift_wrap, gift_message, personalization_note, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            ins.lastInsertRowid,
            line.product_id,
            line.product_name,
            line.product_image,
            line.unit_price,
            line.quantity,
            line.is_gift,
            line.gift_wrap,
            line.gift_message,
            line.personalization_note,
            line.line_total,
          ],
          false
        );
      }

      if (disc.discount) {
        db.run('UPDATE discounts SET used_count = used_count + 1 WHERE id = ?', [disc.discount.id], false);
      }

      db.run('DELETE FROM cart_items WHERE user_id = ?', [req.user.id], false);
      return ins.lastInsertRowid;
    });

    const created = parseOrderRow(db.get('SELECT * FROM orders WHERE id = ?', [orderId]));
    res.status(201).json({ order: created, message: `Order ${created.order_number} confirmed!` });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Unable to place order.' });
  }
});

app.post('/api/orders/:id/cancel', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const reason = String(req.body.reason || 'Changed my mind').trim().slice(0, 250);
  const order = db.get('SELECT * FROM orders WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (order.status === 'Cancelled') {
    return res.status(400).json({ error: 'Order is already cancelled.' });
  }
  if (!CANCELLABLE_STATUSES.has(order.status)) {
    return res.status(400).json({ error: `Orders in "${order.status}" stage cannot be self-cancelled.` });
  }

  db.transaction(() => {
    db.run(
      `UPDATE orders
       SET status = 'Cancelled', cancel_reason = ?, cancelled_by = 'user', updated_at = datetime('now')
       WHERE id = ?`,
      [reason, id],
      false
    );
    restoreOrderStock(id);
  });

  const updated = parseOrderRow(db.get('SELECT * FROM orders WHERE id = ?', [id]));
  res.json({ order: updated, message: `Order ${updated.order_number} has been cancelled and stock restored.` });
});

// ---------------------------------------------------------------------------
// Admin Console APIs (Protected by requireAdmin)
// ---------------------------------------------------------------------------
app.get('/api/admin/overview', requireAdmin, (_req, res) => {
  const revenueRow = db.get(
    "SELECT COALESCE(SUM(total), 0) AS revenue, COUNT(*) AS active_orders FROM orders WHERE status != 'Cancelled'"
  );
  const totalOrders = db.get('SELECT COUNT(*) AS cnt FROM orders').cnt;
  const totalProducts = db.get('SELECT COUNT(*) AS cnt FROM products WHERE is_active = 1').cnt;
  const totalCategories = db.get('SELECT COUNT(*) AS cnt FROM categories WHERE is_active = 1').cnt;
  const totalUsers = db.get("SELECT COUNT(*) AS cnt FROM users WHERE role = 'user'").cnt;
  const activeDiscounts = db.get('SELECT COUNT(*) AS cnt FROM discounts WHERE is_active = 1').cnt;
  const lowStock = db.all(
    'SELECT id, name, stock, price, image_url FROM products WHERE is_active = 1 AND stock <= 12 ORDER BY stock ASC LIMIT 6'
  );
  const recentOrders = db
    .all('SELECT * FROM orders ORDER BY created_at DESC, id DESC LIMIT 6')
    .map(parseOrderRow);

  res.json({
    stats: {
      revenue: Math.round(Number(revenueRow.revenue || 0)),
      activeOrders: Number(revenueRow.active_orders || 0),
      totalOrders: Number(totalOrders || 0),
      totalProducts: Number(totalProducts || 0),
      totalCategories: Number(totalCategories || 0),
      totalUsers: Number(totalUsers || 0),
      activeDiscounts: Number(activeDiscounts || 0),
    },
    lowStock,
    recentOrders,
  });
});

// Admin: Categories CRUD
app.get('/api/admin/categories', requireAdmin, (_req, res) => {
  const categories = db.all(
    `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS product_count
     FROM categories c ORDER BY c.display_order ASC, c.id DESC`
  );
  res.json({ categories });
});

app.post('/api/admin/categories', requireAdmin, (req, res) => {
  const name = String(req.body.name || '').trim();
  const description = String(req.body.description || '').trim();
  const imageUrl = String(req.body.image_url || '/images/prod-terracotta.jpg').trim();
  const displayOrder = Number(req.body.display_order || 0);
  if (name.length < 2) return res.status(400).json({ error: 'Category name is required.' });

  let slug = slugify(req.body.slug || name);
  const exists = db.get('SELECT id FROM categories WHERE slug = ? OR LOWER(name) = ?', [slug, name.toLowerCase()]);
  if (exists) return res.status(409).json({ error: 'A category with that name already exists.' });

  const ins = db.run(
    'INSERT INTO categories (name, slug, description, image_url, display_order, is_active) VALUES (?, ?, ?, ?, ?, 1)',
    [name, slug, description, imageUrl, displayOrder]
  );
  res.status(201).json({
    category: db.get('SELECT * FROM categories WHERE id = ?', [ins.lastInsertRowid]),
    message: `Category "${name}" added.`,
  });
});

app.put('/api/admin/categories/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.get('SELECT * FROM categories WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Category not found.' });

  const name = String(req.body.name ?? existing.name).trim();
  const description = String(req.body.description ?? existing.description).trim();
  const imageUrl = String(req.body.image_url ?? existing.image_url).trim();
  const displayOrder = req.body.display_order !== undefined ? Number(req.body.display_order) : existing.display_order;
  const isActive = req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;

  db.run(
    'UPDATE categories SET name = ?, description = ?, image_url = ?, display_order = ?, is_active = ? WHERE id = ?',
    [name, description, imageUrl, displayOrder, isActive, id]
  );
  res.json({
    category: db.get('SELECT * FROM categories WHERE id = ?', [id]),
    message: 'Category updated.',
  });
});

app.delete('/api/admin/categories/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  db.run('DELETE FROM categories WHERE id = ?', [id]);
  res.json({ ok: true, message: 'Category deleted.' });
});

// Admin: Products CRUD
app.get('/api/admin/products', requireAdmin, (_req, res) => {
  const products = db.all(
    `SELECT p.*, c.name AS category_name
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     ORDER BY p.created_at DESC, p.id DESC`
  );
  res.json({ products });
});

app.post('/api/admin/products', requireAdmin, (req, res) => {
  const name = String(req.body.name || '').trim();
  const categoryId = req.body.category_id ? Number(req.body.category_id) : null;
  const price = Number(req.body.price);
  const comparePrice = req.body.compare_price ? Number(req.body.compare_price) : null;
  const stock = Math.max(0, Number(req.body.stock || 0));
  const shortDesc = String(req.body.short_desc || '').trim();
  const description = String(req.body.description || shortDesc).trim();
  const imageUrl = String(req.body.image_url || '/images/prod-terracotta.jpg').trim();
  const artisanName = String(req.body.artisan_name || 'SoraShilp Artisan Guild').trim();
  const originRegion = String(req.body.origin_region || 'India').trim();
  const material = String(req.body.material || 'Natural Handcrafted Material').trim();
  const dimensions = String(req.body.dimensions || '').trim();
  const isFeatured = req.body.is_featured ? 1 : 0;

  if (name.length < 2) return res.status(400).json({ error: 'Product name is required.' });
  if (Number.isNaN(price) || price <= 0) return res.status(400).json({ error: 'Price must be greater than 0.' });

  let slug = slugify(req.body.slug || name);
  if (db.get('SELECT id FROM products WHERE slug = ?', [slug])) {
    slug = `${slug}-${Date.now().toString().slice(-4)}`;
  }

  const ins = db.run(
    `INSERT INTO products
     (category_id, name, slug, short_desc, description, price, compare_price, stock, image_url, artisan_name, origin_region, material, dimensions, is_featured, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [
      categoryId,
      name,
      slug,
      shortDesc || description.slice(0, 120),
      description,
      price,
      comparePrice,
      stock,
      imageUrl,
      artisanName,
      originRegion,
      material,
      dimensions,
      isFeatured,
    ]
  );
  const created = db.get(
    'SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?',
    [ins.lastInsertRowid]
  );
  res.status(201).json({ product: created, message: `Item "${name}" added.` });
});

app.put('/api/admin/products/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.get('SELECT * FROM products WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Product not found.' });

  const name = String(req.body.name ?? existing.name).trim();
  const categoryId = req.body.category_id !== undefined ? (req.body.category_id ? Number(req.body.category_id) : null) : existing.category_id;
  const price = req.body.price !== undefined ? Number(req.body.price) : existing.price;
  const comparePrice = req.body.compare_price !== undefined ? (req.body.compare_price ? Number(req.body.compare_price) : null) : existing.compare_price;
  const stock = req.body.stock !== undefined ? Math.max(0, Number(req.body.stock)) : existing.stock;
  const shortDesc = String(req.body.short_desc ?? existing.short_desc).trim();
  const description = String(req.body.description ?? existing.description).trim();
  const imageUrl = String(req.body.image_url ?? existing.image_url).trim();
  const artisanName = String(req.body.artisan_name ?? existing.artisan_name).trim();
  const originRegion = String(req.body.origin_region ?? existing.origin_region).trim();
  const material = String(req.body.material ?? existing.material).trim();
  const dimensions = String(req.body.dimensions ?? existing.dimensions).trim();
  const isFeatured = req.body.is_featured !== undefined ? (req.body.is_featured ? 1 : 0) : existing.is_featured;
  const isActive = req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;

  if (Number.isNaN(price) || price <= 0) return res.status(400).json({ error: 'Price must be greater than 0.' });

  db.run(
    `UPDATE products
     SET category_id = ?, name = ?, short_desc = ?, description = ?, price = ?, compare_price = ?, stock = ?,
         image_url = ?, artisan_name = ?, origin_region = ?, material = ?, dimensions = ?, is_featured = ?, is_active = ?
     WHERE id = ?`,
    [categoryId, name, shortDesc, description, price, comparePrice, stock, imageUrl, artisanName, originRegion, material, dimensions, isFeatured, isActive, id]
  );

  const updated = db.get(
    'SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?',
    [id]
  );
  res.json({ product: updated, message: 'Item updated.' });
});

app.delete('/api/admin/products/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  db.run('DELETE FROM products WHERE id = ?', [id]);
  res.json({ ok: true, message: 'Item deleted.' });
});

// Admin: Discounts CRUD
app.get('/api/admin/discounts', requireAdmin, (_req, res) => {
  const discounts = db.all('SELECT * FROM discounts ORDER BY created_at DESC, id DESC');
  res.json({ discounts });
});

app.post('/api/admin/discounts', requireAdmin, (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const description = String(req.body.description || '').trim();
  const type = req.body.type === 'flat' ? 'flat' : 'percent';
  const value = Number(req.body.value);
  const minOrderAmount = Math.max(0, Number(req.body.min_order_amount || 0));
  const maxDiscount = req.body.max_discount ? Number(req.body.max_discount) : null;
  const usageLimit = req.body.usage_limit ? Number(req.body.usage_limit) : null;
  const validFrom = req.body.valid_from || null;
  const validUntil = req.body.valid_until || null;

  if (code.length < 3) return res.status(400).json({ error: 'Discount code must be at least 3 characters.' });
  if (Number.isNaN(value) || value <= 0) return res.status(400).json({ error: 'Discount value must be positive.' });
  if (type === 'percent' && value > 90) return res.status(400).json({ error: 'Percentage discount cannot exceed 90%.' });
  if (db.get('SELECT id FROM discounts WHERE UPPER(code) = ?', [code])) {
    return res.status(409).json({ error: `Discount code "${code}" already exists.` });
  }

  const ins = db.run(
    `INSERT INTO discounts (code, description, type, value, min_order_amount, max_discount, usage_limit, valid_from, valid_until, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [code, description, type, value, minOrderAmount, maxDiscount, usageLimit, validFrom, validUntil]
  );
  res.status(201).json({
    discount: db.get('SELECT * FROM discounts WHERE id = ?', [ins.lastInsertRowid]),
    message: `Discount code "${code}" created.`,
  });
});

app.put('/api/admin/discounts/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.get('SELECT * FROM discounts WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Discount not found.' });

  const isActive = req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;
  const description = String(req.body.description ?? existing.description).trim();
  const value = req.body.value !== undefined ? Number(req.body.value) : existing.value;
  const minOrderAmount = req.body.min_order_amount !== undefined ? Math.max(0, Number(req.body.min_order_amount)) : existing.min_order_amount;
  const validUntil = req.body.valid_until !== undefined ? req.body.valid_until : existing.valid_until;

  db.run(
    'UPDATE discounts SET description = ?, value = ?, min_order_amount = ?, valid_until = ?, is_active = ? WHERE id = ?',
    [description, value, minOrderAmount, validUntil, isActive, id]
  );
  res.json({ discount: db.get('SELECT * FROM discounts WHERE id = ?', [id]), message: 'Discount updated.' });
});

app.delete('/api/admin/discounts/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  db.run('DELETE FROM discounts WHERE id = ?', [id]);
  res.json({ ok: true, message: 'Discount deleted.' });
});

// Admin: Orders View, Update Status & Place Orders Manually
app.get('/api/admin/orders', requireAdmin, (req, res) => {
  const { status } = req.query;
  let rows;
  if (status && status !== 'all') {
    rows = db.all('SELECT * FROM orders WHERE status = ? ORDER BY created_at DESC, id DESC', [status]);
  } else {
    rows = db.all('SELECT * FROM orders ORDER BY created_at DESC, id DESC');
  }
  res.json({ orders: rows.map(parseOrderRow) });
});

app.patch('/api/admin/orders/:id/status', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const newStatus = String(req.body.status || '');
  const cancelReason = String(req.body.cancel_reason || 'Cancelled by administrator').trim();

  if (!ALL_ORDER_STATUSES.includes(newStatus)) {
    return res.status(400).json({ error: 'Invalid order status.' });
  }
  const order = db.get('SELECT * FROM orders WHERE id = ?', [id]);
  if (!order) return res.status(404).json({ error: 'Order not found.' });

  db.transaction(() => {
    if (newStatus === 'Cancelled' && order.status !== 'Cancelled') {
      restoreOrderStock(id);
      db.run(
        `UPDATE orders SET status = 'Cancelled', cancel_reason = ?, cancelled_by = 'admin', updated_at = datetime('now') WHERE id = ?`,
        [cancelReason, id],
        false
      );
    } else {
      const paymentStatus = newStatus === 'Delivered' ? 'Paid' : order.payment_status;
      db.run(
        `UPDATE orders SET status = ?, payment_status = ?, updated_at = datetime('now') WHERE id = ?`,
        [newStatus, paymentStatus, id],
        false
      );
    }
  });

  res.json({
    order: parseOrderRow(db.get('SELECT * FROM orders WHERE id = ?', [id])),
    message: `Order status updated to ${newStatus}.`,
  });
});

// Admin manual order placement (for phone/walk-in/assisted customers)
app.post('/api/admin/orders', requireAdmin, (req, res) => {
  try {
    const customerName = String(req.body.customer_name || '').trim();
    const customerEmail = String(req.body.customer_email || 'walkin@sorashilp.local').toLowerCase().trim();
    const customerPhone = normalizeContactNo(req.body.customer_phone);
    const addressLine = String(req.body.address_line || '').trim();
    const city = String(req.body.city || '').trim();
    const state = String(req.body.state || '').trim();
    const pincode = String(req.body.pincode || '000000').replace(/\D/g, '').slice(0, 6);
    const paymentMethod = ['COD', 'UPI', 'Card'].includes(req.body.payment_method) ? req.body.payment_method : 'COD';
    const discountCode = String(req.body.discount_code || '').trim().toUpperCase();
    const orderGiftNote = String(req.body.order_gift_note || '').trim().slice(0, 400);
    const items = Array.isArray(req.body.items) ? req.body.items : [];

    if (customerName.length < 2) return res.status(400).json({ error: 'Customer name is required.' });
    if (!isValidContactNo(customerPhone)) return res.status(400).json({ error: 'Customer phone must be 10 digits.' });
    if (addressLine.length < 4 || !city || !state) {
      return res.status(400).json({ error: 'Complete shipping address, city, and state are required.' });
    }
    if (items.length === 0) return res.status(400).json({ error: 'Select at least one product.' });

    const matchedUser = db.get('SELECT id FROM users WHERE LOWER(email) = ?', [customerEmail]);

    const orderId = db.transaction(() => {
      let subtotal = 0;
      const prepared = [];
      for (const reqItem of items) {
        const pid = Number(reqItem.product_id);
        const qty = Math.max(1, Number(reqItem.quantity || 1));
        const prod = db.get('SELECT * FROM products WHERE id = ? AND is_active = 1', [pid]);
        if (!prod) throw new Error('One of the selected products was not found.');
        if (prod.stock < qty) throw new Error(`Only ${prod.stock} unit(s) available for "${prod.name}".`);
        const lineTotal = prod.price * qty;
        subtotal += lineTotal;
        prepared.push({
          product_id: prod.id,
          product_name: prod.name,
          product_image: prod.image_url,
          unit_price: prod.price,
          quantity: qty,
          personalization_note: String(reqItem.personalization_note || '').trim().slice(0, 250),
          line_total: lineTotal,
        });
        db.run('UPDATE products SET stock = stock - ? WHERE id = ?', [qty, prod.id], false);
      }

      const disc = computeDiscount(discountCode, subtotal);
      if (discountCode && disc.error) throw new Error(disc.error);

      const afterDiscount = Math.max(0, subtotal - disc.amount);
      const shippingFee = afterDiscount >= FREE_SHIPPING_THRESHOLD ? 0 : FLAT_SHIPPING_FEE;
      const total = Math.round((afterDiscount + shippingFee) * 100) / 100;
      const orderNumber = generateOrderNumber();
      const shippingAddress = {
        label: 'Admin Order',
        recipient_name: customerName,
        contact_no: customerPhone,
        line1: addressLine,
        line2: '',
        city,
        state,
        pincode,
      };

      const ins = db.run(
        `INSERT INTO orders
         (order_number, user_id, customer_name, customer_email, customer_phone, shipping_address_json, subtotal, discount_code, discount_amount, gift_wrap_fee, shipping_fee, total, payment_method, payment_status, status, order_gift_note, placed_by_admin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'Confirmed', ?, 1)`,
        [
          orderNumber,
          matchedUser ? matchedUser.id : null,
          customerName,
          customerEmail,
          customerPhone,
          JSON.stringify(shippingAddress),
          subtotal,
          disc.discount ? disc.discount.code : '',
          disc.amount,
          shippingFee,
          total,
          paymentMethod,
          paymentMethod === 'COD' ? 'Pending' : 'Paid',
          orderGiftNote,
        ],
        false
      );

      for (const line of prepared) {
        db.run(
          `INSERT INTO order_items (order_id, product_id, product_name, product_image, unit_price, quantity, is_gift, gift_wrap, gift_message, personalization_note, line_total)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, '', ?, ?)`,
          [ins.lastInsertRowid, line.product_id, line.product_name, line.product_image, line.unit_price, line.quantity, line.personalization_note, line.line_total],
          false
        );
      }
      if (disc.discount) {
        db.run('UPDATE discounts SET used_count = used_count + 1 WHERE id = ?', [disc.discount.id], false);
      }
      return ins.lastInsertRowid;
    });

    const created = parseOrderRow(db.get('SELECT * FROM orders WHERE id = ?', [orderId]));
    res.status(201).json({ order: created, message: `Admin order ${created.order_number} placed successfully!` });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Could not place admin order.' });
  }
});

// Admin: View Customers
app.get('/api/admin/users', requireAdmin, (_req, res) => {
  const users = db.all(
    `SELECT u.id, u.name, u.email, u.contact_no, u.address, u.created_at,
            (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS orders_count
     FROM users u
     WHERE u.role = 'user'
     ORDER BY u.created_at DESC`
  );
  res.json({ users });
});

// ---------------------------------------------------------------------------
// Static Frontend Serving
// ---------------------------------------------------------------------------
app.use(
  express.static(PUBLIC_DIR, {
    maxAge: process.env.NODE_ENV === 'production' ? '7d' : 0,
    etag: true,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  })
);

app.use('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use((err, _req, res, _next) => {
  console.error('[Server Error]', err);
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

// ---------------------------------------------------------------------------
// Start Server
// ---------------------------------------------------------------------------
db.initDatabase()
  .then(() => {
    const server = app.listen(PORT, '0.0.0.0', () => {
      console.log(`SoraShilp Handicrafts E-Commerce running at http://localhost:${PORT}`);
      console.log(`SQLite database: ${db.DB_PATH}`);
    });
    // Render recommends 120s timeouts on Node.js servers to prevent intermittent 502 Bad Gateway errors
    server.keepAliveTimeout = 120 * 1000;
    server.headersTimeout = 120 * 1000;

    process.on('SIGTERM', () => {
      try { db.saveDb(); } catch {}
      server.close(() => process.exit(0));
    });
  })
  .catch((err) => {
    console.error('Failed to initialize SQLite database:', err);
    process.exit(1);
  });
