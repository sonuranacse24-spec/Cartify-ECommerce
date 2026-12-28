/* ==========================================================================
   SoraShilp Shared Client Engine
   Theme (Light default / Dark toggle), Auth, Cart + Gift Notes, Wishlist,
   Slide-over Cart Drawer, Toasts, Reveal Animations, Navbar & Footer
   ========================================================================== */

(function () {
  const THEME_KEY = 'sorashilp_theme';
  const GUEST_CART_KEY = 'sorashilp_guest_cart';
  const TOKEN_KEY = 'sorashilp_token';

  // Apply theme IMMEDIATELY before paint to avoid flash
  const savedTheme = localStorage.getItem(THEME_KEY) || 'light';
  if (savedTheme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }

  const state = {
    user: null,
    cart: [],
    wishlistIds: new Set(),
    authReady: false,
  };

  // ---------- Helpers ----------
  const formatINR = (num) => '₹' + Number(num || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });

  const escapeHtml = (str) =>
    String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const getStoredToken = () => localStorage.getItem(TOKEN_KEY) || '';
  const setStoredToken = (token) => {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  };

  async function api(url, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    };
    const token = getStoredToken();
    if (token && !headers.Authorization) {
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers,
    });
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    if (!res.ok) {
      const err = new Error((data && data.error) || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  // ---------- Theme Toggle ----------
  function getTheme() {
    return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  }

  function toggleTheme() {
    const next = getTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.classList.toggle('dark', next === 'dark');
    localStorage.setItem(THEME_KEY, next);
    updateThemeIcons();
    toast(next === 'dark' ? 'Dark mode enabled' : 'Light mode enabled', 'info');
  }

  function updateThemeIcons() {
    const isDark = getTheme() === 'dark';
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
      btn.setAttribute('title', isDark ? 'Switch to light mode' : 'Switch to dark mode');
      btn.innerHTML = isDark
        ? `<svg class="w-5 h-5 text-amber-400" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 3v1m0 16v1m8.66-9h-1M4.34 12h-1m15.07-6.07-.71.71M6.34 17.66l-.71.71m12.02 0-.71-.71M6.34 6.34l-.71-.71M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z"/></svg>`
        : `<svg class="w-5 h-5 text-stone-700" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/></svg>`;
    });
  }

  // ---------- Toast Notifications ----------
  function ensureToastContainer() {
    let el = document.getElementById('sorashilp-toasts');
    if (!el) {
      el = document.createElement('div');
      el.id = 'sorashilp-toasts';
      el.className = 'fixed bottom-5 right-5 z-[100] flex flex-col gap-2.5 max-w-sm w-[calc(100%-2.5rem)] pointer-events-none';
      document.body.appendChild(el);
    }
    return el;
  }

  function toast(message, type = 'success') {
    const container = ensureToastContainer();
    const palette = {
      success: 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-950 border-stone-800 dark:border-stone-200',
      error: 'bg-red-700 text-white border-red-600',
      info: 'bg-clay-700 dark:bg-amber-500 text-white dark:text-stone-950 border-clay-600 dark:border-amber-400',
    };
    const icons = {
      success: `<svg class="w-4 h-4 shrink-0 text-emerald-400 dark:text-emerald-600" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="m5 13 4 4L19 7"/></svg>`,
      error: `<svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/></svg>`,
      info: `<svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M13 16h-1v-4h-1m1-4h.01M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z"/></svg>`,
    };
    const item = document.createElement('div');
    item.className = `pointer-events-auto flex items-center gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium shadow-xl animate-pop-in ${palette[type] || palette.success}`;
    item.innerHTML = `${icons[type] || icons.success}<span>${escapeHtml(message)}</span>`;
    container.appendChild(item);
    setTimeout(() => {
      item.style.opacity = '0';
      item.style.transform = 'translateY(8px)';
      item.style.transition = 'all 0.25s ease';
      setTimeout(() => item.remove(), 260);
    }, 3200);
  }

  // ---------- Guest Cart Persistence ----------
  function readGuestCart() {
    try {
      return JSON.parse(localStorage.getItem(GUEST_CART_KEY) || '[]');
    } catch {
      return [];
    }
  }
  function writeGuestCart(items) {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify(items));
  }

  // ---------- Auth & Initial Sync ----------
  async function loadSession() {
    try {
      const data = await api('/api/auth/me');
      state.user = data.user || null;
      if (state.user) {
        // Sync any guest cart items into DB cart on sign-in
        const guest = readGuestCart();
        if (guest.length > 0 && state.user.role === 'user') {
          try {
            const syncRes = await api('/api/cart/sync', {
              method: 'POST',
              body: JSON.stringify({ items: guest }),
            });
            state.cart = syncRes.items || [];
            writeGuestCart([]);
          } catch {
            // ignore sync error
          }
        } else {
          await refreshCart();
        }
        await refreshWishlist();
      } else {
        state.cart = readGuestCart();
        state.wishlistIds = new Set();
      }
    } catch {
      state.user = null;
      state.cart = readGuestCart();
    }
    state.authReady = true;
    updateHeaderUI();
    renderCartDrawer();
    document.dispatchEvent(new CustomEvent('sorashilp:ready', { detail: { user: state.user } }));
  }

  async function refreshCart() {
    if (state.user) {
      const data = await api('/api/cart');
      state.cart = data.items || [];
    } else {
      state.cart = readGuestCart();
    }
    updateHeaderUI();
    renderCartDrawer();
    document.dispatchEvent(new CustomEvent('sorashilp:cart-updated', { detail: { items: state.cart } }));
  }

  async function refreshWishlist() {
    if (!state.user) {
      state.wishlistIds = new Set();
      return;
    }
    try {
      const data = await api('/api/wishlist');
      state.wishlistIds = new Set(data.productIds || []);
    } catch {
      state.wishlistIds = new Set();
    }
    document.dispatchEvent(new CustomEvent('sorashilp:wishlist-updated', { detail: { ids: state.wishlistIds } }));
  }

  async function addToCart(product, opts = {}) {
    const quantity = Math.max(1, Number(opts.quantity || 1));
    const is_gift = opts.is_gift ? 1 : 0;
    const gift_wrap = opts.gift_wrap ? 1 : 0;
    const gift_message = String(opts.gift_message || '').trim();
    const personalization_note = String(opts.personalization_note || '').trim();

    if (state.user) {
      const res = await api('/api/cart', {
        method: 'POST',
        body: JSON.stringify({
          product_id: product.id,
          quantity,
          is_gift,
          gift_wrap,
          gift_message,
          personalization_note,
        }),
      });
      state.cart = res.items || [];
    } else {
      const items = readGuestCart();
      const idx = items.findIndex((i) => Number(i.product_id) === Number(product.id));
      if (idx >= 0) {
        items[idx].quantity = Math.min(product.stock || 20, items[idx].quantity + quantity);
        if (opts.is_gift !== undefined) items[idx].is_gift = is_gift;
        if (opts.gift_wrap !== undefined) items[idx].gift_wrap = gift_wrap;
        if (opts.gift_message !== undefined) items[idx].gift_message = gift_message;
        if (opts.personalization_note !== undefined) items[idx].personalization_note = personalization_note;
      } else {
        items.push({
          id: `guest-${product.id}`,
          product_id: product.id,
          name: product.name,
          slug: product.slug,
          price: product.price,
          compare_price: product.compare_price,
          stock: product.stock || 20,
          image_url: product.image_url,
          artisan_name: product.artisan_name || '',
          quantity,
          is_gift,
          gift_wrap,
          gift_message,
          personalization_note,
        });
      }
      writeGuestCart(items);
      state.cart = items;
    }

    updateHeaderUI();
    renderCartDrawer();
    document.dispatchEvent(new CustomEvent('sorashilp:cart-updated', { detail: { items: state.cart } }));
    toast(`Added "${product.name}" to your bag`);
    if (opts.openDrawer !== false) openCartDrawer();
  }

  async function updateCartItem(itemId, updates) {
    if (state.user) {
      const res = await api(`/api/cart/${itemId}`, {
        method: 'PUT',
        body: JSON.stringify(updates),
      });
      state.cart = res.items || [];
    } else {
      const items = readGuestCart();
      const idx = items.findIndex((i) => String(i.id) === String(itemId));
      if (idx >= 0) {
        items[idx] = { ...items[idx], ...updates };
        if (items[idx].quantity < 1) items.splice(idx, 1);
      }
      writeGuestCart(items);
      state.cart = items;
    }
    updateHeaderUI();
    renderCartDrawer();
    document.dispatchEvent(new CustomEvent('sorashilp:cart-updated', { detail: { items: state.cart } }));
  }

  async function removeCartItem(itemId) {
    if (state.user) {
      const res = await api(`/api/cart/${itemId}`, { method: 'DELETE' });
      state.cart = res.items || [];
    } else {
      const items = readGuestCart().filter((i) => String(i.id) !== String(itemId));
      writeGuestCart(items);
      state.cart = items;
    }
    updateHeaderUI();
    renderCartDrawer();
    document.dispatchEvent(new CustomEvent('sorashilp:cart-updated', { detail: { items: state.cart } }));
    toast('Item removed from bag', 'info');
  }

  async function toggleWishlist(productId, buttonEl) {
    if (!state.user) {
      toast('Sign in to save crafts to your Wishlist', 'info');
      setTimeout(() => {
        window.location.href = `/account.html?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`;
      }, 650);
      return false;
    }
    try {
      const res = await api('/api/wishlist/toggle', {
        method: 'POST',
        body: JSON.stringify({ product_id: productId }),
      });
      state.wishlistIds = new Set(res.productIds || []);
      updateHeaderUI();
      if (buttonEl) {
        buttonEl.classList.remove('heart-pop');
        void buttonEl.offsetWidth;
        buttonEl.classList.add('heart-pop');
      }
      toast(res.message, res.saved ? 'success' : 'info');
      document.dispatchEvent(new CustomEvent('sorashilp:wishlist-updated', { detail: { ids: state.wishlistIds } }));
      return res.saved;
    } catch (err) {
      toast(err.message, 'error');
      return false;
    }
  }

  async function logout(redirect = '/') {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setStoredToken('');
    state.user = null;
    state.cart = readGuestCart();
    state.wishlistIds = new Set();
    toast('Signed out successfully', 'info');
    if (redirect) {
      setTimeout(() => { window.location.href = redirect; }, 350);
    } else {
      updateHeaderUI();
    }
  }

  function getCartTotals() {
    let subtotal = 0;
    let giftWrapFee = 0;
    let count = 0;
    for (const item of state.cart) {
      const qty = Number(item.quantity || 1);
      count += qty;
      subtotal += Number(item.price || 0) * qty;
      if (item.gift_wrap) giftWrapFee += 99 * qty;
    }
    const shipping = subtotal === 0 ? 0 : subtotal >= 1499 ? 0 : 79;
    return { subtotal, giftWrapFee, shipping, count, total: subtotal + giftWrapFee + shipping };
  }

  // ---------- Inject Header, Footer & Cart Drawer ----------
  function renderNavbar() {
    const mount = document.getElementById('sorashilp-navbar');
    if (!mount) return;
    const path = window.location.pathname;
    const navLink = (href, label, match) => {
      const active = match(path);
      return `<a href="${href}" class="text-sm font-medium transition-colors ${
        active
          ? 'text-clay-700 dark:text-amber-400'
          : 'text-stone-700 dark:text-stone-300 hover:text-clay-700 dark:hover:text-amber-400'
      }">${label}</a>`;
    };

    mount.innerHTML = `
      <header class="sticky top-0 z-50 glass-nav">
        <div class="bg-stone-900 dark:bg-amber-500 text-stone-100 dark:text-stone-950 text-xs font-medium py-2 px-4 text-center">
          Free shipping on handcrafted orders above ₹1,499 &nbsp;•&nbsp; Use code <span class="font-bold tracking-wider underline decoration-dotted">CRAFT15</span> for 15% off
        </div>
        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-[72px] flex items-center justify-between gap-4">
          <a href="/" class="flex items-center gap-2.5 shrink-0 group">
            <img src="/images/logo.png" alt="SoraShilp logo" class="w-9 h-9 sm:w-10 sm:h-10 brand-logo group-hover:scale-105" />
            <div class="leading-tight">
              <span class="font-serif text-xl sm:text-2xl font-bold tracking-tight text-stone-900 dark:text-white">SoraShilp</span>
              <span class="hidden sm:block text-[10px] uppercase tracking-[0.2em] text-stone-500 dark:text-stone-400">Handicrafts & Local</span>
            </div>
          </a>

          <nav class="hidden md:flex items-center gap-7" aria-label="Primary">
            ${navLink('/', 'Shop', (p) => p === '/' || p === '/index.html' || p === '/product.html')}
            ${navLink('/#categories', 'Categories', () => false)}
            ${navLink('/#artisan-story', 'Our Artisans', () => false)}
            ${navLink('/blogs.html', 'Blogs', (p) => p.includes('blog'))}
            ${navLink('/admin.html', 'Admin', (p) => p.includes('admin'))}
          </nav>

          <div class="flex items-center gap-1.5 sm:gap-2.5">
            <button type="button" data-theme-toggle class="p-2 rounded-full hover:bg-stone-200/70 dark:hover:bg-stone-800 transition" aria-label="Toggle theme"></button>

            <a href="/account.html#wishlist" class="relative p-2 rounded-full hover:bg-stone-200/70 dark:hover:bg-stone-800 transition" aria-label="Wishlist" title="Saved Crafts">
              <svg class="w-5 h-5 text-stone-700 dark:text-stone-200" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"/></svg>
              <span id="nav-wishlist-count" class="hidden absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-clay-700 dark:bg-amber-500 text-white dark:text-stone-950 text-[10px] font-bold flex items-center justify-center">0</span>
            </a>

            <button type="button" id="nav-cart-btn" class="relative p-2 rounded-full hover:bg-stone-200/70 dark:hover:bg-stone-800 transition" aria-label="Open shopping cart" title="Shopping Cart">
              <svg class="w-5 h-5 text-stone-700 dark:text-stone-200" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M15.75 10.5V6a3.75 3.75 0 1 0-7.5 0v4.5m11.356-1.993 1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 0 1-1.12-1.243l1.264-12A1.125 1.125 0 0 1 5.513 7.5h12.974c.576 0 1.059.435 1.119 1.007ZM8.625 10.5a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm7.5 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z"/></svg>
              <span id="nav-cart-count" class="hidden absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-clay-700 dark:bg-amber-500 text-white dark:text-stone-950 text-[10px] font-bold flex items-center justify-center">0</span>
            </button>

            <a href="/account.html" id="nav-account-link" class="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 hover:bg-stone-100 dark:hover:bg-stone-800 px-3.5 py-1.5 text-sm font-medium text-stone-800 dark:text-stone-100 transition">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z"/></svg>
              <span id="nav-account-label">Sign In</span>
            </a>

            <button type="button" id="mobile-menu-btn" class="md:hidden p-2 rounded-full hover:bg-stone-200/70 dark:hover:bg-stone-800 transition" aria-label="Menu">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5"/></svg>
            </button>
          </div>
        </div>

        <div id="mobile-menu" class="hidden md:hidden border-t border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-950 px-4 py-4 space-y-2.5">
          <a href="/" class="block py-2 px-3 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-900 font-medium">Shop Handicrafts</a>
          <a href="/#categories" class="block py-2 px-3 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-900 font-medium">Categories</a>
          <a href="/blogs.html" class="block py-2 px-3 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-900 font-medium">Tech Blogs</a>
          <a href="/account.html" class="block py-2 px-3 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-900 font-medium">My Account & Orders</a>
          <a href="/checkout.html" class="block py-2 px-3 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-900 font-medium">Checkout</a>
          <a href="/admin.html" class="block py-2 px-3 rounded-xl hover:bg-stone-100 dark:hover:bg-stone-900 font-medium text-clay-700 dark:text-amber-400">Admin Console (OTP)</a>
        </div>
      </header>
    `;

    mount.querySelector('#nav-cart-btn').addEventListener('click', openCartDrawer);
    mount.querySelector('#mobile-menu-btn').addEventListener('click', () => {
      mount.querySelector('#mobile-menu').classList.toggle('hidden');
    });
    mount.querySelectorAll('[data-theme-toggle]').forEach((btn) => btn.addEventListener('click', toggleTheme));
    updateThemeIcons();
  }

  function renderFooter() {
    const mount = document.getElementById('sorashilp-footer');
    if (!mount) return;
    mount.innerHTML = `
      <footer class="mt-20 border-t border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-950">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-10">
          <div class="space-y-4">
            <a href="/" class="flex items-center gap-2.5">
              <img src="/images/logo.png" alt="SoraShilp brand logo" class="w-10 h-10 brand-logo" />
              <span class="font-serif text-2xl font-bold text-stone-900 dark:text-white">SoraShilp</span>
            </a>
            <p class="text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
              Authentic handicrafts, pottery, handloom textiles, and local artisan treasures delivered straight from makers to your doorstep.
            </p>
            <div class="flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
              <span class="inline-block w-2 h-2 rounded-full bg-emerald-500"></span>
              Verified Artisan Guilds • Made in India
            </div>
          </div>

          <div>
            <h3 class="font-serif text-base font-bold text-stone-900 dark:text-white mb-4">Explore</h3>
            <ul class="space-y-2.5 text-sm text-stone-600 dark:text-stone-400">
              <li><a href="/" class="hover:text-clay-700 dark:hover:text-amber-400 transition">Shop All Crafts</a></li>
              <li><a href="/#categories" class="hover:text-clay-700 dark:hover:text-amber-400 transition">Browse Categories</a></li>
              <li><a href="/blogs.html" class="hover:text-clay-700 dark:hover:text-amber-400 transition">Technical Blogs</a></li>
              <li><a href="/checkout.html" class="hover:text-clay-700 dark:hover:text-amber-400 transition">Shopping Cart</a></li>
            </ul>
          </div>

          <div>
            <h3 class="font-serif text-base font-bold text-stone-900 dark:text-white mb-4">Customer Care</h3>
            <ul class="space-y-2.5 text-sm text-stone-600 dark:text-stone-400">
              <li><a href="/account.html#orders" class="hover:text-clay-700 dark:hover:text-amber-400 transition">Order History & Cancel</a></li>
              <li><a href="/account.html#addresses" class="hover:text-clay-700 dark:hover:text-amber-400 transition">Delivery Address Book</a></li>
              <li><a href="/account.html#wishlist" class="hover:text-clay-700 dark:hover:text-amber-400 transition">Saved Crafts / Wishlist</a></li>
              <li><a href="/admin.html" class="hover:text-clay-700 dark:hover:text-amber-400 transition">Admin Console</a></li>
            </ul>
          </div>

          <div>
            <h3 class="font-serif text-base font-bold text-stone-900 dark:text-white mb-4">Get ₹200 Off</h3>
            <p class="text-sm text-stone-600 dark:text-stone-400 mb-3">Subscribe for new artisan drops, gift guides, and engineering insights.</p>
            <form id="footer-newsletter-form" class="flex gap-2">
              <input type="email" name="email" required placeholder="you@example.com" class="input-field py-2 text-sm" />
              <button type="submit" class="btn-primary px-4 py-2 text-sm shrink-0">Join</button>
            </form>
            <p class="text-[11px] text-stone-500 mt-3">SEO Ready • <a href="/sitemap.xml" class="underline hover:text-clay-700 dark:hover:text-amber-400">Sitemap</a></p>
          </div>
        </div>
        <div class="border-t border-stone-200/80 dark:border-stone-800 py-5 px-4 text-center text-xs text-stone-500 dark:text-stone-400">
          © ${new Date().getFullYear()} SoraShilp Handicrafts & Local Goods. Handcrafted with care.
        </div>
      </footer>
    `;
    const form = mount.querySelector('#footer-newsletter-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = form.email.value.trim();
      try {
        const res = await api('/api/newsletter', { method: 'POST', body: JSON.stringify({ email }) });
        toast(res.message);
        form.reset();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  function ensureCartDrawer() {
    if (document.getElementById('sorashilp-drawer-root')) return;
    const root = document.createElement('div');
    root.id = 'sorashilp-drawer-root';
    root.className = 'fixed inset-0 z-[80] hidden';
    root.innerHTML = `
      <div id="cart-backdrop" class="drawer-backdrop absolute inset-0 bg-stone-950/50 backdrop-blur-sm opacity-0"></div>
      <aside id="cart-panel" class="drawer-panel absolute top-0 right-0 h-full w-full max-w-md bg-ivory dark:bg-stone-950 border-l border-stone-200 dark:border-stone-800 shadow-2xl flex flex-col translate-x-full">
        <div class="flex items-center justify-between px-6 py-5 border-b border-stone-200 dark:border-stone-800">
          <div>
            <h2 class="font-serif text-xl font-bold text-stone-900 dark:text-white">Your Craft Bag</h2>
            <p id="drawer-subtitle" class="text-xs text-stone-500 dark:text-stone-400">0 items selected</p>
          </div>
          <button type="button" id="cart-close-btn" class="p-2 rounded-full hover:bg-stone-200/70 dark:hover:bg-stone-800 transition" aria-label="Close cart">
            <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>
          </button>
        </div>

        <div id="drawer-free-ship" class="px-6 py-3 bg-clay-50 dark:bg-stone-900 border-b border-clay-200/60 dark:border-stone-800 text-xs font-medium text-clay-800 dark:text-amber-300"></div>

        <div id="drawer-items" class="flex-1 overflow-y-auto px-6 py-4 space-y-4"></div>

        <div class="border-t border-stone-200 dark:border-stone-800 p-6 space-y-3 bg-white dark:bg-stone-900">
          <div class="flex justify-between text-sm text-stone-600 dark:text-stone-400">
            <span>Subtotal</span><span id="drawer-subtotal" class="font-medium text-stone-900 dark:text-stone-100">₹0</span>
          </div>
          <div id="drawer-gift-row" class="hidden flex justify-between text-sm text-stone-600 dark:text-stone-400">
            <span>Gift Wrapping</span><span id="drawer-gift-fee" class="font-medium text-stone-900 dark:text-stone-100">₹0</span>
          </div>
          <div class="flex justify-between text-sm text-stone-600 dark:text-stone-400">
            <span>Shipping</span><span id="drawer-shipping" class="font-medium text-emerald-700 dark:text-emerald-400">Free</span>
          </div>
          <div class="flex justify-between text-base font-bold text-stone-900 dark:text-white pt-2 border-t border-stone-200 dark:border-stone-800">
            <span>Estimated Total</span><span id="drawer-total">₹0</span>
          </div>
          <a href="/checkout.html" class="btn-primary w-full mt-2">Proceed to Checkout</a>
          <button type="button" id="cart-continue-btn" class="w-full text-center text-xs font-medium text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 py-1">Continue Browsing Crafts</button>
        </div>
      </aside>
    `;
    document.body.appendChild(root);

    root.querySelector('#cart-backdrop').addEventListener('click', closeCartDrawer);
    root.querySelector('#cart-close-btn').addEventListener('click', closeCartDrawer);
    root.querySelector('#cart-continue-btn').addEventListener('click', closeCartDrawer);
  }

  function openCartDrawer() {
    ensureCartDrawer();
    renderCartDrawer();
    const root = document.getElementById('sorashilp-drawer-root');
    const backdrop = document.getElementById('cart-backdrop');
    const panel = document.getElementById('cart-panel');
    root.classList.remove('hidden');
    requestAnimationFrame(() => {
      backdrop.classList.remove('opacity-0');
      panel.classList.remove('translate-x-full');
    });
    document.body.style.overflow = 'hidden';
  }

  function closeCartDrawer() {
    const root = document.getElementById('sorashilp-drawer-root');
    if (!root) return;
    const backdrop = document.getElementById('cart-backdrop');
    const panel = document.getElementById('cart-panel');
    backdrop.classList.add('opacity-0');
    panel.classList.add('translate-x-full');
    setTimeout(() => {
      root.classList.add('hidden');
      document.body.style.overflow = '';
    }, 300);
  }

  function renderCartDrawer() {
    ensureCartDrawer();
    const itemsEl = document.getElementById('drawer-items');
    if (!itemsEl) return;
    const totals = getCartTotals();

    document.getElementById('drawer-subtitle').textContent = `${totals.count} item${totals.count === 1 ? '' : 's'} selected`;
    const freeShipEl = document.getElementById('drawer-free-ship');
    if (totals.subtotal >= 1499) {
      freeShipEl.innerHTML = `✨ You unlocked <strong>FREE Artisan Delivery!</strong>`;
    } else {
      const diff = 1499 - totals.subtotal;
      freeShipEl.innerHTML = `Add <strong>${formatINR(diff)}</strong> more for <strong>FREE shipping</strong>.`;
    }

    document.getElementById('drawer-subtotal').textContent = formatINR(totals.subtotal);
    const giftRow = document.getElementById('drawer-gift-row');
    if (totals.giftWrapFee > 0) {
      giftRow.classList.remove('hidden');
      document.getElementById('drawer-gift-fee').textContent = formatINR(totals.giftWrapFee);
    } else {
      giftRow.classList.add('hidden');
    }
    document.getElementById('drawer-shipping').textContent = totals.shipping === 0 ? 'Free' : formatINR(totals.shipping);
    document.getElementById('drawer-total').textContent = formatINR(totals.total);

    if (state.cart.length === 0) {
      itemsEl.innerHTML = `
        <div class="h-full flex flex-col items-center justify-center text-center py-12">
          <div class="w-16 h-16 rounded-full bg-stone-200/70 dark:bg-stone-800 flex items-center justify-center mb-4">
            <svg class="w-8 h-8 text-stone-400" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M15.75 10.5V6a3.75 3.75 0 1 0-7.5 0v4.5m11.356-1.993 1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 0 1-1.12-1.243l1.264-12A1.125 1.125 0 0 1 5.513 7.5h12.974c.576 0 1.059.435 1.119 1.007Z"/></svg>
          </div>
          <p class="font-serif text-lg font-semibold text-stone-800 dark:text-stone-200">Your bag is empty</p>
          <p class="text-sm text-stone-500 mt-1">Explore handcrafted pottery, brass & weaves.</p>
          <a href="/" class="btn-secondary mt-5 text-sm">Browse Crafts</a>
        </div>
      `;
      return;
    }

    itemsEl.innerHTML = state.cart
      .map(
        (item) => `
      <div class="flex gap-3.5 p-3 rounded-2xl bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800">
        <a href="/product.html?slug=${encodeURIComponent(item.slug || '')}" class="shrink-0">
          <img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.name)}" class="w-20 h-20 rounded-xl object-cover bg-stone-100" />
        </a>
        <div class="flex-1 min-w-0">
          <div class="flex items-start justify-between gap-2">
            <a href="/product.html?slug=${encodeURIComponent(item.slug || '')}" class="text-sm font-semibold text-stone-900 dark:text-stone-100 hover:text-clay-700 dark:hover:text-amber-400 truncate">${escapeHtml(item.name)}</a>
            <button type="button" data-remove-item="${escapeHtml(item.id)}" class="text-stone-400 hover:text-red-500 transition p-0.5" title="Remove">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>
            </button>
          </div>
          <p class="text-xs text-stone-500 dark:text-stone-400 mt-0.5">${formatINR(item.price)} each</p>
          ${item.gift_wrap ? `<span class="inline-block mt-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300">🎁 Gift Wrapped (+₹99)</span>` : ''}
          ${item.personalization_note ? `<p class="text-[11px] text-clay-700 dark:text-amber-300 mt-1 truncate">Note: ${escapeHtml(item.personalization_note)}</p>` : ''}
          <div class="flex items-center justify-between mt-2.5">
            <div class="inline-flex items-center rounded-full border border-stone-300 dark:border-stone-700 overflow-hidden">
              <button type="button" data-qty-dec="${escapeHtml(item.id)}" class="px-2.5 py-0.5 text-sm hover:bg-stone-100 dark:hover:bg-stone-800">−</button>
              <span class="px-2.5 text-xs font-semibold">${item.quantity}</span>
              <button type="button" data-qty-inc="${escapeHtml(item.id)}" class="px-2.5 py-0.5 text-sm hover:bg-stone-100 dark:hover:bg-stone-800">+</button>
            </div>
            <span class="text-sm font-bold text-stone-900 dark:text-white">${formatINR(Number(item.price) * Number(item.quantity))}</span>
          </div>
        </div>
      </div>`
      )
      .join('');

    itemsEl.querySelectorAll('[data-remove-item]').forEach((btn) =>
      btn.addEventListener('click', () => removeCartItem(btn.dataset.removeItem))
    );
    itemsEl.querySelectorAll('[data-qty-dec]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const it = state.cart.find((i) => String(i.id) === btn.dataset.qtyDec);
        if (!it) return;
        if (it.quantity <= 1) removeCartItem(it.id);
        else updateCartItem(it.id, { quantity: it.quantity - 1 });
      })
    );
    itemsEl.querySelectorAll('[data-qty-inc]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const it = state.cart.find((i) => String(i.id) === btn.dataset.qtyInc);
        if (!it) return;
        if (it.quantity >= (it.stock || 20)) {
          toast(`Only ${it.stock} left in stock`, 'info');
          return;
        }
        updateCartItem(it.id, { quantity: it.quantity + 1 });
      })
    );
  }

  function updateHeaderUI() {
    const { count } = getCartTotals();
    const cartBadge = document.getElementById('nav-cart-count');
    if (cartBadge) {
      cartBadge.textContent = count;
      cartBadge.classList.toggle('hidden', count === 0);
    }
    const wishBadge = document.getElementById('nav-wishlist-count');
    if (wishBadge) {
      const wCount = state.wishlistIds.size;
      wishBadge.textContent = wCount;
      wishBadge.classList.toggle('hidden', wCount === 0);
    }
    const acctLabel = document.getElementById('nav-account-label');
    if (acctLabel) {
      acctLabel.textContent = state.user ? state.user.name.split(' ')[0] : 'Sign In';
    }
  }

  // ---------- Scroll Reveal Animations ----------
  function initReveals() {
    const els = document.querySelectorAll('.reveal');
    if (!els.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 }
    );
    els.forEach((el) => io.observe(el));
  }

  // ---------- Shared Product Card Builder ----------
  function productCardHTML(p) {
    const saved = state.wishlistIds.has(p.id);
    const discountPct =
      p.compare_price && Number(p.compare_price) > Number(p.price)
        ? Math.round(((p.compare_price - p.price) / p.compare_price) * 100)
        : 0;
    const safeName = escapeHtml(p.name);
    const safeSlug = encodeURIComponent(p.slug);
    return `
      <article class="card group overflow-hidden flex flex-col hover:-translate-y-1 hover:shadow-xl">
        <div class="relative aspect-square overflow-hidden bg-stone-100 dark:bg-stone-800">
          <a href="/product.html?slug=${safeSlug}" class="block w-full h-full">
            <img src="${escapeHtml(p.image_url)}" alt="${safeName} handcrafted by ${escapeHtml(p.artisan_name || 'SoraShilp')}" loading="lazy"
                 class="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" />
          </a>
          <div class="absolute top-3 left-3 flex flex-col gap-1.5">
            ${discountPct > 0 ? `<span class="badge bg-clay-700 text-white shadow">${discountPct}% OFF</span>` : ''}
            ${p.stock <= 5 && p.stock > 0 ? `<span class="badge bg-amber-100 text-amber-900">Only ${p.stock} left</span>` : ''}
            ${p.stock <= 0 ? `<span class="badge bg-stone-900 text-white">Sold Out</span>` : ''}
          </div>
          <button type="button" data-wish-toggle="${p.id}" aria-label="Save to Wishlist"
                  class="absolute top-3 right-3 w-9 h-9 rounded-full bg-white/90 dark:bg-stone-900/90 backdrop-blur flex items-center justify-center shadow hover:scale-110 transition">
            <svg class="w-4 h-4 ${saved ? 'text-rose-500 fill-rose-500' : 'text-stone-700 dark:text-stone-200'}" fill="${saved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"/>
            </svg>
          </button>
        </div>
        <div class="p-4 sm:p-5 flex-1 flex flex-col">
          <div class="flex items-center justify-between gap-2 text-xs text-stone-500 dark:text-stone-400">
            <span class="truncate font-medium">${escapeHtml(p.category_name || 'Handicraft')}</span>
            <span class="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400 font-semibold shrink-0">★ ${Number(p.rating || 4.8).toFixed(1)}</span>
          </div>
          <a href="/product.html?slug=${safeSlug}" class="font-serif text-lg font-bold text-stone-900 dark:text-white mt-1.5 hover:text-clay-700 dark:hover:text-amber-400 transition line-clamp-1">${safeName}</a>
          <p class="text-xs text-stone-500 dark:text-stone-400 mt-1 line-clamp-2 flex-1">${escapeHtml(p.short_desc || '')}</p>
          <p class="text-[11px] text-stone-400 dark:text-stone-500 mt-2">By ${escapeHtml(p.artisan_name || 'SoraShilp Guild')} • ${escapeHtml(p.origin_region || 'India')}</p>
          <div class="flex items-center justify-between gap-3 mt-4 pt-3 border-t border-stone-100 dark:border-stone-800">
            <div>
              <span class="text-lg font-bold text-stone-900 dark:text-white">${formatINR(p.price)}</span>
              ${p.compare_price && Number(p.compare_price) > Number(p.price) ? `<span class="text-xs text-stone-400 line-through ml-1.5">${formatINR(p.compare_price)}</span>` : ''}
            </div>
            <button type="button" data-add-cart="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}
                    class="rounded-full bg-stone-900 hover:bg-clay-700 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-stone-950 text-xs font-semibold px-4 py-2 transition disabled:opacity-40">
              ${p.stock <= 0 ? 'Out of Stock' : 'Add to Bag'}
            </button>
          </div>
        </div>
      </article>
    `;
  }

  function bindProductCardEvents(container, productMap) {
    container.querySelectorAll('[data-add-cart]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = productMap.get(Number(btn.dataset.addCart));
        if (p) addToCart(p);
      });
    });
    container.querySelectorAll('[data-wish-toggle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pid = Number(btn.dataset.wishToggle);
        const saved = await toggleWishlist(pid, btn);
        const svg = btn.querySelector('svg');
        if (svg) {
          svg.setAttribute('fill', saved ? 'currentColor' : 'none');
          svg.classList.toggle('text-rose-500', saved);
          svg.classList.toggle('fill-rose-500', saved);
          svg.classList.toggle('text-stone-700', !saved);
          svg.classList.toggle('dark:text-stone-200', !saved);
        }
      });
    });
  }

  // ---------- Init on DOM ready ----------
  document.addEventListener('DOMContentLoaded', () => {
    renderNavbar();
    renderFooter();
    ensureCartDrawer();
    initReveals();
    loadSession();
  });

  window.SoraShilp = {
    state,
    api,
    formatINR,
    escapeHtml,
    toast,
    getTheme,
    toggleTheme,
    setStoredToken,
    loadSession,
    refreshCart,
    refreshWishlist,
    addToCart,
    updateCartItem,
    removeCartItem,
    toggleWishlist,
    logout,
    getCartTotals,
    openCartDrawer,
    closeCartDrawer,
    productCardHTML,
    bindProductCardEvents,
    initReveals,
  };
})();
