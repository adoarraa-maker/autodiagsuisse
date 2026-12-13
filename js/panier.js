/**
 * AutoDia Suisse — page panier + checkout Stripe
 *
 * Flux :
 * 1) POST /api/create-checkout (quantité réelle + adresse collectée par Stripe)
 * 2) Si l’API est indisponible → fallback Payment Link du produit concerné
 * 3) Après paiement → webhook → e-mail avec adresse à ORDER_NOTIFY_EMAIL
 */
try {
  if (localStorage.getItem("ads_purged_v8") !== "1") {
    localStorage.clear();
    localStorage.setItem("ads_purged_v8", "1");
  }
} catch (e) {}

(function () {
  "use strict";

  /** Payment Links Stripe — uniquement pour les produits au tarif fixe unique. */
  const STRIPE_PAYMENT_LINKS = {
    "booster-yp02": "https://buy.stripe.com/14A4gzgBicsU1gu88E2kw05",
  };
  const UNAVAILABLE_IDS = new Set();
  const PRODUCT_CATALOG = [
    {
      id: "launch-creader-3001",
      name: "LAUNCH Creader CR3001 (Édition 2026)",
      price: 45,
      image: "images/OBD.png",
    },
    {
      id: "booster-yp02",
      name: "Booster de Batterie Portable 12V YP02",
      price: 49,
      image: "images/yp02-1.jpg",
    },
    {
      id: "launch-creader-cr300",
      name: "Scanner Compact Launch Creader CR300",
      price: 39,
      image: "Autodiasuisse1.png",
    },
  ];

  const emptyEl = document.getElementById("cart-empty");
  const contentEl = document.getElementById("cart-content");
  const listEl = document.getElementById("cart-items");
  const subtotalEl = document.getElementById("cart-subtotal");
  const totalEl = document.getElementById("cart-total");
  const shippingValueEl = document.querySelector(
    '.summary-row [data-i18n="shippingValue"]'
  );
  const checkoutBtn = document.getElementById("checkout-btn");
  const checkoutBtnSticky = document.getElementById("checkout-btn-sticky");
  const stickyCheckoutEl = document.getElementById("cart-sticky-checkout");
  const stickyTotalEl = document.getElementById("cart-sticky-total");
  const toast = document.getElementById("toast");
  const crossSellEl = document.getElementById("cart-cross-sell");
  const crossSellItemsEl = document.getElementById("cart-cross-sell-items");
  const checkoutButtons = [checkoutBtn, checkoutBtnSticky].filter(Boolean);

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function productUrl(id) {
    if (id === "launch-creader-cr300") return "cr300.html";
    if (id === "launch-creader-3001") return "cr3001.html";
    if (id === "booster-yp02") return "yp02.html";
    return "index.html";
  }

  function t(key, fallback) {
    return AutoDiagI18n?.t?.(key) || fallback;
  }

  function showToast(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("is-visible");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toast.classList.remove("is-visible"), 3600);
  }

  function checkoutLabel(loading) {
    const dict = AutoDiagI18n?.dicts?.[AutoDiagI18n.getLang()] || {};
    return loading
      ? dict.checkoutLoading || "Redirection…"
      : dict.checkout || AutoDiagI18n?.t("checkout") || "Valider la commande / Payer";
  }

  function setCheckoutLoading(loading) {
    const label = checkoutLabel(loading);
    checkoutButtons.forEach((btn) => {
      btn.disabled = loading;
      btn.setAttribute("aria-busy", loading ? "true" : "false");
      btn.textContent = label;
    });
  }

  function whatsappSvg() {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.435 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z"/></svg>`;
  }

  function cr3001FulfillmentHtml(item) {
    const Cart = window.AutoDiagCart;
    const mode = item.fulfillment === "pickup" ? "pickup" : "delivery";
    const deliveryPrice = Cart.formatPrice(Cart.CR3001_PRICES.delivery);
    const pickupPrice = Cart.formatPrice(Cart.CR3001_PRICES.pickup);
    const msg =
      t(
        "whatsappPickupMsg3001",
        "Bonjour, je souhaite retirer en main propre à Meyrin (1217 Genève) le LAUNCH Creader CR3001. Merci de me proposer un créneau."
      );
    const waHref = `https://wa.me/41765761672?text=${encodeURIComponent(msg)}`;

    return `
      <div class="cart-fulfillment" data-fulfillment-for="${escapeHtml(item.id)}">
        <div class="cart-fulfillment-title">${escapeHtml(
          t("fulfillmentTitle3001", "Mode de remise")
        )}</div>
        <label class="cart-fulfillment-option">
          <input type="radio" name="fulfillment-${escapeHtml(item.id)}" value="delivery"${
            mode === "delivery" ? " checked" : ""
          }>
          <span>${escapeHtml(
            t(
              "fulfillmentDelivery3001",
              "Livraison gratuite en Suisse (45.00 CHF)"
            )
          ).replace("45.00 CHF", deliveryPrice)}</span>
        </label>
        <label class="cart-fulfillment-option">
          <input type="radio" name="fulfillment-${escapeHtml(item.id)}" value="pickup"${
            mode === "pickup" ? " checked" : ""
          }>
          <span>${escapeHtml(
            t(
              "fulfillmentPickup3001",
              "Retrait en main propre à Meyrin (40.00 CHF)"
            )
          ).replace("40.00 CHF", pickupPrice)}</span>
        </label>
        <p class="cart-fulfillment-note">${escapeHtml(
          t(
            "pickupSafety3001",
            "Retrait à Meyrin (1217 Genève) sur rendez-vous — l'adresse exacte vous sera communiquée après commande."
          )
        )}</p>
        <p class="cart-fulfillment-note">${escapeHtml(
          t(
            "catalogPickup3001",
            "Retrait en main propre à Meyrin (1217) : 40.00 CHF (-5.00 CHF)"
          )
        )}</p>
        ${
          mode === "pickup"
            ? `<a class="whatsapp-pickup cart-whatsapp-pickup" href="${escapeHtml(
                waHref
              )}" target="_blank" rel="noopener noreferrer">${whatsappSvg()}<span>${escapeHtml(
                t(
                  "whatsappPickup3001",
                  "WhatsApp — Prendre rendez-vous (retrait 40.00 CHF)"
                )
              )}</span></a>
               <p class="cart-fulfillment-note">${escapeHtml(
                 t(
                   "pickupPhone3001",
                   "Ou téléphone : +41 76 576 16 72"
                 )
               )}</p>`
            : ""
        }
      </div>
    `;
  }

  function updateShippingLabel(items) {
    if (!shippingValueEl) return;
    const pickupOnly =
      items.length > 0 &&
      items.every(
        (item) =>
          item.id === "launch-creader-3001" && item.fulfillment === "pickup"
      );
    shippingValueEl.textContent = pickupOnly
      ? t(
          "shippingPickupValue",
          "Retrait Meyrin sur rendez-vous"
        )
      : t("shippingValue", "Gratuite en Suisse");
  }

  function render() {
    const Cart = window.AutoDiagCart;
    if (!Cart || !listEl) return;

    const items = Cart.getItems();
    Cart.updateBadge();

    if (!items.length) {
      emptyEl.hidden = false;
      contentEl.hidden = true;
      listEl.innerHTML = "";
      if (stickyCheckoutEl) stickyCheckoutEl.hidden = true;
      checkoutButtons.forEach((btn) => {
        btn.disabled = true;
      });
      return;
    }

    emptyEl.hidden = true;
    contentEl.hidden = false;
    if (stickyCheckoutEl) stickyCheckoutEl.hidden = false;
    checkoutButtons.forEach((btn) => {
      btn.disabled = false;
    });

    const removeLabel = t("remove", "Retirer");

    listEl.innerHTML = items
      .map((item) => {
        const id = escapeHtml(item.id);
        const name = escapeHtml(item.name);
        const url = productUrl(item.id);
        const qty = Math.min(99, Math.max(1, Number(item.qty) || 1));
        const fulfillmentBlock =
          item.id === Cart.CR3001_ID ? cr3001FulfillmentHtml(item) : "";
        return `
          <li class="cart-item" data-id="${id}">
            <div class="cart-item-product">
              <div class="cart-item-info">
                <a href="${url}" class="cart-item-name">${name}</a>
                <span class="cart-item-inline-price">${Cart.formatPrice(item.price)}</span>
                ${fulfillmentBlock}
              </div>
            </div>
            <div class="cart-item-qty">
              <div class="qty-control compact">
                <button type="button" data-action="dec" aria-label="-">−</button>
                <input type="number" value="${qty}" min="1" max="99" data-action="qty" aria-label="Quantité" inputmode="numeric">
                <button type="button" data-action="inc" aria-label="+">+</button>
              </div>
              <button type="button" class="cart-item-remove" data-action="remove">${escapeHtml(removeLabel)}</button>
            </div>
          </li>
        `;
      })
      .join("");

    const sum = Cart.getSubtotal();
    const formatted = Cart.formatPrice(sum);
    subtotalEl.textContent = formatted;
    totalEl.textContent = formatted;
    if (stickyTotalEl) stickyTotalEl.textContent = formatted;
    updateShippingLabel(items);

    if (crossSellEl && crossSellItemsEl) {
      const inCart = new Set(items.map((item) => item.id));
      const suggestions = PRODUCT_CATALOG.filter(
        (product) => !inCart.has(product.id) && !UNAVAILABLE_IDS.has(product.id)
      );
      crossSellEl.hidden = suggestions.length === 0;
      crossSellItemsEl.innerHTML = suggestions
        .map(
          (product) => `
            <article class="cart-cross-sell-card">
              <div class="cart-cross-sell-card-info">
                <a href="${productUrl(product.id)}">${escapeHtml(product.name)}</a>
                <strong>${Cart.formatPrice(product.price)}</strong>
                <button type="button" data-cross-sell-id="${escapeHtml(product.id)}">Ajouter au panier</button>
              </div>
            </article>
          `
        )
        .join("");
    }
  }

  function bindList() {
    listEl?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      const row = e.target.closest(".cart-item");
      if (!btn || !row) return;

      const action = btn.getAttribute("data-action");
      if (action === "qty") return;

      const id = row.getAttribute("data-id");
      const item = AutoDiagCart.getItems().find((entry) => entry.id === id);
      if (!item) return;

      if (action === "remove") {
        AutoDiagCart.remove(id);
        render();
      } else if (action === "dec") {
        AutoDiagCart.setQty(id, Number(item.qty) - 1);
        render();
      } else if (action === "inc") {
        AutoDiagCart.setQty(id, Number(item.qty) + 1);
        render();
      }
    });

    listEl?.addEventListener("change", (e) => {
      const fulfillmentInput = e.target.closest(
        '.cart-fulfillment input[type="radio"]'
      );
      if (fulfillmentInput) {
        const row = fulfillmentInput.closest(".cart-item");
        if (!row) return;
        AutoDiagCart.setFulfillment(
          row.getAttribute("data-id"),
          fulfillmentInput.value
        );
        render();
        return;
      }

      const input = e.target.closest('input[data-action="qty"]');
      const row = e.target.closest(".cart-item");
      if (!input || !row) return;
      AutoDiagCart.setQty(row.getAttribute("data-id"), input.value);
      render();
    });
  }

  function bindCrossSell() {
    crossSellItemsEl?.addEventListener("click", (e) => {
      const button = e.target.closest("[data-cross-sell-id]");
      if (!button || !window.AutoDiagCart) return;

      const product = PRODUCT_CATALOG.find(
        (entry) => entry.id === button.dataset.crossSellId
      );
      if (!product || UNAVAILABLE_IDS.has(product.id)) return;

      AutoDiagCart.add(product, 1);
      render();
      showToast(`1 × ${product.name} ajouté au panier`);
    });
  }

  function goToPaymentLink(url) {
    try {
      sessionStorage.setItem("autodiag_checkout_pending", "1");
    } catch {
      /* ignore */
    }
    window.location.href = url;
  }

  function paymentLinkFor(items) {
    if (items.length !== 1) return "";
    // Pas de Payment Link pour les scanners (prix / modes variables).
    return STRIPE_PAYMENT_LINKS[items[0].id] || "";
  }

  function handleCheckoutFailure(items, detail) {
    console.error("create-checkout a échoué:", detail);
    const paymentLink = paymentLinkFor(items);
    if (paymentLink) {
      console.warn("Fallback Payment Link");
      goToPaymentLink(paymentLink);
      return;
    }

    try {
      sessionStorage.removeItem("autodiag_checkout_pending");
    } catch {
      /* ignore */
    }
    setCheckoutLoading(false);
    showToast(
      AutoDiagI18n?.t("checkoutError") ||
        "Impossible de démarrer le paiement. Réessayez."
    );
  }

  async function startCheckout() {
    const Cart = window.AutoDiagCart;
    if (!Cart) return;

    Cart.getItems()
      .filter((item) => UNAVAILABLE_IDS.has(item.id))
      .forEach((item) => Cart.remove(item.id));

    const items = Cart.getItems();
    if (!items.length) {
      showToast(AutoDiagI18n?.t("cartEmpty") || "Votre panier est vide.");
      return;
    }

    const paymentLink = paymentLinkFor(items);
    if (paymentLink) {
      setCheckoutLoading(true);
      goToPaymentLink(paymentLink);
      return;
    }

    setCheckoutLoading(true);

    try {
      sessionStorage.setItem("autodiag_checkout_pending", "1");
    } catch {
      /* ignore */
    }

    try {
      const res = await fetch("/api/create-checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          locale: AutoDiagI18n?.getLang?.() || "fr",
          items: items.map((item) => ({
            id: item.id,
            qty: item.qty,
            fulfillment:
              item.id === Cart.CR3001_ID
                ? item.fulfillment === "pickup"
                  ? "pickup"
                  : "delivery"
                : undefined,
          })),
        }),
      });

      // API absente (ex. hébergement sans Netlify Functions) → Payment Link
      if (res.status === 404 || res.status === 405) {
        handleCheckoutFailure(items, "API indisponible");
        return;
      }

      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.url) {
        handleCheckoutFailure(items, data);
        return;
      }

      window.location.href = data.url;
    } catch (err) {
      console.error("Checkout API error:", err);
      handleCheckoutFailure(items, err);
    }
  }

  function init() {
    if (window.AutoDiagCart) {
      AutoDiagCart.getItems()
        .filter((item) => UNAVAILABLE_IDS.has(item.id))
        .forEach((item) => AutoDiagCart.remove(item.id));
    }
    bindList();
    bindCrossSell();
    render();

    document.addEventListener("autodiag:lang-changed", () => {
      const busy = checkoutButtons.some(
        (btn) => btn.getAttribute("aria-busy") === "true"
      );
      render();
      if (busy) setCheckoutLoading(true);
    });

    checkoutButtons.forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        if (btn.disabled) return;
        startCheckout();
      });
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
