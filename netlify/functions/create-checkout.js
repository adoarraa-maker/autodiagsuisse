/**
 * Crée une session Stripe Checkout à partir du panier.
 * Les prix sont validés côté serveur (catalogue) — jamais ceux du client.
 *
 * POST /api/create-checkout
 * Body JSON: {
 *   items: [{ id, qty, fulfillment?: "delivery"|"pickup" }],
 *   locale?: "fr"|"de"|"it"|"en"
 * }
 *
 * L’argent arrive sur le compte Stripe lié à STRIPE_SECRET_KEY.
 * TWINT / Apple Pay / cartes = méthodes activées dans le Dashboard Stripe
 * (ne pas forcer payment_method_types ici).
 */

const Stripe = require("stripe");

/** Catalogue autorisé — source de vérité des prix (centimes) */
const CATALOG = {
  "launch-creader-cr300": {
    name: "Scanner Compact Launch Creader CR300",
    unitAmount: 3900,
    currency: "chf",
    imagePath: "/Autodiasuisse1.png",
  },
  "booster-yp02": {
    name: "Booster de Batterie Portable 12V YP02",
    unitAmount: 4900,
    currency: "chf",
    imagePath: "/images/yp02-1.jpg",
  },
  "launch-creader-3001": {
    name: "LAUNCH Creader CR3001 (Édition 2026)",
    unitAmount: 4500,
    currency: "chf",
    imagePath: "/images/OBD.png",
  },
  "launch-creader-3001-pickup": {
    name: "LAUNCH Creader CR3001 (Édition 2026) — Retrait Meyrin",
    unitAmount: 4000,
    currency: "chf",
    imagePath: "/images/OBD.png",
  },
};

const LOCALES = new Set(["fr", "de", "it", "en", "auto"]);

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
  };
}

function json(statusCode, payload) {
  return {
    statusCode,
    headers: corsHeaders(),
    body: JSON.stringify(payload),
  };
}

/** Retire espaces, retours ligne et guillemets collés par erreur dans Netlify. */
function cleanEnv(value) {
  return String(value || "")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
}

function getStripeKey() {
  return cleanEnv(process.env.STRIPE_SECRET_KEY);
}

function getSiteUrl(event) {
  const configured = cleanEnv(process.env.SITE_URL);
  if (configured) {
    const withScheme = /^https?:\/\//i.test(configured)
      ? configured
      : `https://${configured}`;
    return withScheme.replace(/\/+$/, "");
  }
  const proto = event.headers["x-forwarded-proto"] || "https";
  const host =
    event.headers["x-forwarded-host"] ||
    event.headers.host ||
    "localhost:8888";
  return `${proto}://${host}`;
}

function parseBody(event) {
  if (!event.body) return null;
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function resolveCatalogId(raw) {
  const id = typeof raw.id === "string" ? raw.id : "";
  if (id === "launch-creader-3001" && raw.fulfillment === "pickup") {
    return "launch-creader-3001-pickup";
  }
  if (id === "launch-creader-3001-pickup") return id;
  return id;
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(), body: "" };
  }

  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method Not Allowed" });
  }

  const stripeKey = getStripeKey();
  if (!stripeKey) {
    console.error("create-checkout: STRIPE_SECRET_KEY manquant");
    return json(500, {
      error: "STRIPE_SECRET_KEY manquant",
      code: "missing_stripe_key",
    });
  }
  if (!/^(sk|rk)_(live|test)_[A-Za-z0-9]+$/.test(stripeKey)) {
    console.error(
      "create-checkout: STRIPE_SECRET_KEY au format invalide (attendu sk_live_… ou sk_test_…, sans espace ni guillemets)"
    );
    return json(500, {
      error: "STRIPE_SECRET_KEY au format invalide",
      code: "invalid_stripe_key_format",
    });
  }

  const body = parseBody(event);
  if (!body || !Array.isArray(body.items) || !body.items.length) {
    return json(400, { error: "Panier invalide ou vide" });
  }

  const siteUrl = getSiteUrl(event);
  const lineItems = [];
  const productIds = [];
  let pickupOnly = true;

  for (const raw of body.items) {
    const catalogId = resolveCatalogId(raw || {});
    const product = CATALOG[catalogId];
    if (!product) {
      return json(400, {
        error: `Produit inconnu: ${(raw && raw.id) || "?"}`,
      });
    }

    if (catalogId !== "launch-creader-3001-pickup") {
      pickupOnly = false;
    }

    const qty = Math.min(99, Math.max(1, Number(raw.qty) || 1));

    lineItems.push({
      quantity: qty,
      price_data: {
        currency: product.currency,
        unit_amount: product.unitAmount,
        product_data: {
          name: product.name,
          images: [`${siteUrl}${product.imagePath}`],
        },
      },
    });
    productIds.push(catalogId);
  }

  if (!lineItems.length) {
    return json(400, { error: "Aucun article valide" });
  }

  const locale =
    typeof body.locale === "string" && LOCALES.has(body.locale)
      ? body.locale
      : "fr";

  const stripe = new Stripe(stripeKey);

  try {
    // shipping_options est OBLIGATOIRE dès que shipping_address_collection est actif
    // (sinon Stripe refuse la session → clients bloqués au checkout).
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: lineItems,
      success_url: `${siteUrl}/success.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${siteUrl}/panier.html`,
      locale: locale === "auto" ? "auto" : locale,
      shipping_address_collection: {
        allowed_countries: ["CH", "LI", "DE", "FR", "IT", "AT"],
      },
      shipping_options: [
        {
          shipping_rate_data: {
            type: "fixed_amount",
            fixed_amount: { amount: 0, currency: "chf" },
            display_name: pickupOnly
              ? "Retrait à Meyrin (1217 Genève) sur rendez-vous"
              : "Livraison gratuite",
            delivery_estimate: pickupOnly
              ? {
                  minimum: { unit: "business_day", value: 1 },
                  maximum: { unit: "business_day", value: 3 },
                }
              : {
                  minimum: { unit: "business_day", value: 1 },
                  maximum: { unit: "business_day", value: 3 },
                },
          },
        },
      ],
      phone_number_collection: { enabled: true },
      billing_address_collection: "required",
      // Ne pas fixer payment_method_types → le Dashboard Stripe décide
      // (carte, TWINT, Apple Pay, etc. selon ce que vous avez activé).
      metadata: {
        source: "autodiag-suisse",
        product_ids: productIds.join(",").slice(0, 500),
        fulfillment: pickupOnly ? "pickup" : "delivery",
      },
    });

    if (!session.url) {
      return json(500, { error: "Session Stripe sans URL" });
    }

    return json(200, { url: session.url, sessionId: session.id });
  } catch (err) {
    console.error("create-checkout error:", {
      type: err.type,
      code: err.code,
      statusCode: err.statusCode,
      message: err.message,
      param: err.param,
      siteUrl,
    });

    if (err.type === "StripeAuthenticationError") {
      return json(500, {
        error:
          "Clé Stripe refusée : vérifiez STRIPE_SECRET_KEY dans les variables d'environnement du serveur",
        code: "stripe_auth_error",
      });
    }

    return json(500, {
      error: "Impossible de créer la session de paiement",
      code: err.code || err.type || "stripe_error",
    });
  }
};
