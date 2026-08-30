
// Pawsy Palais Theme JS

document.addEventListener('DOMContentLoaded', function() {

  // ─── HEADER SCROLL ───
  const header = document.querySelector('.site-header');
  if (header) {
    window.addEventListener('scroll', () => {
      header.classList.toggle('scrolled', window.scrollY > 10);
    });
  }

  // ─── MOBILE MENU ───
  const mobileBtn = document.querySelector('.mobile-menu-btn');
  const mobileNav = document.querySelector('.mobile-nav');
  const mobileClose = document.querySelector('.mobile-nav-close');
  if (mobileBtn && mobileNav) {
    mobileBtn.addEventListener('click', () => mobileNav.classList.add('open'));
    if (mobileClose) mobileClose.addEventListener('click', () => mobileNav.classList.remove('open'));
  }

  // ─── CART DRAWER ───
  const cartOverlay = document.querySelector('.cart-drawer-overlay');
  const cartDrawer  = document.querySelector('.cart-drawer');
  const cartClose   = document.querySelector('.cart-drawer-close');
  const cartTriggers = document.querySelectorAll('[data-open-cart]');
  function openCart()  { cartOverlay?.classList.add('open'); cartDrawer?.classList.add('open'); document.body.style.overflow = 'hidden'; }
  function closeCart() { cartOverlay?.classList.remove('open'); cartDrawer?.classList.remove('open'); document.body.style.overflow = ''; }
  cartTriggers.forEach(t => t.addEventListener('click', openCart));
  cartOverlay?.addEventListener('click', closeCart);
  cartClose?.addEventListener('click', closeCart);

  // ─── QTY BUTTONS ───
  document.querySelectorAll('.qty-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = btn.parentElement.querySelector('.qty-input');
      if (!input) return;
      let val = parseInt(input.value) || 1;
      if (btn.dataset.action === 'dec') val = Math.max(1, val - 1);
      else val = val + 1;
      input.value = val;
    });
  });

  // ─── GALLERY THUMBS ───
  document.querySelectorAll('.gallery-thumb').forEach(thumb => {
    thumb.addEventListener('click', () => {
      const src = thumb.querySelector('img')?.src;
      if (!src) return;
      const main = document.querySelector('.product-gallery-main img');
      if (main) main.src = src;
      document.querySelectorAll('.gallery-thumb').forEach(t => t.classList.remove('active'));
      thumb.classList.add('active');
    });
  });

  // ─── TOAST ───
  window.showToast = function(msg, type = 'success') {
    let toast = document.querySelector('.toast');
    if (!toast) { toast = document.createElement('div'); toast.className = 'toast'; document.body.appendChild(toast); }
    toast.className = 'toast ' + type;
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 3000);
  };

  // ─── ADD TO CART ───
  document.querySelectorAll('.btn-add-to-cart').forEach(btn => {
    btn.addEventListener('click', async function(e) {
      e.preventDefault();
      const variantId = this.dataset.variantId;
      const qty = parseInt(document.querySelector('.qty-input')?.value || '1');
      if (!variantId) return;
      btn.textContent = 'Adding...';
      btn.disabled = true;
      try {
        const res = await fetch('/cart/add.js', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: variantId, quantity: qty })
        });
        if (res.ok) {
          window.showToast('Added to cart!');
          updateCartCount();
          openCart();
        }
      } catch(err) { window.showToast('Error adding to cart', 'error'); }
      finally { btn.textContent = 'Add to Cart'; btn.disabled = false; }
    });
  });

  // ─── CART COUNT ───
  async function updateCartCount() {
    try {
      const res = await fetch('/cart.js');
      const cart = await res.json();
      document.querySelectorAll('.cart-count').forEach(el => {
        el.textContent = cart.item_count;
        el.style.display = cart.item_count > 0 ? 'flex' : 'none';
      });
    } catch {}
  }
  updateCartCount();

  // ─── NEWSLETTER ───
  const newsletterForm = document.querySelector('.newsletter-form');
  if (newsletterForm) {
    newsletterForm.addEventListener('submit', function(e) {
      e.preventDefault();
      const email = this.querySelector('input[type=email]')?.value;
      if (email) window.showToast('Thanks for subscribing!');
      this.reset();
    });
  }

  // ─── VARIANT SELECTION ───
  document.querySelectorAll('.variant-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      const group = this.closest('.variant-options');
      group?.querySelectorAll('.variant-btn').forEach(b => b.classList.remove('active'));
      this.classList.add('active');
      const addToCart = document.querySelector('.btn-add-to-cart');
      if (addToCart && this.dataset.variantId) {
        addToCart.dataset.variantId = this.dataset.variantId;
      }
    });
  });

});
