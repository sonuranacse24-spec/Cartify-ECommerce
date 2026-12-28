const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { hashPasswordSha1 } = require('./auth');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const DB_PATH = path.join(DATA_DIR, 'sorashilp.db');

let db = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function saveDb() {
  if (!db) return;
  ensureDataDir();
  const data = db.export();
  const buffer = Buffer.from(data);
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, buffer);
  fs.renameSync(tmpPath, DB_PATH);
}

function normalizeParams(params) {
  if (!params) return [];
  if (Array.isArray(params)) return params;
  return [params];
}

function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(normalizeParams(params));
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    return rows;
  } finally {
    stmt.free();
  }
}

function queryGet(sql, params = []) {
  const rows = queryAll(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

function runSql(sql, params = [], persist = true) {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(normalizeParams(params));
    stmt.step();
  } finally {
    stmt.free();
  }
  const lastIdRow = queryGet('SELECT last_insert_rowid() AS id');
  const changesRow = queryGet('SELECT changes() AS changes');
  if (persist) saveDb();
  return {
    lastInsertRowid: lastIdRow ? Number(lastIdRow.id) : 0,
    changes: changesRow ? Number(changesRow.changes) : 0,
  };
}

function execSql(sql, persist = true) {
  db.exec(sql);
  if (persist) saveDb();
}

function withTransaction(fn) {
  db.exec('BEGIN TRANSACTION');
  try {
    const result = fn();
    db.exec('COMMIT');
    saveDb();
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function createSchema() {
  execSql(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      contact_no TEXT NOT NULL,
      address TEXT DEFAULT '',
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS addresses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      label TEXT NOT NULL DEFAULT 'Home',
      recipient_name TEXT NOT NULL,
      contact_no TEXT NOT NULL,
      line1 TEXT NOT NULL,
      line2 TEXT DEFAULT '',
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      pincode TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      display_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      short_desc TEXT DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0,
      compare_price REAL,
      stock INTEGER NOT NULL DEFAULT 0,
      image_url TEXT DEFAULT '',
      artisan_name TEXT DEFAULT 'SoraShilp Artisan Guild',
      origin_region TEXT DEFAULT 'India',
      material TEXT DEFAULT 'Handcrafted Natural Material',
      dimensions TEXT DEFAULT '',
      is_featured INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      rating REAL NOT NULL DEFAULT 4.8,
      reviews_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS discounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      type TEXT NOT NULL CHECK(type IN ('percent', 'flat')),
      value REAL NOT NULL,
      min_order_amount REAL NOT NULL DEFAULT 0,
      max_discount REAL,
      usage_limit INTEGER,
      used_count INTEGER NOT NULL DEFAULT 0,
      valid_from TEXT,
      valid_until TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      is_gift INTEGER NOT NULL DEFAULT 0,
      gift_wrap INTEGER NOT NULL DEFAULT 0,
      gift_message TEXT DEFAULT '',
      personalization_note TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wishlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, product_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      user_id INTEGER,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      shipping_address_json TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      discount_code TEXT DEFAULT '',
      discount_amount REAL NOT NULL DEFAULT 0,
      gift_wrap_fee REAL NOT NULL DEFAULT 0,
      shipping_fee REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'COD',
      payment_status TEXT NOT NULL DEFAULT 'Pending',
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Confirmed', 'Packed', 'Shipped', 'Delivered', 'Cancelled')),
      order_gift_note TEXT DEFAULT '',
      cancel_reason TEXT DEFAULT '',
      cancelled_by TEXT DEFAULT '',
      placed_by_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      product_image TEXT DEFAULT '',
      unit_price REAL NOT NULL,
      quantity INTEGER NOT NULL,
      is_gift INTEGER NOT NULL DEFAULT 0,
      gift_wrap INTEGER NOT NULL DEFAULT 0,
      gift_message TEXT DEFAULT '',
      personalization_note TEXT DEFAULT '',
      line_total REAL NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS admin_otps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      otp_code TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS blogs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      excerpt TEXT NOT NULL,
      content_html TEXT NOT NULL,
      cover_image TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT 'SoraShilp Engineering Team',
      category TEXT NOT NULL DEFAULT 'Engineering',
      meta_title TEXT NOT NULL,
      meta_description TEXT NOT NULL,
      meta_keywords TEXT NOT NULL,
      reading_time TEXT NOT NULL DEFAULT '6 min read',
      published_at TEXT NOT NULL DEFAULT (datetime('now')),
      is_published INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
    CREATE INDEX IF NOT EXISTS idx_products_slug ON products(slug);
    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
    CREATE INDEX IF NOT EXISTS idx_cart_user ON cart_items(user_id);
    CREATE INDEX IF NOT EXISTS idx_addresses_user ON addresses(user_id);
    CREATE INDEX IF NOT EXISTS idx_blogs_slug ON blogs(slug);
  `, false);
}

function seedAdminAndData() {
  const adminEmail = (process.env.ADMIN_EMAIL || 'sonurana1233.2006@gmail.com').toLowerCase().trim();
  const adminPassword = process.env.ADMIN_PASSWORD || 'Rana@2006';
  const adminPassHash = hashPasswordSha1(adminPassword);

  const existingAdmin = queryGet('SELECT id FROM users WHERE LOWER(email) = ?', [adminEmail]);
  if (!existingAdmin) {
    runSql(
      `INSERT INTO users (name, email, contact_no, address, password_hash, role)
       VALUES (?, ?, ?, ?, ?, 'admin')`,
      ['Sonu Rana (Admin)', adminEmail, '9876543210', 'SoraShilp HQ, Jaipur, Rajasthan', adminPassHash],
      false
    );
  }

  // Seed categories if empty
  const catCount = queryGet('SELECT COUNT(*) AS cnt FROM categories').cnt;
  if (catCount === 0) {
    const categories = [
      ['Pottery & Ceramics', 'pottery-ceramics', 'Wheel-thrown terracotta vases, clay cookware, and glazed stoneware mugs.', '/images/prod-terracotta.jpg', 1],
      ['Brass & Metalwork', 'brass-metalwork', 'Heirloom sand-cast brass diyas, bowls, and hammered home accents.', '/images/prod-brass.jpg', 2],
      ['Handloom Textiles', 'handloom-textiles', 'Block-printed table runners, indigo cotton weaves, and artisan throws.', '/images/prod-textile.jpg', 3],
      ['Woodcraft & Carvings', 'woodcraft-carvings', 'Sheesham & rosewood keepsake boxes adorned with brass inlay.', '/images/prod-wood.jpg', 4],
      ['Eco Jute & Basketry', 'eco-jute-basketry', 'Hand-braided sustainable golden jute baskets and woven organizers.', '/images/prod-jute.jpg', 5],
      ['Folk Art & Paintings', 'folk-art-paintings', 'Authentic framed Madhubani and tribal folk illustrations on handmade paper.', '/images/prod-madhubani.jpg', 6],
      ['Artisan Candles', 'artisan-candles', 'Small-batch soy wax candles poured into reusable hammered brass vessels.', '/images/prod-candle.jpg', 7],
    ];
    for (const c of categories) {
      runSql(
        'INSERT INTO categories (name, slug, description, image_url, display_order) VALUES (?, ?, ?, ?, ?)',
        c,
        false
      );
    }
  }

  // Seed products if empty
  const prodCount = queryGet('SELECT COUNT(*) AS cnt FROM products').cnt;
  if (prodCount === 0) {
    const getCatId = (slug) => {
      const row = queryGet('SELECT id FROM categories WHERE slug = ?', [slug]);
      return row ? row.id : null;
    };

    const products = [
      {
        category_id: getCatId('pottery-ceramics'),
        name: 'Carved Terracotta Heritage Vase',
        slug: 'carved-terracotta-heritage-vase',
        short_desc: 'Hand-thrown red clay vase with delicate geometric relief motifs.',
        description: 'Shaped slowly on a traditional kick-wheel in Pokhran, this unglazed terracotta vase blends warm earthen tones with hand-incised geometric banding. Sealed lightly inside so it styles seamlessly with dried botanicals or fresh seasonal stems.',
        price: 1299,
        compare_price: 1699,
        stock: 24,
        image_url: '/images/prod-terracotta.jpg',
        artisan_name: 'Ramesh Prajapati',
        origin_region: 'Pokhran, Rajasthan',
        material: 'Natural Riverbank Terracotta Clay',
        dimensions: '24 cm H × 14 cm W',
        is_featured: 1,
        rating: 4.9,
        reviews_count: 68,
      },
      {
        category_id: getCatId('brass-metalwork'),
        name: 'Peacock Brass Temple Diya',
        slug: 'peacock-brass-temple-diya',
        short_desc: 'Solid sand-cast brass oil lamp finished with a warm antique patina.',
        description: 'Forged in small batches by fifth-generation metalworkers in Moradabad, this sculpted peacock diya anchors festive rituals and serene evening corners. Naturally heavy-weighted base ensures steady burning with cotton wicks and pure ghee or sesame oil.',
        price: 1850,
        compare_price: 2300,
        stock: 18,
        image_url: '/images/prod-brass.jpg',
        artisan_name: 'Vikram Kashyap',
        origin_region: 'Moradabad, Uttar Pradesh',
        material: '100% Solid Sand-Cast Brass',
        dimensions: '16 cm H × 11 cm W',
        is_featured: 1,
        rating: 4.9,
        reviews_count: 92,
      },
      {
        category_id: getCatId('handloom-textiles'),
        name: 'Indigo Block-Print Table Runner',
        slug: 'indigo-block-print-table-runner',
        short_desc: 'Hand-loomed cotton table runner stamped with botanical indigo motifs.',
        description: 'Crafted from breathable unbleached cotton and hand-stamped using hand-carved teakwood blocks in Bagru. Dyed in natural indigo vats and finished with twisted cotton tassels for an understated heirloom centerpiece.',
        price: 949,
        compare_price: 1299,
        stock: 35,
        image_url: '/images/prod-textile.jpg',
        artisan_name: 'Meera Devi & Guild',
        origin_region: 'Bagru, Rajasthan',
        material: '100% Handloom Cotton, Natural Indigo Dye',
        dimensions: '180 cm × 36 cm',
        is_featured: 1,
        rating: 4.8,
        reviews_count: 54,
      },
      {
        category_id: getCatId('woodcraft-carvings'),
        name: 'Rosewood Brass-Inlay Jewelry Box',
        slug: 'rosewood-brass-inlay-jewelry-box',
        short_desc: 'Hand-carved sheesham keepsake box lined with plush velvet compartments.',
        description: 'Masterfully carved from seasoned Indian rosewood (sheesham) with ultra-fine floral brass wire inlay across the lid. Opens smoothly on concealed brass hinges to reveal a velvet-lined sanctuary for heirlooms, rings, and keepsakes.',
        price: 2499,
        compare_price: 3199,
        stock: 14,
        image_url: '/images/prod-wood.jpg',
        artisan_name: 'Farooq Siddiqui',
        origin_region: 'Saharanpur, Uttar Pradesh',
        material: 'Seasoned Rosewood & Brass Wire Inlay',
        dimensions: '20 cm × 13 cm × 8 cm',
        is_featured: 1,
        rating: 5.0,
        reviews_count: 41,
      },
      {
        category_id: getCatId('pottery-ceramics'),
        name: 'Speckled Stoneware Mug Duo',
        slug: 'speckled-stoneware-mug-duo',
        short_desc: 'Set of two wheel-thrown ceramic coffee mugs with organic clay glaze.',
        description: 'High-fired stoneware mugs featuring a soothing cream-and-toasted-clay mineral speckle. Thoughtfully balanced ergonomic handles keep your morning pour-over or spiced chai comforting from first sip to last. Microwave and dishwasher safe.',
        price: 1149,
        compare_price: 1450,
        stock: 40,
        image_url: '/images/prod-ceramic.jpg',
        artisan_name: 'Ananya Clay Studio',
        origin_region: 'Khurja, Uttar Pradesh',
        material: 'Lead-Free High-Fired Stoneware',
        dimensions: '320 ml each',
        is_featured: 1,
        rating: 4.8,
        reviews_count: 77,
      },
      {
        category_id: getCatId('eco-jute-basketry'),
        name: 'Golden Braided Jute Basket',
        slug: 'golden-braided-jute-basket',
        short_desc: 'Sturdy hand-coiled eco basket with woven ivory cotton accent band.',
        description: 'Woven by women-led rural cooperatives in West Bengal from sustainably harvested golden jute fiber. Built with firm braided sidewalls that hold throws, planters, magazines, or nursery essentials cleanly while warming up modern interiors.',
        price: 799,
        compare_price: 1099,
        stock: 45,
        image_url: '/images/prod-jute.jpg',
        artisan_name: 'Shanti Cooperative',
        origin_region: 'Bankura, West Bengal',
        material: '100% Organic Jute & Cotton Rope',
        dimensions: '30 cm Ø × 28 cm H',
        is_featured: 0,
        rating: 4.7,
        reviews_count: 39,
      },
      {
        category_id: getCatId('folk-art-paintings'),
        name: 'Madhubani Peacock & Lotus Frame',
        slug: 'madhubani-peacock-lotus-frame',
        short_desc: 'Original Mithila folk artwork painted in natural pigments on handmade paper.',
        description: 'An authentic, one-of-a-kind hand-painted Madhubani composition symbolizing harmony and prosperity. Executed with fine bamboo nibs and earth pigments in terracotta, mustard, and indigo, delivered ready to hang in a natural solid-wood frame.',
        price: 2799,
        compare_price: 3499,
        stock: 9,
        image_url: '/images/prod-madhubani.jpg',
        artisan_name: 'Kavita Kumari',
        origin_region: 'Madhubani, Bihar',
        material: 'Handmade Cotton Paper & Natural Pigments',
        dimensions: '40 cm × 50 cm (Framed)',
        is_featured: 1,
        rating: 4.9,
        reviews_count: 28,
      },
      {
        category_id: getCatId('artisan-candles'),
        name: 'Marigold & Sandalwood Brass Candle',
        slug: 'marigold-sandalwood-brass-candle',
        short_desc: 'Hand-poured soy wax candle nestled in a hammered artisan brass vessel.',
        description: 'Blended with pure Mysore sandalwood, warm amber resin, and sun-dried marigold essential oils. Poured into a reusable hand-hammered brass urli vessel with a lead-free cotton wick for 45+ hours of slow, clean botanical fragrance.',
        price: 899,
        compare_price: 1199,
        stock: 50,
        image_url: '/images/prod-candle.jpg',
        artisan_name: 'Noor Atelier',
        origin_region: 'Kannauj, Uttar Pradesh',
        material: '100% Soy Wax, Essential Oils, Hammered Brass',
        dimensions: '260 g net wax (45 hr burn)',
        is_featured: 1,
        rating: 4.9,
        reviews_count: 63,
      },
    ];

    for (const p of products) {
      runSql(
        `INSERT INTO products
         (category_id, name, slug, short_desc, description, price, compare_price, stock, image_url, artisan_name, origin_region, material, dimensions, is_featured, rating, reviews_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          p.category_id, p.name, p.slug, p.short_desc, p.description, p.price, p.compare_price,
          p.stock, p.image_url, p.artisan_name, p.origin_region, p.material, p.dimensions,
          p.is_featured, p.rating, p.reviews_count,
        ],
        false
      );
    }
  }

  // Seed discounts if empty
  const discCount = queryGet('SELECT COUNT(*) AS cnt FROM discounts').cnt;
  if (discCount === 0) {
    const discounts = [
      ['CRAFT15', '15% off on all handcrafted treasures above ₹999', 'percent', 15, 999, 750, 200, '2026-01-01', '2027-12-31', 1],
      ['WELCOME200', 'Flat ₹200 off your first local goods order', 'flat', 200, 799, 200, 500, '2026-01-01', '2027-12-31', 1],
      ['FESTIVE25', '25% festive artisan discount (max ₹1,000)', 'percent', 25, 2499, 1000, 100, '2026-01-01', '2027-12-31', 1],
    ];
    for (const d of discounts) {
      runSql(
        `INSERT INTO discounts (code, description, type, value, min_order_amount, max_discount, usage_limit, valid_from, valid_until, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        d,
        false
      );
    }
  }

  // Seed 3 technical blogs with images & rich SEO metadata
  const blogCount = queryGet('SELECT COUNT(*) AS cnt FROM blogs').cnt;
  if (blogCount === 0) {
    const blogs = [
      {
        title: 'Building a Fast E-Commerce Backend with Node.js, Express, and SQLite',
        slug: 'building-fast-ecommerce-backend-nodejs-sqlite',
        excerpt: 'A practical engineering guide to designing ACID-safe shopping carts, atomic inventory deductions, and zero-ops SQLite persistence for modern local-goods marketplaces.',
        cover_image: '/images/blog-ecommerce-arch.jpg',
        author: 'SoraShilp Engineering Team',
        category: 'Backend Architecture',
        meta_title: 'Node.js & SQLite E-Commerce Architecture Guide | SoraShilp Tech Blog',
        meta_description: 'Learn how to architect a scalable, zero-config e-commerce backend using Node.js, Express, and SQLite with atomic order transactions, REST APIs, and Render deployment.',
        meta_keywords: 'nodejs ecommerce backend, sqlite ecommerce database, express rest api architecture, render deployment nodejs, sorashilp engineering',
        reading_time: '7 min read',
        content_html: `
          <p>When launching a niche e-commerce platform for handicrafts and local artisan goods, teams often over-engineer their infrastructure before processing a single order. Combining <strong>Node.js</strong>, <strong>Express</strong>, and embedded <strong>SQLite</strong> delivers remarkable read latency, rock-solid ACID transactions, and effortless cloud deployment on platforms like Render.</p>

          <h2>Why SQLite Excels for Modern Storefronts</h2>
          <p>Most e-commerce workloads are heavily read-skewed: shoppers browse categories, filter crafts, inspect product specifications, and read articles far more frequently than they place orders. Because SQLite runs in-process without network round-trips to a separate database server, query execution often completes in <em>sub-millisecond</em> time.</p>
          <ul>
            <li><strong>Zero Network Latency:</strong> Eliminates TCP/TLS handshakes between the Express API and database layer.</li>
            <li><strong>ACID Transactions:</strong> Ensures cart checkout, discount redemption, and stock reduction succeed or roll back together.</li>
            <li><strong>Portable Backups:</strong> Your entire catalog, customer orders, and blog library reside in a single inspectable <code>sorashilp.db</code> file.</li>
            <li><strong>Cloud-Ready Persistence:</strong> Mount a persistent disk via <code>DATA_DIR</code> on Render to keep data intact across deploys.</li>
          </ul>

          <h2>Designing Atomic Order & Stock Transactions</h2>
          <p>The most critical path in any e-commerce API is order creation. Two shoppers might attempt to purchase the last handcrafted Madhubani painting simultaneously. Wrapping validation, stock deduction, coupon counting, and order insertion inside a single database transaction prevents overselling:</p>
          <pre><code>function createOrderAtomically(db, payload) {
  return db.transaction(() =&gt; {
    for (const item of payload.items) {
      const product = db.get('SELECT id, stock, price FROM products WHERE id = ?', [item.productId]);
      if (!product || product.stock &lt; item.quantity) {
        throw new Error('Insufficient stock for ' + item.productName);
      }
      db.run('UPDATE products SET stock = stock - ? WHERE id = ?', [item.quantity, item.productId]);
    }

    const orderId = db.run(
      'INSERT INTO orders (order_number, total, status) VALUES (?, ?, ?)',
      [payload.orderNumber, payload.total, 'Confirmed']
    ).lastInsertRowid;

    return orderId;
  });
}</code></pre>

          <h2>Self-Service Cancellation & Stock Restoration</h2>
          <p>A great customer experience lets buyers cancel eligible orders (such as <code>Pending</code> or <code>Confirmed</code>) before dispatch. Inside the cancellation endpoint, verify ownership, flip the order status to <code>Cancelled</code>, record the cancellation reason, and restore every line item's quantity back to the <code>products</code> table atomically.</p>

          <blockquote>"Simplicity scales surprisingly far. Start with clean indexes, parameterized SQL, and atomic writes — optimize distributed bottlenecks only when real traffic demands it."</blockquote>

          <h2>Schema Indexing Checklist</h2>
          <table>
            <thead>
              <tr>
                <th>Table</th>
                <th>Indexed Column</th>
                <th>Query Benefit</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><code>products</code></td>
                <td><code>category_id, slug</code></td>
                <td>Instant category filtering and SEO product URL lookups</td>
              </tr>
              <tr>
                <td><code>orders</code></td>
                <td><code>user_id</code></td>
                <td>Fast order history dashboards for returning customers</td>
              </tr>
              <tr>
                <td><code>cart_items</code></td>
                <td><code>user_id</code></td>
                <td>Low-latency cart drawer syncing across pages</td>
              </tr>
              <tr>
                <td><code>blogs</code></td>
                <td><code>slug</code></td>
                <td>Sub-millisecond article rendering and sitemap generation</td>
              </tr>
            </tbody>
          </table>

          <p>By pairing a compiled Tailwind CSS frontend with a lean Node.js + SQLite API, SoraShilp keeps cold-start times low, hosting costs predictable, and developer iteration remarkably fast.</p>
        `,
      },
      {
        title: 'Technical SEO & Core Web Vitals: How E-Commerce Sites Rank on Google and Bing',
        slug: 'technical-seo-core-web-vitals-google-bing-ranking',
        excerpt: 'From JSON-LD Product schemas and dynamic XML sitemaps to LCP optimization and semantic HTML5 — everything an e-commerce store needs for fast organic indexing.',
        cover_image: '/images/blog-seo-vitals.jpg',
        author: 'SoraShilp Growth Engineering',
        category: 'Technical SEO',
        meta_title: 'Technical SEO & Core Web Vitals for E-Commerce | SoraShilp Blog',
        meta_description: 'Master technical SEO for Google Search and Bing with JSON-LD Product markup, dynamic XML sitemaps, meta tags, semantic HTML5, and Core Web Vitals tuning.',
        meta_keywords: 'technical seo ecommerce, google bing ranking guide, core web vitals optimization, json-ld product schema, dynamic xml sitemap nodejs',
        reading_time: '6 min read',
        content_html: `
          <p>Shipping great products is only half the battle—customers need to discover them organically on <strong>Google Search</strong> and <strong>Bing</strong>. While no site can guarantee a specific ranking position overnight, executing clean technical SEO gives search engine crawlers everything they need to index and surface your store rapidly.</p>

          <h2>1. On-Page Meta Architecture</h2>
          <p>Every distinct URL on your storefront should broadcast a unique, intent-aligned metadata block inside <code>&lt;head&gt;</code>:</p>
          <ul>
            <li><strong>Meta Title (50–60 chars):</strong> Place primary product or topic keywords first, followed by the brand name (e.g., <em>Handcrafted Terracotta & Brass Goods | SoraShilp</em>).</li>
            <li><strong>Meta Description (140–160 chars):</strong> Write a crisp value proposition that boosts click-through rate (CTR) from search snippets.</li>
            <li><strong>Canonical URL:</strong> Prevents duplicate content penalties when URLs contain query parameters like <code>?sort=price_asc</code>.</li>
            <li><strong>Open Graph & Twitter Cards:</strong> Produce rich preview cards whenever shoppers share product links or blog guides.</li>
          </ul>

          <h2>2. Structured Data (JSON-LD) for Rich Results</h2>
          <p>Both Google and Bing reward structured schema markup with star ratings, price chips, and availability indicators right inside the search results page. Inject dynamic JSON-LD on product and blog pages:</p>
          <pre><code>{
  "@context": "https://schema.org",
  "@type": "Product",
  "name": "Carved Terracotta Heritage Vase",
  "brand": { "@type": "Brand", "name": "SoraShilp" },
  "offers": {
    "@type": "Offer",
    "priceCurrency": "INR",
    "price": "1299",
    "availability": "https://schema.org/InStock"
  }
}</code></pre>

          <h2>3. Dynamic Sitemaps & Crawler Directives</h2>
          <p>Hardcoded sitemaps go stale the moment an admin adds a new craft or publishes a guide. Serving <code>/sitemap.xml</code> directly from Node.js queries your active products and blog posts in real time, paired with a clean <code>robots.txt</code> file that blocks private portals like <code>/admin.html</code> and <code>/api/</code> endpoints from polluting search indexes.</p>

          <h2>4. Core Web Vitals Optimization Targets</h2>
          <table>
            <thead>
              <tr>
                <th>Metric</th>
                <th>What It Measures</th>
                <th>Target Threshold</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>LCP</strong> (Largest Contentful Paint)</td>
                <td>Hero image & main content load speed</td>
                <td>Under 2.5 seconds</td>
              </tr>
              <tr>
                <td><strong>INP</strong> (Interaction to Next Paint)</td>
                <td>Click & filter responsiveness</td>
                <td>Under 200 ms</td>
              </tr>
              <tr>
                <td><strong>CLS</strong> (Cumulative Layout Shift)</td>
                <td>Visual stability during render</td>
                <td>Under 0.10</td>
              </tr>
            </tbody>
          </table>

          <blockquote>"Publishing helpful, original technical and craft-care blogs compounds your domain authority—long-tail articles pull in steady organic traffic that feeds back into your product catalog."</blockquote>

          <p><strong>Launch Checklist:</strong> Immediately after deploying to Render with a custom domain, verify ownership inside <em>Google Search Console</em> and <em>Bing Webmaster Tools</em>, submit <code>/sitemap.xml</code>, and enable HTTP compression (Gzip/Brotli) plus long-lived static asset caching.</p>
        `,
      },
      {
        title: 'Securing Admin Consoles with OTP Verification, RBAC, and Signed Sessions',
        slug: 'securing-admin-consoles-otp-verification-rbac-sessions',
        excerpt: 'A deep dive into multi-step admin login flows using time-limited 6-digit OTP codes, HMAC-signed HTTP-only session cookies, and strict server-side validation.',
        cover_image: '/images/blog-web-security.jpg',
        author: 'SoraShilp Security Engineering',
        category: 'Web Security',
        meta_title: 'Admin OTP Verification & Web Security Guide | SoraShilp Blog',
        meta_description: 'Implement multi-step OTP verification, role-based access control (RBAC), HMAC-signed cookies, and strict input sanitization for Node.js e-commerce admin panels.',
        meta_keywords: 'otp verification nodejs, admin panel security, hmac signed cookies, rbac express middleware, ecommerce security best practices',
        reading_time: '8 min read',
        content_html: `
          <p>Storefront admin consoles hold the keys to your entire business: product pricing, active discount codes, customer addresses, and order fulfillment workflows. Relying on a single static password is no longer sufficient—adding <strong>one-time password (OTP) verification</strong> dramatically lowers the risk of unauthorized access.</p>

          <h2>How a Two-Step OTP Login Flow Works</h2>
          <ol>
            <li><strong>Primary Credential Check:</strong> The admin submits email and password. The server verifies credentials against the stored hash using constant-time comparison (<code>crypto.timingSafeEqual</code>) to mitigate timing side-channel attacks.</li>
            <li><strong>Cryptographic OTP Generation:</strong> Upon match, the backend generates a random 6-digit code via <code>crypto.randomInt(100000, 1000000)</code>—never <code>Math.random()</code>—and stores it in SQLite with a 5-minute expiry timestamp.</li>
            <li><strong>Out-of-Band Delivery:</strong> The code is dispatched via SMTP (e.g., Nodemailer) to the registered administrator email address.</li>
            <li><strong>Attempt Limiting & Single-Use Enforcement:</strong> After 5 failed guesses, the OTP is invalidated automatically. Once verified, <code>used = 1</code> ensures it cannot be replayed.</li>
          </ol>

          <h2>Issuing HMAC-Signed HTTP-Only Cookies</h2>
          <p>Avoid storing admin tokens solely in client-accessible JavaScript where XSS bugs could exfiltrate them. Instead, issue a signed token inside an <code>HttpOnly; SameSite=Lax</code> cookie alongside strict role checks on every admin endpoint:</p>
          <pre><code>function requireAdmin(req, res, next) {
  const token = req.cookies.sorashilp_session;
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator access required.' });
  }
  req.user = payload;
  next();
}</code></pre>

          <h2>Input Validation & Password Hashing Evolution</h2>
          <p>Client-side HTML attributes such as <code>maxlength="10"</code> and <code>required</code> improve usability, but real security always happens on the server:</p>
          <ul>
            <li><strong>Strict Parameterized SQL:</strong> Every database query binds values using <code>?</code> placeholders to completely prevent SQL injection.</li>
            <li><strong>Phone & Email Normalization:</strong> Reject malformed emails and enforce 10-digit numeric contact numbers server-side before saving addresses or user profiles.</li>
            <li><strong>Hashing Upgrade Path:</strong> While legacy academic specs sometimes specify <code>SHA-1</code>, real-world production stores should always migrate to salted memory-hard algorithms such as <strong>Argon2id</strong> or <strong>bcrypt</strong> to defeat rainbow-table and GPU brute-force attacks.</li>
          </ul>

          <blockquote>"Defense in depth means no single mistake breaks your store: pair OTP verification, HTTP-only signed sessions, strict RBAC middleware, and Helmet security headers."</blockquote>

          <p>Combined with HTTPS enforcement on Render and automated attempt rate limiting, this layered security architecture protects both your artisans and your shoppers with minimal complexity.</p>
        `,
      },
    ];

    for (const b of blogs) {
      runSql(
        `INSERT INTO blogs
         (title, slug, excerpt, content_html, cover_image, author, category, meta_title, meta_description, meta_keywords, reading_time)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          b.title, b.slug, b.excerpt, b.content_html, b.cover_image, b.author, b.category,
          b.meta_title, b.meta_description, b.meta_keywords, b.reading_time,
        ],
        false
      );
    }
  }

  // Seed one sample customer & order so admin dashboard looks alive immediately
  const sampleEmail = 'aarav.mehta@example.com';
  let sampleUser = queryGet('SELECT id FROM users WHERE email = ?', [sampleEmail]);
  if (!sampleUser) {
    const res = runSql(
      `INSERT INTO users (name, email, contact_no, address, password_hash, role)
       VALUES (?, ?, ?, ?, ?, 'user')`,
      ['Aarav Mehta', sampleEmail, '9820112233', '42 Palm Grove, Indiranagar, Bengaluru, Karnataka - 560038', hashPasswordSha1('Demo@1234')],
      false
    );
    const uid = res.lastInsertRowid;
    runSql(
      `INSERT INTO addresses (user_id, label, recipient_name, contact_no, line1, line2, city, state, pincode, is_default)
       VALUES (?, 'Home', 'Aarav Mehta', '9820112233', '42 Palm Grove, 12th Main', 'Indiranagar', 'Bengaluru', 'Karnataka', '560038', 1)`,
      [uid],
      false
    );
    runSql(
      `INSERT INTO addresses (user_id, label, recipient_name, contact_no, line1, line2, city, state, pincode, is_default)
       VALUES (?, 'Studio', 'Aarav Mehta', '9820112233', '19 Craft Courtyard, MG Road', 'Near Metro Gate 2', 'Bengaluru', 'Karnataka', '560001', 0)`,
      [uid],
      false
    );

    const p1 = queryGet('SELECT id, name, image_url, price FROM products WHERE slug = ?', ['carved-terracotta-heritage-vase']);
    const p2 = queryGet('SELECT id, name, image_url, price FROM products WHERE slug = ?', ['indigo-block-print-table-runner']);
    if (p1 && p2) {
      const subtotal = p1.price + p2.price;
      const discountAmt = Math.round(subtotal * 0.15);
      const giftFee = 99;
      const total = subtotal - discountAmt + giftFee;
      const ord = runSql(
        `INSERT INTO orders
         (order_number, user_id, customer_name, customer_email, customer_phone, shipping_address_json, subtotal, discount_code, discount_amount, gift_wrap_fee, shipping_fee, total, payment_method, payment_status, status, order_gift_note)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'CRAFT15', ?, ?, 0, ?, 'UPI', 'Paid', 'Shipped', 'Happy Housewarming! Handmade with warmth.')`,
        [
          'CRT-261221-1042',
          uid,
          'Aarav Mehta',
          sampleEmail,
          '9820112233',
          JSON.stringify({
            label: 'Home',
            recipient_name: 'Aarav Mehta',
            contact_no: '9820112233',
            line1: '42 Palm Grove, 12th Main',
            line2: 'Indiranagar',
            city: 'Bengaluru',
            state: 'Karnataka',
            pincode: '560038',
          }),
          subtotal,
          discountAmt,
          giftFee,
          total,
        ],
        false
      );
      runSql(
        `INSERT INTO order_items (order_id, product_id, product_name, product_image, unit_price, quantity, is_gift, gift_wrap, gift_message, personalization_note, line_total)
         VALUES (?, ?, ?, ?, ?, 1, 1, 1, 'Enjoy this Pokhran vase!', 'Include handwritten artisan card', ?)`,
        [ord.lastInsertRowid, p1.id, p1.name, p1.image_url, p1.price, p1.price],
        false
      );
      runSql(
        `INSERT INTO order_items (order_id, product_id, product_name, product_image, unit_price, quantity, is_gift, gift_wrap, gift_message, personalization_note, line_total)
         VALUES (?, ?, ?, ?, ?, 1, 0, 0, '', '', ?)`,
        [ord.lastInsertRowid, p2.id, p2.name, p2.image_url, p2.price, p2.price],
        false
      );
    }
  }

  saveDb();
}

async function initDatabase() {
  ensureDataDir();
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }
  createSchema();
  seedAdminAndData();
  return db;
}

module.exports = {
  DATA_DIR,
  DB_PATH,
  initDatabase,
  saveDb,
  all: queryAll,
  get: queryGet,
  run: runSql,
  exec: execSql,
  transaction: withTransaction,
};
