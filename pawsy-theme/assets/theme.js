/**
 * Pawsy Market — Sandalwood Scalp Massager
 * Theme JavaScript
 * Vanilla JS only — no jQuery, no external dependencies.
 */

document.addEventListener('DOMContentLoaded', function () {

  // ==========================================================================
  // 1. IMAGE GALLERY
  // Clicking a thumbnail updates the main image and marks that thumb active.
  // ==========================================================================

  const galleryMain  = document.querySelector('.product-gallery__main img');
  const galleryThumbs = document.querySelectorAll('.product-gallery__thumb');

  if (galleryMain && galleryThumbs.length) {
    galleryThumbs.forEach(function (thumb) {
      thumb.addEventListener('click', function () {
        const src    = thumb.dataset.src || thumb.querySelector('img')?.src;
        const alt    = thumb.dataset.alt || thumb.querySelector('img')?.alt || '';

        if (src) {
          galleryMain.src = src;
          galleryMain.alt = alt;
        }

        galleryThumbs.forEach(function (t) { t.classList.remove('active'); });
        thumb.classList.add('active');
      });
    });

    // Mark the first thumb active on load
    if (galleryThumbs[0]) {
      galleryThumbs[0].classList.add('active');
    }
  }

  // ==========================================================================
  // 2. BUNDLE SELECTOR
  // Clicking a bundle option updates active class, displayed price, and the
  // hidden variant-id input that is used when adding to cart.
  // ==========================================================================

  const bundleOptions     = document.querySelectorAll('.bundle-option');
  const priceCurrentEl    = document.querySelector('.product-price__current');
  const priceCompareEl    = document.querySelector('.product-price__compare');
  const variantInput      = document.querySelector('input[name="id"]');   // hidden variant id

  if (bundleOptions.length) {
    bundleOptions.forEach(function (option) {
      option.addEventListener('click', function () {
        bundleOptions.forEach(function (o) { o.classList.remove('active'); });
        option.classList.add('active');

        // Update variant id
        const variantId = option.dataset.variantId;
        if (variantInput && variantId) {
          variantInput.value = variantId;
        }

        // Update displayed price
        const price   = option.dataset.price;
        const compare = option.dataset.comparePrice;

        if (priceCurrentEl && price) {
          priceCurrentEl.textContent = price;
        }

        if (priceCompareEl) {
          if (compare) {
            priceCompareEl.textContent = compare;
            priceCompareEl.style.display = '';
          } else {
            priceCompareEl.style.display = 'none';
          }
        }
      });
    });

    // Activate the first bundle option on page load
    const firstBundle = bundleOptions[0];
    if (firstBundle) {
      firstBundle.classList.add('active');
    }
  }

  // ==========================================================================
  // 3. COUNTDOWN TIMER
  // 15-minute urgency timer. Resets to 15:00 when it reaches 0:00.
  // Reads from sessionStorage so the timer persists across page refreshes
  // but resets when a new browser session starts.
  // DOM: #timer-minutes and #timer-seconds
  // ==========================================================================

  const timerMinutesEl  = document.getElementById('timer-minutes');
  const timerSecondsEl  = document.getElementById('timer-seconds');

  if (timerMinutesEl && timerSecondsEl) {
    var TIMER_DURATION = 15 * 60; // seconds

    function getStoredExpiry() {
      try {
        return parseInt(sessionStorage.getItem('pawsy_timer_expiry'), 10) || 0;
      } catch (e) {
        return 0;
      }
    }

    function setStoredExpiry(expiry) {
      try {
        sessionStorage.setItem('pawsy_timer_expiry', String(expiry));
      } catch (e) {}
    }

    function initTimer() {
      var now    = Math.floor(Date.now() / 1000);
      var expiry = getStoredExpiry();

      if (!expiry || expiry <= now) {
        expiry = now + TIMER_DURATION;
        setStoredExpiry(expiry);
      }

      return expiry;
    }

    function padTwo(n) {
      return n < 10 ? '0' + n : String(n);
    }

    function updateDisplay(remaining) {
      var mins = Math.floor(remaining / 60);
      var secs = remaining % 60;
      timerMinutesEl.textContent = padTwo(mins);
      timerSecondsEl.textContent = padTwo(secs);
    }

    var expiryTimestamp = initTimer();

    function tick() {
      var now       = Math.floor(Date.now() / 1000);
      var remaining = expiryTimestamp - now;

      if (remaining <= 0) {
        // Reset the timer
        expiryTimestamp = Math.floor(Date.now() / 1000) + TIMER_DURATION;
        setStoredExpiry(expiryTimestamp);
        remaining = TIMER_DURATION;
      }

      updateDisplay(remaining);
    }

    tick();
    setInterval(tick, 1000);
  }

  // ==========================================================================
  // 4. MOBILE MENU
  // Hamburger button toggles the mobile nav drawer.
  // ==========================================================================

  const hamburger  = document.querySelector('.hamburger');
  const mobileNav  = document.querySelector('.mobile-nav');

  if (hamburger && mobileNav) {
    hamburger.addEventListener('click', function () {
      var isOpen = hamburger.classList.toggle('is-open');
      mobileNav.classList.toggle('is-open', isOpen);
      document.body.style.overflow = isOpen ? 'hidden' : '';
      hamburger.setAttribute('aria-expanded', String(isOpen));
    });

    // Close menu on link click
    mobileNav.querySelectorAll('.mobile-nav__link').forEach(function (link) {
      link.addEventListener('click', function () {
        hamburger.classList.remove('is-open');
        mobileNav.classList.remove('is-open');
        document.body.style.overflow = '';
        hamburger.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // ==========================================================================
  // 5. CART DRAWER + AJAX ADD TO CART
  // - Adds product to cart via Shopify /cart/add.js
  // - Fetches updated cart via /cart.js
  // - Updates cart count badge in the header
  // - Opens the cart drawer
  // ==========================================================================

  const cartDrawer    = document.querySelector('.cart-drawer');
  const cartOverlay   = document.querySelector('.cart-overlay');
  const cartCloseBtn  = document.querySelector('.cart-drawer__close');
  const cartBtnEl     = document.querySelector('.btn-cart');
  const cartCountBadge = document.querySelector('.cart-count');

  // Open / close helpers
  function openCartDrawer() {
    if (!cartDrawer || !cartOverlay) return;
    cartDrawer.classList.add('is-open');
    cartOverlay.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    fetchAndRenderCart();
  }

  function closeCartDrawer() {
    if (!cartDrawer || !cartOverlay) return;
    cartDrawer.classList.remove('is-open');
    cartOverlay.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  if (cartOverlay) {
    cartOverlay.addEventListener('click', closeCartDrawer);
  }

  if (cartCloseBtn) {
    cartCloseBtn.addEventListener('click', closeCartDrawer);
  }

  // Update cart count badge in header
  function updateCartCount(count) {
    if (!cartCountBadge) return;
    cartCountBadge.textContent = count;
    cartCountBadge.dataset.count = count;
    cartCountBadge.style.display = count > 0 ? 'flex' : 'none';
  }

  // Format price from Shopify cents to display string
  function formatMoney(cents) {
    return '$' + (cents / 100).toFixed(2);
  }

  // Render cart line items inside the drawer
  function renderCartItems(cart) {
    const body = document.querySelector('.cart-drawer__body');
    if (!body) return;

    if (!cart.items || cart.items.length === 0) {
      body.innerHTML =
        '<div class="cart-drawer__empty">' +
          '<span class="cart-drawer__empty-icon">🛒</span>' +
          '<p>Your cart is empty.</p>' +
        '</div>';
      return;
    }

    var html = '';
    cart.items.forEach(function (item) {
      html +=
        '<div class="cart-item" data-key="' + item.key + '">' +
          '<div class="cart-item__image">' +
            (item.featured_image && item.featured_image.url
              ? '<img src="' + item.featured_image.url + '" alt="' + (item.title || '') + '">'
              : '') +
          '</div>' +
          '<div class="cart-item__info">' +
            '<div class="cart-item__title">' + item.product_title + '</div>' +
            (item.variant_title && item.variant_title !== 'Default Title'
              ? '<div class="cart-item__variant">' + item.variant_title + '</div>'
              : '') +
            '<div class="cart-item__price">' + formatMoney(item.final_line_price) + '</div>' +
            '<button class="cart-item__remove" data-key="' + item.key + '">Remove</button>' +
          '</div>' +
        '</div>';
    });

    body.innerHTML = html;

    // Attach remove handlers
    body.querySelectorAll('.cart-item__remove').forEach(function (btn) {
      btn.addEventListener('click', function () {
        removeCartItem(btn.dataset.key);
      });
    });

    // Update subtotal in footer
    var subtotalEl = document.querySelector('.cart-drawer__subtotal-value');
    if (subtotalEl) {
      subtotalEl.textContent = formatMoney(cart.total_price);
    }
  }

  // Fetch current cart and re-render
  function fetchAndRenderCart() {
    fetch('/cart.js', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (cart) {
        updateCartCount(cart.item_count);
        renderCartItems(cart);
      })
      .catch(function (err) {
        console.error('[Pawsy] Error fetching cart:', err);
      });
  }

  // Remove a line item by key
  function removeCartItem(key) {
    fetch('/cart/change.js', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: key, quantity: 0 })
    })
      .then(function (r) { return r.json(); })
      .then(function (cart) {
        updateCartCount(cart.item_count);
        renderCartItems(cart);
      })
      .catch(function (err) {
        console.error('[Pawsy] Error removing cart item:', err);
      });
  }

  // AJAX Add to Cart
  if (cartBtnEl) {
    cartBtnEl.addEventListener('click', function (e) {
      e.preventDefault();

      var form = cartBtnEl.closest('form') || document.querySelector('form[action="/cart/add"]');
      if (!form) {
        console.warn('[Pawsy] Add-to-cart form not found.');
        return;
      }

      var formData = new FormData(form);
      var variantId = formData.get('id');
      var quantity  = parseInt(formData.get('quantity'), 10) || 1;

      if (!variantId) {
        console.warn('[Pawsy] No variant ID found.');
        return;
      }

      // Show loading state
      var originalHtml = cartBtnEl.innerHTML;
      cartBtnEl.disabled = true;
      cartBtnEl.classList.add('is-loading');
      cartBtnEl.innerHTML = '<span class="spinner"></span> Adding...';

      fetch('/cart/add.js', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: variantId, quantity: quantity })
      })
        .then(function (r) {
          if (!r.ok) throw new Error('Add to cart failed: ' + r.status);
          return r.json();
        })
        .then(function () {
          return fetch('/cart.js', { credentials: 'same-origin' });
        })
        .then(function (r) { return r.json(); })
        .then(function (cart) {
          updateCartCount(cart.item_count);
          renderCartItems(cart);
          openCartDrawer();
        })
        .catch(function (err) {
          console.error('[Pawsy] Add to cart error:', err);
          alert('Sorry, something went wrong. Please try again.');
        })
        .finally(function () {
          cartBtnEl.disabled = false;
          cartBtnEl.classList.remove('is-loading');
          cartBtnEl.innerHTML = originalHtml;
        });
    });
  }

  // Buy Now — standard form submit (no AJAX needed)
  const buyNowBtn = document.querySelector('.btn-buy-now');
  if (buyNowBtn) {
    buyNowBtn.addEventListener('click', function (e) {
      e.preventDefault();
      var form = buyNowBtn.closest('form') || document.querySelector('form[action="/cart/add"]');
      if (!form) return;

      var variantId = form.querySelector('input[name="id"]')?.value;
      var quantity  = form.querySelector('input[name="quantity"]')?.value || 1;

      if (!variantId) return;

      fetch('/cart/add.js', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: variantId, quantity: quantity })
      })
        .then(function (r) {
          if (!r.ok) throw new Error('Add failed');
          return r.json();
        })
        .then(function () {
          window.location.href = '/checkout';
        })
        .catch(function (err) {
          console.error('[Pawsy] Buy now error:', err);
          alert('Sorry, something went wrong. Please try again.');
        });
    });
  }

  // Open cart drawer when clicking the cart icon in header
  const cartIconBtn = document.querySelector('.cart-btn');
  if (cartIconBtn) {
    cartIconBtn.addEventListener('click', function (e) {
      e.preventDefault();
      openCartDrawer();
    });
  }

  // Initialize cart count on page load
  fetchAndRenderCart();

  // ==========================================================================
  // 6. FAQ
  // Uses native <details>/<summary> HTML elements — no JavaScript needed.
  // The browser handles open/close natively; CSS animates the chevron and
  // content visibility. This comment is intentional.
  // ==========================================================================

  // (No JS required for FAQ)

  // ==========================================================================
  // 7. STICKY HEADER
  // Adds .scrolled class to the site header after user scrolls > 50px.
  // ==========================================================================

  const siteHeader = document.querySelector('.site-header');

  if (siteHeader) {
    var ticking = false;

    function handleHeaderScroll() {
      if (window.scrollY > 50) {
        siteHeader.classList.add('scrolled');
      } else {
        siteHeader.classList.remove('scrolled');
      }
      ticking = false;
    }

    window.addEventListener('scroll', function () {
      if (!ticking) {
        requestAnimationFrame(handleHeaderScroll);
        ticking = true;
      }
    }, { passive: true });

    // Run once on load in case page is refreshed mid-scroll
    handleHeaderScroll();
  }

  // ==========================================================================
  // 8. SCROLL ANIMATIONS — IntersectionObserver
  // Adds .visible to .fade-in elements when they enter the viewport.
  // Also handles .fade-in-stagger containers.
  // ==========================================================================

  var animatedEls = document.querySelectorAll('.fade-in, .fade-in-stagger');

  if (animatedEls.length && 'IntersectionObserver' in window) {
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);  // animate once
        }
      });
    }, {
      threshold: 0.12,
      rootMargin: '0px 0px -40px 0px'
    });

    animatedEls.forEach(function (el) {
      observer.observe(el);
    });
  } else {
    // Fallback: show everything immediately if IntersectionObserver not supported
    animatedEls.forEach(function (el) {
      el.classList.add('visible');
    });
  }

  // ==========================================================================
  // 9. QUANTITY INPUT — +/- buttons
  // Increments or decrements the quantity input value.
  // Prevents going below 1.
  // ==========================================================================

  var quantityWrappers = document.querySelectorAll('.quantity-control');

  quantityWrappers.forEach(function (wrapper) {
    var minusBtn = wrapper.querySelector('.quantity-btn[data-action="minus"]');
    var plusBtn  = wrapper.querySelector('.quantity-btn[data-action="plus"]');
    var input    = wrapper.querySelector('.quantity-input');

    if (!input) return;

    function clamp(val, min, max) {
      return Math.min(Math.max(val, min), max || Infinity);
    }

    if (minusBtn) {
      minusBtn.addEventListener('click', function () {
        var current = parseInt(input.value, 10) || 1;
        var min     = parseInt(input.min, 10) || 1;
        input.value = clamp(current - 1, min);
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }

    if (plusBtn) {
      plusBtn.addEventListener('click', function () {
        var current = parseInt(input.value, 10) || 1;
        var max     = parseInt(input.max, 10) || 99;
        input.value = clamp(current + 1, 1, max);
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }

    // Prevent invalid manual input
    input.addEventListener('change', function () {
      var val = parseInt(input.value, 10);
      var min = parseInt(input.min, 10) || 1;
      var max = parseInt(input.max, 10) || 99;
      if (isNaN(val) || val < min) input.value = min;
      if (val > max)               input.value = max;
    });
  });

  // ==========================================================================
  // UTILITY: Keyboard accessibility — close drawers/menus on Escape
  // ==========================================================================

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;

    // Close cart drawer
    if (cartDrawer && cartDrawer.classList.contains('is-open')) {
      closeCartDrawer();
    }

    // Close mobile menu
    if (mobileNav && mobileNav.classList.contains('is-open')) {
      if (hamburger) hamburger.classList.remove('is-open');
      mobileNav.classList.remove('is-open');
      document.body.style.overflow = '';
    }
  });

}); // end DOMContentLoaded
