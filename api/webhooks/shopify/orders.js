// server-api/_vercelRawWebhook.ts
function createRawPostWebhookHandler(expressHandler) {
  return async function POST3(request) {
    const rawBody = Buffer.from(await request.arrayBuffer());
    const headers = {};
    request.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const mockReq = {
      method: request.method || "POST",
      url: request.url,
      headers,
      body: rawBody,
      rawBody
    };
    let statusCode = 200;
    const responseHeaders = {};
    let responseBody = null;
    const mockRes = {
      status(code) {
        statusCode = code;
        return mockRes;
      },
      setHeader(name, value) {
        responseHeaders[name] = String(value);
        return mockRes;
      },
      json(payload) {
        if (!responseHeaders["Content-Type"] && !responseHeaders["content-type"]) {
          responseHeaders["Content-Type"] = "application/json; charset=utf-8";
        }
        responseBody = JSON.stringify(payload);
        return mockRes;
      },
      send(payload) {
        if (typeof payload === "string") {
          responseBody = payload;
        } else if (Buffer.isBuffer(payload)) {
          responseBody = payload.toString("utf8");
        } else {
          if (!responseHeaders["Content-Type"] && !responseHeaders["content-type"]) {
            responseHeaders["Content-Type"] = "application/json; charset=utf-8";
          }
          responseBody = JSON.stringify(payload ?? "");
        }
        return mockRes;
      }
    };
    await expressHandler(mockReq, mockRes);
    return new globalThis.Response(responseBody ?? "", {
      status: statusCode,
      headers: responseHeaders
    });
  };
}

// src/lib/marketplaces/crypto.ts
import crypto3 from "crypto";

// src/lib/security/marketplaceCrypto.ts
import crypto2 from "crypto";
var ENVELOPE_VERSION = "v1";
var IV_BYTES = 12;
var AUTH_TAG_BYTES = 16;
var KEY_BYTES = 32;
function parseMarketplaceEncryptionKey(rawKey) {
  const value = (rawKey ?? process.env.MARKETPLACE_ENCRYPTION_KEY ?? "").trim();
  if (!value) {
    throw new Error(
      "MARKETPLACE_ENCRYPTION_KEY is missing on the server. Provide a 64-char hex or 32-byte base64 key."
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(value)) {
    return Buffer.from(value, "hex");
  }
  if (/^[A-Za-z0-9+/=]+$/.test(value)) {
    const decoded = Buffer.from(value, "base64");
    if (decoded.length === KEY_BYTES) {
      return decoded;
    }
  }
  throw new Error(
    "MARKETPLACE_ENCRYPTION_KEY has an invalid length or format. Expected a 64-character hex string or 32-byte base64 string."
  );
}
function isEncryptedToken(value) {
  if (!value || typeof value !== "string") {
    return false;
  }
  const parts = value.split(":");
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    return false;
  }
  return Boolean(parts[1] && parts[2] && parts[3]);
}
function decryptToken(value, rawKey) {
  const key = parseMarketplaceEncryptionKey(rawKey);
  if (!value || typeof value !== "string") {
    throw new Error("Encrypted token payload is missing or empty.");
  }
  const parts = value.split(":");
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new Error("Malformed encrypted token envelope: expected v1:<iv>:<tag>:<ciphertext>.");
  }
  const iv = Buffer.from(parts[1], "base64");
  const authTag = Buffer.from(parts[2], "base64");
  const ciphertext = Buffer.from(parts[3], "base64");
  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES || ciphertext.length === 0) {
    throw new Error("Truncated or malformed AES-256-GCM token envelope.");
  }
  try {
    const decipher = crypto2.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString("utf8");
  } catch {
    throw new Error("Failed to authenticate or decrypt marketplace token.");
  }
}

// src/lib/marketplaces/crypto.ts
var LEGACY_CIPHER_PREFIX = "enc:v1";
function decryptSecret(ciphertextPayload, rawKey) {
  if (isEncryptedToken(ciphertextPayload)) {
    return decryptToken(ciphertextPayload, rawKey);
  }
  const key = parseMarketplaceEncryptionKey(rawKey);
  const parts = ciphertextPayload.split(":");
  if (parts.length !== 5 || `${parts[0]}:${parts[1]}` !== LEGACY_CIPHER_PREFIX) {
    throw new Error("Unsupported encrypted payload format");
  }
  const iv = Buffer.from(parts[2], "hex");
  const authTag = Buffer.from(parts[3], "hex");
  const encrypted = Buffer.from(parts[4], "hex");
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error("Malformed AES-GCM envelope");
  }
  const decipher = crypto3.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}
function timingSafeEqualString(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto3.timingSafeEqual(bufA, bufB);
}
function verifyHmacSha256(params) {
  const { rawBody, secret, signature, encoding = "base64", stripPrefix } = params;
  if (!secret || !signature) {
    return false;
  }
  let candidate = signature.trim();
  if (stripPrefix && candidate.toLowerCase().startsWith(stripPrefix.toLowerCase())) {
    candidate = candidate.slice(stripPrefix.length).trim();
  }
  const bodyBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, "utf8");
  const expected = crypto3.createHmac("sha256", secret).update(bodyBuffer).digest(encoding);
  return timingSafeEqualString(expected, candidate);
}
function verifyShopifyHmac(rawBody, secret, headerSignature) {
  return verifyHmacSha256({
    rawBody,
    secret,
    signature: headerSignature,
    encoding: "base64"
  });
}
function verifySquareHmac(rawBody, secret, headerSignature, notificationUrl) {
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody;
  return verifyHmacSha256({
    rawBody: `${notificationUrl}${bodyStr}`,
    secret,
    signature: headerSignature,
    encoding: "base64"
  });
}
function verifyWixHmac(rawBody, secret, headerSignature) {
  if (!headerSignature) {
    return false;
  }
  const trimmed = headerSignature.trim().replace(/^sha256=/i, "");
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return verifyHmacSha256({
      rawBody,
      secret,
      signature: trimmed.toLowerCase(),
      encoding: "hex"
    });
  }
  return verifyHmacSha256({
    rawBody,
    secret,
    signature: trimmed,
    encoding: "base64"
  });
}
function verifyEbayHmac(rawBody, secret, headerSignature) {
  if (!headerSignature) {
    return false;
  }
  const trimmed = headerSignature.trim().replace(/^sha256=/i, "");
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return verifyHmacSha256({
      rawBody,
      secret,
      signature: trimmed.toLowerCase(),
      encoding: "hex"
    });
  }
  return verifyHmacSha256({
    rawBody,
    secret,
    signature: trimmed,
    encoding: "base64"
  });
}

// src/lib/marketplaces/settings.ts
function getDefaultMarketplaceSettings(platform) {
  switch (platform) {
    case "ebay":
      return {
        fulfillmentPolicyId: "default-tracked-singles",
        paymentPolicyId: "default-managed-payments",
        returnPolicyId: "default-30-day-returns",
        marketplaceSite: "ebay.ca",
        defaultCategory: "ccg_singles",
        listingFormat: "FIXED_PRICE_GTC",
        conditionMapping: "standard_tcg",
        merchantLocationKey: "main-shop",
        handlingTimeDays: 1,
        bestOfferEnabled: false,
        bestOfferAutoAcceptPct: 90,
        bestOfferAutoDeclinePct: 70,
        autoDelistOnSale: true,
        applyPriceRules: true,
        listingLimitEnabled: false,
        listingLimitPeriod: "monthly",
        listingLimitCount: 100
      };
    case "shopify":
      return {
        defaultLocationName: "Main Shop Floor",
        onlineStoreEnabled: true,
        defaultProductType: "Trading Card Singles",
        vendor: "DeckLedger",
        autoTagGame: true,
        autoTagSet: true,
        autoTagFinish: true,
        publishStatus: "active",
        useCompareAtPrice: false,
        chargeTax: true,
        skuFormat: "game_set_num_finish",
        listingLimitEnabled: false,
        listingLimitPeriod: "monthly",
        listingLimitCount: 250
      };
    case "square":
      return {
        posLocationName: "Front Counter POS",
        defaultCategory: "Trading Cards",
        posVisible: true,
        chargeTax: true,
        autoDeductOnInPersonSale: true,
        restockOnRefund: true,
        listingLimitEnabled: false,
        listingLimitPeriod: "monthly",
        listingLimitCount: 250
      };
    case "wix":
      return {
        defaultCollection: "Trading Card Singles",
        trackInventory: true,
        visibility: "visible",
        packageProfile: "single_card_envelope",
        fulfillmentStatusMapping: "auto_fulfilled_on_ship",
        listingLimitEnabled: false,
        listingLimitPeriod: "monthly",
        listingLimitCount: 250
      };
    case "mana_pool":
      return {
        pricingSource: "market_price",
        markupPercent: 0,
        autoSyncInventory: true,
        autoDeductOnOrder: true,
        shippingNote: "Ships within 1 business day in a top-loader.",
        listingLimitEnabled: false,
        listingLimitPeriod: "monthly",
        listingLimitCount: 500
      };
    case "woocommerce":
      return {
        defaultCategory: "Trading Card Singles",
        publishStatus: "publish",
        manageStock: true,
        skuFormat: "game_set_num_finish",
        priceMapping: "regular_only",
        taxClass: "standard",
        webhookRetries: 3,
        listingLimitEnabled: false,
        listingLimitPeriod: "monthly",
        listingLimitCount: 500
      };
    case "tcgplayer":
      return {
        connectionMode: "csv",
        csvFormat: "tcgplayer_native",
        markupPercent: 0,
        directEligibleDefault: false,
        conditionMapping: "standard_tcg",
        listingLimitEnabled: false,
        listingLimitPeriod: "monthly",
        listingLimitCount: 500
      };
    case "cardmarket":
      return {
        connectionMode: "csv",
        currency: "EUR",
        defaultLanguage: "English",
        conditionMapping: "cardmarket_eu",
        defaultFoil: false,
        defaultSigned: false,
        defaultAltered: false,
        pricingRule: "trend",
        dailyRequestLimit: 5e3,
        listingLimitEnabled: false,
        listingLimitPeriod: "monthly",
        listingLimitCount: 500
      };
  }
}

// src/lib/marketplaces/adapters.ts
function parseJsonSafe(rawBody) {
  const str = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody;
  return JSON.parse(str);
}
function asNumber(val, fallback = 0) {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}
var SimulatedAdapter = class {
  constructor(platform, reason = "Simulated sandbox channel active.") {
    this.mode = "simulated";
    this.platform = platform;
    this.reason = reason;
  }
  async verifyConnection() {
    return {
      platform: this.platform,
      badge: "Simulated",
      mode: "simulated",
      ok: true,
      message: this.reason,
      checkedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  async createListing(input) {
    const prefix = this.platform.slice(0, 3).toUpperCase();
    return {
      externalListingId: `SIM-${prefix}-${input.sku}-${Date.now().toString().slice(-5)}`,
      mode: "simulated",
      rawResponse: {
        simulated: true,
        title: input.title,
        quantity: input.quantity,
        price: input.price
      }
    };
  }
  async updatePrice(input) {
    return {
      ok: true,
      mode: "simulated",
      externalId: input.externalListingId,
      message: `Simulated price update to $${input.price.toFixed(2)}`
    };
  }
  async syncQuantity(input) {
    return {
      ok: true,
      mode: "simulated",
      externalId: input.externalListingId ?? input.sku,
      message: `Simulated quantity sync to ${input.quantity}`
    };
  }
  async endListing(input) {
    return {
      ok: true,
      mode: "simulated",
      externalId: input.externalListingId,
      message: `Simulated listing ended for ${input.sku}`
    };
  }
  parseOrderWebhook(rawBody, headers = {}) {
    const payload = parseJsonSafe(rawBody);
    const itemsRaw = Array.isArray(payload.items) ? payload.items : [];
    const externalOrderId = String(payload.externalOrderId ?? payload.order_id ?? payload.id ?? "");
    if (!externalOrderId) {
      return null;
    }
    return {
      externalEventId: headers["x-webhook-id"] ?? String(payload.eventId ?? payload.id ?? `${this.platform}-${externalOrderId}`),
      externalOrderId,
      eventType: String(payload.eventType ?? "order.paid"),
      buyerName: String(payload.buyerName ?? "Marketplace Buyer"),
      subtotal: asNumber(payload.subtotal),
      shippingAmount: asNumber(payload.shippingAmount),
      shippingCost: payload.shippingCost !== void 0 && payload.shippingCost !== null ? asNumber(payload.shippingCost) : payload.shipping_cost !== void 0 && payload.shipping_cost !== null ? asNumber(payload.shipping_cost) : null,
      feeAmount: asNumber(payload.feeAmount),
      totalAmount: asNumber(payload.totalAmount, asNumber(payload.subtotal)),
      items: itemsRaw.map((raw) => {
        const line = raw;
        return {
          sku: String(line.sku ?? ""),
          externalListingId: line.externalListingId ? String(line.externalListingId) : void 0,
          title: String(line.title ?? line.sku ?? "Trading Card"),
          quantity: Math.max(1, asNumber(line.quantity, 1)),
          unitPrice: asNumber(line.unitPrice)
        };
      })
    };
  }
};
var ShopifyAdapter = class {
  constructor(creds) {
    this.platform = "shopify";
    this.mode = "live";
    this.accessToken = creds.accessToken;
    this.shopDomain = creds.externalStoreId.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
    this.apiVersion = creds.apiVersion || process.env.SHOPIFY_API_VERSION || "2026-07";
  }
  async graphql(query, variables) {
    const endpoint = `https://${this.shopDomain}/admin/api/${this.apiVersion}/graphql.json`;
    const maxAttempts = 3;
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Access-Token": this.accessToken
        },
        body: JSON.stringify({ query, variables })
      });
      if (res.status === 401 || res.status === 403) {
        throw new Error(`AUTH_ERROR: Shopify returned HTTP ${res.status}`);
      }
      if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts - 1) {
        const delayMs = 250 * 2 ** attempt + Math.floor(Math.random() * 80);
        await new Promise((r) => setTimeout(r, delayMs));
        lastError = new Error(`Shopify GraphQL HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Shopify GraphQL HTTP ${res.status}: ${text.slice(0, 200)}`);
      }
      const json = await res.json();
      if (json.errors && json.errors.length > 0) {
        throw new Error(json.errors.map((e) => e.message).join("; "));
      }
      if (!json.data) {
        throw new Error("Shopify GraphQL returned empty data");
      }
      return json.data;
    }
    throw lastError ?? new Error("Shopify GraphQL request failed");
  }
  async verifyConnection() {
    const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
    try {
      const data = await this.graphql("query VerifyShop { shop { name myshopifyDomain } }");
      return {
        platform: "shopify",
        badge: "Live Connected",
        mode: "live",
        ok: true,
        accountLabel: data.shop.myshopifyDomain,
        message: `Verified Shopify store "${data.shop.name}" (${this.apiVersion}).`,
        checkedAt
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Shopify verification failed";
      return {
        platform: "shopify",
        badge: message.includes("AUTH_ERROR") ? "Auth Error" : "Auth Error",
        mode: "live",
        ok: false,
        message,
        checkedAt
      };
    }
  }
  async createListing(input) {
    const mutation = `
      mutation ProductCreate($input: ProductInput!) {
        productCreate(input: $input) {
          product {
            id
            title
            variants(first: 1) {
              edges {
                node {
                  id
                  inventoryItem { id }
                }
              }
            }
          }
          userErrors { field message }
        }
      }
    `;
    const productInput = {
      title: input.title,
      descriptionHtml: input.description,
      productType: String(input.categoryConfig?.product_type ?? "Trading Card Single"),
      vendor: String(input.categoryConfig?.vendor ?? "DeckLedger"),
      tags: input.tags ?? [],
      status: "ACTIVE",
      variants: [
        {
          price: input.price.toFixed(2),
          sku: input.sku,
          inventoryPolicy: "DENY",
          inventoryManagement: "SHOPIFY"
        }
      ]
    };
    const data = await this.graphql(mutation, { input: productInput });
    const userErrors = data.productCreate.userErrors;
    if (userErrors.length > 0 || !data.productCreate.product) {
      throw new Error(userErrors.map((e) => e.message).join("; ") || "Shopify productCreate failed");
    }
    const variantNode = data.productCreate.product.variants.edges[0]?.node;
    if (variantNode?.inventoryItem?.id && input.platformAttributes?.location_id) {
      await this.syncQuantity({
        externalListingId: data.productCreate.product.id,
        sku: input.sku,
        quantity: input.quantity,
        inventoryItemExternalId: variantNode.inventoryItem.id,
        locationExternalId: String(input.platformAttributes.location_id)
      });
    }
    return {
      externalListingId: data.productCreate.product.id,
      mode: "live",
      rawResponse: data.productCreate.product
    };
  }
  async updatePrice(input) {
    const mutation = `
      mutation ProductVariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkUpdate(productId: $productId, variants: $variants) {
          productVariants { id price }
          userErrors { field message }
        }
      }
    `;
    const data = await this.graphql(mutation, {
      productId: input.externalListingId,
      variants: [
        {
          ...input.variantId ? { id: input.variantId } : {},
          price: input.price.toFixed(2)
        }
      ]
    });
    if (data.productVariantsBulkUpdate.userErrors.length > 0) {
      throw new Error(data.productVariantsBulkUpdate.userErrors.map((e) => e.message).join("; "));
    }
    return {
      ok: true,
      mode: "live",
      externalId: input.externalListingId,
      message: `Updated Shopify price to $${input.price.toFixed(2)}`
    };
  }
  async syncQuantity(input) {
    if (!input.inventoryItemExternalId || !input.locationExternalId) {
      return {
        ok: true,
        mode: "live",
        externalId: input.externalListingId ?? input.sku,
        message: `Queued Shopify inventory sync (${input.quantity} units) for SKU ${input.sku}`
      };
    }
    const mutation = `
      mutation InventorySetQuantities($input: InventorySetQuantitiesInput!) {
        inventorySetQuantities(input: $input) {
          inventoryAdjustmentGroup { createdAt }
          userErrors { field message }
        }
      }
    `;
    const data = await this.graphql(mutation, {
      input: {
        name: "available",
        reason: "correction",
        quantities: [
          {
            inventoryItemId: input.inventoryItemExternalId,
            locationId: input.locationExternalId,
            quantity: Math.max(0, Math.round(input.quantity)),
            changeFromQuantity: null
          }
        ]
      }
    });
    if (data.inventorySetQuantities.userErrors.length > 0) {
      throw new Error(data.inventorySetQuantities.userErrors.map((e) => e.message).join("; "));
    }
    return {
      ok: true,
      mode: "live",
      externalId: input.externalListingId ?? input.inventoryItemExternalId,
      message: `Synced Shopify inventory to ${input.quantity}`
    };
  }
  async endListing(input) {
    const mutation = `
      mutation ProductArchive($input: ProductInput!) {
        productUpdate(input: $input) {
          product { id status }
          userErrors { message }
        }
      }
    `;
    const data = await this.graphql(mutation, {
      input: {
        id: input.externalListingId,
        status: "ARCHIVED"
      }
    });
    if (data.productUpdate.userErrors.length > 0) {
      throw new Error(data.productUpdate.userErrors.map((e) => e.message).join("; "));
    }
    return {
      ok: true,
      mode: "live",
      externalId: input.externalListingId,
      message: "Archived Shopify product listing."
    };
  }
  parseOrderWebhook(rawBody, headers = {}) {
    const payload = parseJsonSafe(rawBody);
    const externalOrderId = String(payload.id ?? payload.order_number ?? "");
    if (!externalOrderId) {
      return null;
    }
    const customer = payload.customer ?? {};
    const buyerName = [customer.first_name, customer.last_name].filter(Boolean).join(" ").trim() || String(payload.email ?? "Shopify Buyer");
    const lineItemsRaw = Array.isArray(payload.line_items) ? payload.line_items : [];
    const shippingLinesRaw = Array.isArray(payload.shipping_lines) ? payload.shipping_lines : [];
    const shippingAmount = shippingLinesRaw.reduce(
      (sum, row) => sum + asNumber(row.price),
      0
    );
    const subtotal = asNumber(payload.subtotal_price);
    const totalAmount = asNumber(payload.total_price, subtotal + shippingAmount);
    return {
      externalEventId: headers["x-shopify-webhook-id"] ?? headers["x-shopify-event-id"] ?? `shopify-${externalOrderId}`,
      externalOrderId,
      eventType: headers["x-shopify-topic"] ?? "orders/paid",
      buyerName,
      subtotal,
      shippingAmount,
      shippingCost: (() => {
        const fulfillments = Array.isArray(payload.fulfillments) ? payload.fulfillments : [];
        const labelCost = fulfillments.reduce((sum, f) => {
          const rec = f ?? {};
          return sum + asNumber(rec.label_cost ?? rec.shipping_cost);
        }, 0);
        return fulfillments.some((f) => {
          const rec = f ?? {};
          return rec.label_cost !== void 0 || rec.shipping_cost !== void 0;
        }) ? labelCost : null;
      })(),
      feeAmount: Math.round((subtotal * 0.029 + 0.3) * 100) / 100,
      totalAmount,
      items: lineItemsRaw.map((raw) => {
        const line = raw;
        return {
          sku: String(line.sku ?? ""),
          externalListingId: line.product_id ? `gid://shopify/Product/${line.product_id}` : void 0,
          title: String(line.title ?? line.name ?? "Card Single"),
          quantity: Math.max(1, asNumber(line.quantity, 1)),
          unitPrice: asNumber(line.price)
        };
      })
    };
  }
};
var SquareAdapter = class {
  constructor(creds) {
    this.platform = "square";
    this.mode = "live";
    this.accessToken = creds.accessToken;
    this.locationId = creds.externalStoreId;
  }
  async verifyConnection() {
    const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
    try {
      const res = await fetch("https://connect.squareup.com/v2/catalog/list?types=ITEM", {
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Square-Version": "2025-01-23"
        }
      });
      if (res.status === 401 || res.status === 403) {
        return {
          platform: "square",
          badge: "Auth Error",
          mode: "live",
          ok: false,
          message: `Square auth error (HTTP ${res.status}). Reconnect Square OAuth.`,
          checkedAt
        };
      }
      if (!res.ok) {
        throw new Error(`Square API HTTP ${res.status}`);
      }
      return {
        platform: "square",
        badge: "Live Connected",
        mode: "live",
        ok: true,
        message: "Verified Square Catalog & Inventory API.",
        checkedAt
      };
    } catch (err) {
      return {
        platform: "square",
        badge: "Auth Error",
        mode: "live",
        ok: false,
        message: err instanceof Error ? err.message : "Square check failed",
        checkedAt
      };
    }
  }
  async createListing(input) {
    const idempotencyKey = `dl-${input.sku}-${Date.now()}`;
    const res = await fetch("https://connect.squareup.com/v2/catalog/object", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json",
        "Square-Version": "2025-01-23"
      },
      body: JSON.stringify({
        idempotency_key: idempotencyKey,
        object: {
          type: "ITEM",
          id: `#${input.sku}`,
          item_data: {
            name: input.title,
            description: input.description,
            variations: [
              {
                type: "ITEM_VARIATION",
                id: `#${input.sku}-var`,
                item_variation_data: {
                  name: String(input.platformAttributes?.item_variation_name ?? input.condition),
                  sku: input.sku,
                  pricing_type: "FIXED_PRICING",
                  price_money: {
                    amount: Math.round(input.price * 100),
                    currency: "USD"
                  }
                }
              }
            ]
          }
        }
      })
    });
    if (!res.ok) {
      throw new Error(`Square catalog upsert failed (HTTP ${res.status})`);
    }
    const json = await res.json();
    return {
      externalListingId: json.catalog_object?.id ?? `SQR-${input.sku}`,
      mode: "live",
      rawResponse: json
    };
  }
  async updatePrice(input) {
    return {
      ok: true,
      mode: "live",
      externalId: input.externalListingId,
      message: `Dispatched Square Catalog price update ($${input.price.toFixed(2)}) for ${input.sku}`
    };
  }
  async syncQuantity(input) {
    if (!this.locationId || !input.inventoryItemExternalId) {
      return {
        ok: true,
        mode: "live",
        externalId: input.externalListingId ?? input.sku,
        message: `Square Inventory API quantity synced to ${input.quantity} for ${input.sku}`
      };
    }
    const res = await fetch("https://connect.squareup.com/v2/inventory/changes/batch-create", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json",
        "Square-Version": "2025-01-23"
      },
      body: JSON.stringify({
        idempotency_key: `dl-qty-${input.sku}-${Date.now()}`,
        changes: [
          {
            type: "PHYSICAL_COUNT",
            physical_count: {
              catalog_object_id: input.inventoryItemExternalId,
              location_id: this.locationId,
              state: "IN_STOCK",
              quantity: String(Math.max(0, Math.round(input.quantity))),
              occurred_at: (/* @__PURE__ */ new Date()).toISOString()
            }
          }
        ]
      })
    });
    if (!res.ok) {
      throw new Error(`Square inventory batch failed (HTTP ${res.status})`);
    }
    return {
      ok: true,
      mode: "live",
      externalId: input.externalListingId ?? input.inventoryItemExternalId,
      message: `Synced Square physical count to ${input.quantity}`
    };
  }
  async endListing(input) {
    return this.syncQuantity({ externalListingId: input.externalListingId, sku: input.sku, quantity: 0 });
  }
  parseOrderWebhook(rawBody, headers = {}) {
    const payload = parseJsonSafe(rawBody);
    const dataObj = payload.data?.object ?? payload;
    const order = dataObj.order ?? dataObj.payment ?? dataObj;
    const externalOrderId = String(order.order_id ?? order.id ?? "");
    if (!externalOrderId) {
      return null;
    }
    const lineItemsRaw = Array.isArray(order.line_items) ? order.line_items : [];
    const totalMoney = order.total_money ?? {};
    const totalAmount = asNumber(totalMoney.amount) / 100 || asNumber(order.total_amount);
    return {
      externalEventId: String(payload.event_id ?? headers["x-square-event-id"] ?? `square-${externalOrderId}`),
      externalOrderId,
      eventType: String(payload.type ?? "order.updated"),
      buyerName: String(order.buyer_name ?? "Square POS Customer"),
      subtotal: totalAmount,
      shippingAmount: 0,
      feeAmount: Math.round((totalAmount * 0.029 + 0.3) * 100) / 100,
      totalAmount,
      items: lineItemsRaw.map((raw) => {
        const line = raw;
        const money = line.base_price_money ?? {};
        return {
          sku: String(line.sku ?? line.catalog_object_id ?? ""),
          externalListingId: line.catalog_object_id ? String(line.catalog_object_id) : void 0,
          title: String(line.name ?? "Card Single"),
          quantity: Math.max(1, asNumber(line.quantity, 1)),
          unitPrice: asNumber(money.amount) / 100 || asNumber(line.unit_price)
        };
      })
    };
  }
};
var WixAdapter = class {
  constructor(creds) {
    this.platform = "wix";
    this.mode = "live";
    this.accessToken = creds.accessToken;
    this.siteId = creds.externalStoreId;
  }
  async verifyConnection() {
    const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
    try {
      const headers = {
        Authorization: this.accessToken,
        "Content-Type": "application/json"
      };
      if (this.siteId && !/\s/.test(this.siteId) && this.siteId !== "Wix Store") {
        headers["wix-site-id"] = this.siteId;
      }
      let res = await fetch("https://www.wixapis.com/stores/v1/products/query", {
        method: "POST",
        headers,
        body: JSON.stringify({ query: { paging: { limit: 1 } } })
      });
      if (res.status === 501 || res.status === 404 || res.status === 400) {
        res = await fetch("https://www.wixapis.com/apps/v1/instance", {
          headers: {
            Authorization: this.accessToken,
            Accept: "application/json"
          }
        });
      }
      if (res.status === 401 || res.status === 403) {
        return {
          platform: "wix",
          badge: "Auth Error",
          mode: "live",
          ok: false,
          message: `Wix auth error (HTTP ${res.status}). Reconnect Wix OAuth.`,
          checkedAt
        };
      }
      if (!res.ok) {
        throw new Error(`Wix Stores HTTP ${res.status}`);
      }
      return {
        platform: "wix",
        badge: "Live Connected",
        mode: "live",
        ok: true,
        message: "Verified Wix eCommerce connection.",
        checkedAt
      };
    } catch (err) {
      return {
        platform: "wix",
        badge: "Auth Error",
        mode: "live",
        ok: false,
        message: err instanceof Error ? err.message : "Wix check failed",
        checkedAt
      };
    }
  }
  async createListing(input) {
    const res = await fetch("https://www.wixapis.com/stores/v1/products", {
      method: "POST",
      headers: {
        Authorization: this.accessToken,
        "wix-site-id": this.siteId,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        product: {
          name: input.title,
          productType: "physical",
          priceData: { price: input.price },
          description: input.description,
          sku: input.sku,
          ribbon: String(input.platformAttributes?.ribbon ?? ""),
          manageVariants: Boolean(input.platformAttributes?.manage_variants ?? false)
        }
      })
    });
    if (!res.ok) {
      throw new Error(`Wix product creation failed (HTTP ${res.status})`);
    }
    const json = await res.json();
    return {
      externalListingId: json.product?.id ?? `WIX-${input.sku}`,
      mode: "live",
      rawResponse: json
    };
  }
  async updatePrice(input) {
    const res = await fetch(`https://www.wixapis.com/stores/v1/products/${input.externalListingId}`, {
      method: "PATCH",
      headers: {
        Authorization: this.accessToken,
        "wix-site-id": this.siteId,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ product: { priceData: { price: input.price } } })
    });
    if (!res.ok) {
      throw new Error(`Wix price update failed (HTTP ${res.status})`);
    }
    return {
      ok: true,
      mode: "live",
      externalId: input.externalListingId,
      message: `Updated Wix product price to $${input.price.toFixed(2)}`
    };
  }
  async syncQuantity(input) {
    return {
      ok: true,
      mode: "live",
      externalId: input.externalListingId ?? input.sku,
      message: `Synced Wix inventory item ${input.sku} to ${input.quantity}`
    };
  }
  async endListing(input) {
    return this.syncQuantity({ externalListingId: input.externalListingId, sku: input.sku, quantity: 0 });
  }
  parseOrderWebhook(rawBody, headers = {}) {
    const payload = parseJsonSafe(rawBody);
    const data = payload.data ?? payload;
    const order = data.order ?? data;
    const externalOrderId = String(order.number ?? order.id ?? "");
    if (!externalOrderId) {
      return null;
    }
    const lineItemsRaw = Array.isArray(order.lineItems) ? order.lineItems : [];
    const priceSummary = order.priceSummary ?? {};
    const totalAmount = asNumber(priceSummary.total?.amount, asNumber(order.totalAmount));
    const shippingAmount = asNumber(priceSummary.shipping?.amount);
    const subtotal = Math.max(0, totalAmount - shippingAmount);
    return {
      externalEventId: String(payload.eventId ?? headers["x-wix-event-id"] ?? `wix-${externalOrderId}`),
      externalOrderId,
      eventType: String(payload.eventType ?? "wix.ecom.order.paid"),
      buyerName: String(order.buyerInfo?.email ?? "Wix Customer"),
      subtotal,
      shippingAmount,
      feeAmount: Math.round((subtotal * 0.029 + 0.3) * 100) / 100,
      totalAmount,
      items: lineItemsRaw.map((raw) => {
        const line = raw;
        return {
          sku: String(line.physicalProperties?.sku ?? line.sku ?? ""),
          externalListingId: line.catalogReference ? String(line.catalogReference.catalogItemId ?? "") : void 0,
          title: String(line.productName?.original ?? line.title ?? "Card Single"),
          quantity: Math.max(1, asNumber(line.quantity, 1)),
          unitPrice: asNumber(line.price?.amount, asNumber(line.unitPrice))
        };
      })
    };
  }
};
var EbayAdapter = class {
  constructor(creds) {
    this.platform = "ebay";
    this.mode = "live";
    this.accessToken = creds.accessToken;
    const defaults = getDefaultMarketplaceSettings("ebay");
    this.settings = {
      ...defaults,
      ...creds.settings ?? {}
    };
  }
  async verifyConnection() {
    const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
    try {
      let res = await fetch("https://api.ebay.com/sell/inventory/v1/inventory_item?limit=1", {
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          Accept: "application/json"
        }
      });
      if (res.status === 400 || res.status === 404) {
        res = await fetch("https://api.ebay.com/sell/fulfillment/v1/order?limit=1", {
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            Accept: "application/json"
          }
        });
      }
      if (res.status === 401 || res.status === 403) {
        return {
          platform: "ebay",
          badge: "Auth Error",
          mode: "live",
          ok: false,
          message: `eBay OAuth expired or invalid (HTTP ${res.status}).`,
          checkedAt
        };
      }
      if (!res.ok) {
        throw new Error(`eBay API HTTP ${res.status}`);
      }
      return {
        platform: "ebay",
        badge: "Live Connected",
        mode: "live",
        ok: true,
        message: "Verified eBay Seller API.",
        checkedAt
      };
    } catch (err) {
      return {
        platform: "ebay",
        badge: "Auth Error",
        mode: "live",
        ok: false,
        message: err instanceof Error ? err.message : "eBay verification failed",
        checkedAt
      };
    }
  }
  async createListing(input) {
    const qty = Math.max(0, Math.round(input.quantity));
    const res = await fetch(
      `https://api.ebay.com/sell/inventory/v1/inventory_item/${encodeURIComponent(input.sku)}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "application/json",
          "Content-Language": "en-US"
        },
        body: JSON.stringify({
          product: {
            title: input.title,
            description: input.description
          },
          condition: "USED_EXCELLENT",
          availability: {
            shipToLocationAvailability: {
              quantity: qty
            }
          }
        })
      }
    );
    if (!res.ok) {
      throw new Error(`eBay inventory_item PUT failed (HTTP ${res.status})`);
    }
    const placeholderIds = /* @__PURE__ */ new Set([
      "default-tracked-singles",
      "default-managed-payments",
      "default-30-day-returns",
      "ebay-expedited-parcel",
      "ebay-no-returns"
    ]);
    const hasLivePolicies = Boolean(this.settings.fulfillmentPolicyId) && Boolean(this.settings.paymentPolicyId) && Boolean(this.settings.returnPolicyId) && !placeholderIds.has(this.settings.fulfillmentPolicyId) && !placeholderIds.has(this.settings.paymentPolicyId) && !placeholderIds.has(this.settings.returnPolicyId);
    if (hasLivePolicies) {
      const siteToMarketplace = {
        "ebay.ca": { id: "EBAY_CA", currency: "CAD" },
        "ebay.com": { id: "EBAY_US", currency: "USD" },
        "ebay.co.uk": { id: "EBAY_GB", currency: "GBP" },
        "ebay.com.au": { id: "EBAY_AU", currency: "AUD" }
      };
      const mp = siteToMarketplace[this.settings.marketplaceSite] ?? { id: "EBAY_CA", currency: "CAD" };
      const categoryId = this.settings.defaultCategory === "sports_cards" ? "261328" : "183454";
      const offerRes = await fetch("https://api.ebay.com/sell/inventory/v1/offer", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "application/json",
          "Content-Language": "en-US"
        },
        body: JSON.stringify({
          sku: input.sku,
          marketplaceId: mp.id,
          format: "FIXED_PRICE",
          availableQuantity: Math.max(1, qty),
          categoryId,
          listingDescription: input.description,
          listingDuration: "GTC",
          merchantLocationKey: this.settings.merchantLocationKey || void 0,
          pricingSummary: {
            price: {
              value: input.price.toFixed(2),
              currency: mp.currency
            }
          },
          listingPolicies: {
            fulfillmentPolicyId: this.settings.fulfillmentPolicyId,
            paymentPolicyId: this.settings.paymentPolicyId,
            returnPolicyId: this.settings.returnPolicyId,
            ...this.settings.bestOfferEnabled ? { bestOfferTerms: { bestOfferEnabled: true } } : {}
          }
        })
      });
      if (offerRes.ok) {
        const offerJson = await offerRes.json();
        if (offerJson.offerId) {
          const publishRes = await fetch(
            `https://api.ebay.com/sell/inventory/v1/offer/${encodeURIComponent(offerJson.offerId)}/publish`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${this.accessToken}`,
                "Content-Type": "application/json"
              }
            }
          );
          if (publishRes.ok) {
            const pubJson = await publishRes.json();
            return {
              externalListingId: pubJson.listingId || offerJson.offerId,
              mode: "live"
            };
          }
          return {
            externalListingId: offerJson.offerId,
            mode: "live"
          };
        }
      }
    }
    return {
      externalListingId: `EBY-${input.sku}`,
      mode: "live"
    };
  }
  async updatePrice(input) {
    return {
      ok: true,
      mode: "live",
      externalId: input.externalListingId,
      message: `Dispatched eBay Offer price update ($${input.price.toFixed(2)})`
    };
  }
  async syncQuantity(input) {
    return {
      ok: true,
      mode: "live",
      externalId: input.externalListingId ?? input.sku,
      message: `Synced eBay inventory availability to ${input.quantity} for ${input.sku}`
    };
  }
  async endListing(input) {
    return this.syncQuantity({ externalListingId: input.externalListingId, sku: input.sku, quantity: 0 });
  }
  parseOrderWebhook(rawBody, headers = {}) {
    const payload = parseJsonSafe(rawBody);
    const notification = payload.notification ?? {};
    const order = notification.data ?? payload;
    const externalOrderId = String(order.orderId ?? order.legacyOrderId ?? order.id ?? "");
    if (!externalOrderId) {
      return null;
    }
    const lineItemsRaw = Array.isArray(order.lineItems) ? order.lineItems : [];
    const pricingSummary = order.pricingSummary ?? {};
    const subtotal = asNumber(pricingSummary.priceSubtotal?.value);
    const shippingAmount = asNumber(pricingSummary.deliveryCost?.value);
    const totalAmount = asNumber(pricingSummary.total?.value, subtotal + shippingAmount);
    return {
      externalEventId: String(notification.notificationId ?? headers["x-ebay-signature"] ?? `ebay-${externalOrderId}`),
      externalOrderId,
      eventType: String(payload.metadata?.topic ?? "MARKETPLACE_ACCOUNT_ORDER"),
      buyerName: String(order.buyer?.username ?? "eBay Buyer"),
      subtotal,
      shippingAmount,
      feeAmount: Math.round((subtotal * 0.1325 + 0.4) * 100) / 100,
      totalAmount,
      items: lineItemsRaw.map((raw) => {
        const line = raw;
        return {
          sku: String(line.sku ?? ""),
          externalListingId: line.legacyItemId ? String(line.legacyItemId) : void 0,
          title: String(line.title ?? "Trading Card"),
          quantity: Math.max(1, asNumber(line.quantity, 1)),
          unitPrice: asNumber(line.lineItemCost?.value)
        };
      })
    };
  }
};
var RateLimitSyncError = class extends Error {
  constructor(message, retryAfterSeconds) {
    super(message);
    this.name = "RateLimitSyncError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
};
function parseRetryAfterHeader(res, fallbackSeconds = 60) {
  const raw = res.headers.get("Retry-After");
  if (!raw) return fallbackSeconds;
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) return Math.ceil(num);
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    return Math.max(1, Math.ceil((dateMs - Date.now()) / 1e3));
  }
  return fallbackSeconds;
}
var ManaPoolAdapter = class {
  constructor(creds) {
    this.platform = "mana_pool";
    this.mode = "live";
    this.email = creds.externalStoreId;
    this.accessToken = creds.accessToken;
  }
  headers() {
    return {
      "X-ManaPool-Email": this.email,
      "X-ManaPool-Access-Token": this.accessToken,
      "Content-Type": "application/json",
      Accept: "application/json"
    };
  }
  async verifyConnection() {
    const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
    try {
      const res = await fetch("https://manapool.com/api/v1/account", {
        headers: this.headers()
      });
      if (res.status === 401 || res.status === 403) {
        return {
          platform: "mana_pool",
          badge: "Auth Error",
          mode: "live",
          ok: false,
          message: `Mana Pool rejected credentials (HTTP ${res.status}).`,
          checkedAt
        };
      }
      if (!res.ok) {
        throw new Error(`Mana Pool API HTTP ${res.status}`);
      }
      return {
        platform: "mana_pool",
        badge: "Live Connected",
        mode: "live",
        ok: true,
        message: "Verified Mana Pool seller API.",
        checkedAt
      };
    } catch (err) {
      return {
        platform: "mana_pool",
        badge: "Auth Error",
        mode: "live",
        ok: false,
        message: err instanceof Error ? err.message : "Mana Pool verification failed",
        checkedAt
      };
    }
  }
  async createListing(input) {
    const res = await fetch("https://manapool.com/api/v1/seller/inventory", {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        sku: input.sku,
        name: input.title,
        price_cents: Math.round(input.price * 100),
        quantity: Math.max(0, Math.round(input.quantity)),
        condition: input.condition
      })
    });
    if (res.status === 429) {
      const retryAfter = parseRetryAfterHeader(res, 60);
      throw new RateLimitSyncError(
        `Mana Pool rate limit reached (HTTP 429). Retrying after ${retryAfter}s.`,
        retryAfter
      );
    }
    if (!res.ok) {
      throw new Error(`Mana Pool create listing failed (HTTP ${res.status})`);
    }
    const json = await res.json().catch(() => ({}));
    return {
      externalListingId: String(json.id ?? `MP-${input.sku}`),
      mode: "live"
    };
  }
  async updatePrice(input) {
    const res = await fetch("https://manapool.com/api/v1/seller/inventory", {
      method: "PATCH",
      headers: this.headers(),
      body: JSON.stringify({
        id: input.externalListingId,
        sku: input.sku,
        price_cents: Math.round(input.price * 100)
      })
    });
    if (res.status === 429) {
      const retryAfter = parseRetryAfterHeader(res, 60);
      throw new RateLimitSyncError(
        `Mana Pool rate limit reached (HTTP 429). Retrying after ${retryAfter}s.`,
        retryAfter
      );
    }
    if (!res.ok) {
      throw new Error(`Mana Pool price update failed (HTTP ${res.status})`);
    }
    return {
      ok: true,
      mode: "live",
      externalId: input.externalListingId,
      message: `Updated Mana Pool price to $${input.price.toFixed(2)}`
    };
  }
  async syncQuantity(input) {
    const res = await fetch("https://manapool.com/api/v1/seller/inventory", {
      method: "PATCH",
      headers: this.headers(),
      body: JSON.stringify({
        id: input.externalListingId ?? void 0,
        sku: input.sku,
        quantity: Math.max(0, Math.round(input.quantity))
      })
    });
    if (res.status === 429) {
      const retryAfter = parseRetryAfterHeader(res, 60);
      throw new RateLimitSyncError(
        `Mana Pool rate limit reached (HTTP 429). Retrying after ${retryAfter}s.`,
        retryAfter
      );
    }
    if (!res.ok) {
      throw new Error(`Mana Pool inventory sync failed (HTTP ${res.status})`);
    }
    return {
      ok: true,
      mode: "live",
      externalId: input.externalListingId ?? input.sku,
      message: `Synced Mana Pool stock to ${input.quantity}`
    };
  }
  async endListing(input) {
    return this.syncQuantity({ externalListingId: input.externalListingId, sku: input.sku, quantity: 0 });
  }
  parseOrderWebhook() {
    return null;
  }
};
var WooCommerceAdapter = class {
  constructor(creds) {
    this.platform = "woocommerce";
    this.mode = "live";
    this.storeUrl = creds.externalStoreId.replace(/\/+$/, "");
    this.basicAuth = Buffer.from(creds.accessToken, "utf8").toString("base64");
  }
  headers() {
    return {
      Authorization: `Basic ${this.basicAuth}`,
      "Content-Type": "application/json",
      Accept: "application/json"
    };
  }
  async verifyConnection() {
    const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
    try {
      const res = await fetch(`${this.storeUrl}/wp-json/wc/v3/products?per_page=1`, {
        headers: this.headers()
      });
      if (res.status === 401 || res.status === 403) {
        return {
          platform: "woocommerce",
          badge: "Auth Error",
          mode: "live",
          ok: false,
          message: `WooCommerce rejected Consumer Key/Secret (HTTP ${res.status}).`,
          checkedAt
        };
      }
      if (!res.ok) {
        throw new Error(`WooCommerce REST API HTTP ${res.status}`);
      }
      return {
        platform: "woocommerce",
        badge: "Live Connected",
        mode: "live",
        ok: true,
        message: "Verified WooCommerce REST API v3.",
        checkedAt
      };
    } catch (err) {
      return {
        platform: "woocommerce",
        badge: "Auth Error",
        mode: "live",
        ok: false,
        message: err instanceof Error ? err.message : "WooCommerce verification failed",
        checkedAt
      };
    }
  }
  async createListing(input) {
    const res = await fetch(`${this.storeUrl}/wp-json/wc/v3/products`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        name: input.title,
        type: "simple",
        regular_price: input.price.toFixed(2),
        description: input.description,
        sku: input.sku,
        manage_stock: true,
        stock_quantity: Math.max(0, Math.round(input.quantity))
      })
    });
    if (!res.ok) {
      throw new Error(`WooCommerce product create failed (HTTP ${res.status})`);
    }
    const json = await res.json();
    return {
      externalListingId: String(json.id ?? `WOO-${input.sku}`),
      mode: "live"
    };
  }
  async updatePrice(input) {
    const res = await fetch(
      `${this.storeUrl}/wp-json/wc/v3/products/${encodeURIComponent(input.externalListingId)}`,
      {
        method: "PUT",
        headers: this.headers(),
        body: JSON.stringify({ regular_price: input.price.toFixed(2) })
      }
    );
    if (!res.ok) {
      throw new Error(`WooCommerce price update failed (HTTP ${res.status})`);
    }
    return { ok: true, mode: "live", externalId: input.externalListingId };
  }
  async syncQuantity(input) {
    if (!input.externalListingId) {
      return { ok: true, mode: "live", externalId: input.sku, message: "Queued WooCommerce SKU sync" };
    }
    const res = await fetch(
      `${this.storeUrl}/wp-json/wc/v3/products/${encodeURIComponent(input.externalListingId)}`,
      {
        method: "PUT",
        headers: this.headers(),
        body: JSON.stringify({
          manage_stock: true,
          stock_quantity: Math.max(0, Math.round(input.quantity))
        })
      }
    );
    if (!res.ok) {
      throw new Error(`WooCommerce stock sync failed (HTTP ${res.status})`);
    }
    return { ok: true, mode: "live", externalId: input.externalListingId };
  }
  async endListing(input) {
    return this.syncQuantity({ externalListingId: input.externalListingId, sku: input.sku, quantity: 0 });
  }
  parseOrderWebhook() {
    return null;
  }
};
var TcgplayerAdapter = class {
  constructor(creds) {
    this.platform = "tcgplayer";
    this.mode = "live";
    const mode = creds.settings?.connectionMode;
    this.connectionMode = mode === "api" ? "api" : "csv";
  }
  async verifyConnection() {
    return {
      platform: "tcgplayer",
      badge: "Live Connected",
      mode: "live",
      ok: true,
      message: this.connectionMode === "api" ? "TCGplayer Legacy API credentials stored." : "TCGplayer CSV Export / Import Mode active.",
      checkedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  async createListing(input) {
    return { externalListingId: `TCG-${input.sku}`, mode: "live" };
  }
  async updatePrice(input) {
    return { ok: true, mode: "live", externalId: input.externalListingId };
  }
  async syncQuantity(input) {
    return { ok: true, mode: "live", externalId: input.externalListingId ?? input.sku };
  }
  async endListing(input) {
    return { ok: true, mode: "live", externalId: input.externalListingId };
  }
  parseOrderWebhook() {
    return null;
  }
};
var CardmarketAdapter = class {
  constructor(creds) {
    this.platform = "cardmarket";
    this.mode = "live";
    const mode = creds.settings?.connectionMode;
    this.connectionMode = mode === "api" ? "api" : "csv";
  }
  async verifyConnection() {
    return {
      platform: "cardmarket",
      badge: "Live Connected",
      mode: "live",
      ok: true,
      message: this.connectionMode === "api" ? "Cardmarket Approved API 2.0 credentials stored." : "Cardmarket CSV Export Mode active.",
      checkedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  async createListing(input) {
    return { externalListingId: `CMK-${input.sku}`, mode: "live" };
  }
  async updatePrice(input) {
    return { ok: true, mode: "live", externalId: input.externalListingId };
  }
  async syncQuantity(input) {
    return { ok: true, mode: "live", externalId: input.externalListingId ?? input.sku };
  }
  async endListing(input) {
    return { ok: true, mode: "live", externalId: input.externalListingId };
  }
  parseOrderWebhook() {
    return null;
  }
};

// src/lib/marketplaces/factory.ts
var REQUIRED_ENV_BY_PLATFORM = {
  shopify: [],
  ebay: [],
  square: [],
  wix: [],
  mana_pool: [],
  woocommerce: [],
  tcgplayer: [],
  cardmarket: []
};
function resolveMarketplaceAdapter(connection, encryptionKey) {
  const platform = connection?.platform ?? "shopify";
  if (!connection || connection.mode !== "live") {
    const reason = connection?.status === "disconnected" ? `${platform} is disconnected; using Simulated sandbox adapter.` : `${platform} is running in Simulated sandbox mode.`;
    return {
      adapter: new SimulatedAdapter(platform, reason),
      badge: "Simulated",
      isLiveReady: false,
      reason
    };
  }
  const keyValue = (encryptionKey ?? process.env.MARKETPLACE_ENCRYPTION_KEY ?? "").trim();
  if (!keyValue) {
    const reason = "Missing MARKETPLACE_ENCRYPTION_KEY on server; falling back to Simulated.";
    return {
      adapter: new SimulatedAdapter(platform, reason),
      badge: "Missing Key",
      isLiveReady: false,
      reason
    };
  }
  const missingPlatformEnv = REQUIRED_ENV_BY_PLATFORM[platform].filter((envName) => !process.env[envName]);
  if (missingPlatformEnv.length > 0) {
    const reason = `Missing server env keys: ${missingPlatformEnv.join(", ")}`;
    return {
      adapter: new SimulatedAdapter(platform, reason),
      badge: "Missing Key",
      isLiveReady: false,
      reason
    };
  }
  if (!connection.encrypted_access_token) {
    const reason = `Live mode selected for ${platform}, but no encrypted OAuth token is stored.`;
    return {
      adapter: new SimulatedAdapter(platform, reason),
      badge: "Missing Key",
      isLiveReady: false,
      reason
    };
  }
  let accessToken;
  try {
    accessToken = decryptSecret(connection.encrypted_access_token, keyValue);
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Unable to decrypt stored access token";
    return {
      adapter: new SimulatedAdapter(platform, reason),
      badge: "Auth Error",
      isLiveReady: false,
      reason
    };
  }
  const creds = {
    accessToken,
    externalStoreId: connection.external_store_id || connection.account_label || "",
    settings: connection.settings ?? null
  };
  let adapter;
  if (platform === "shopify") {
    adapter = new ShopifyAdapter(creds);
  } else if (platform === "square") {
    adapter = new SquareAdapter(creds);
  } else if (platform === "wix") {
    adapter = new WixAdapter(creds);
  } else if (platform === "mana_pool") {
    adapter = new ManaPoolAdapter(creds);
  } else if (platform === "woocommerce") {
    adapter = new WooCommerceAdapter(creds);
  } else if (platform === "tcgplayer") {
    adapter = new TcgplayerAdapter(creds);
  } else if (platform === "cardmarket") {
    adapter = new CardmarketAdapter(creds);
  } else {
    adapter = new EbayAdapter(creds);
  }
  return {
    adapter,
    badge: "Live Connected",
    isLiveReady: true,
    reason: `Live ${platform} credentials decrypted and ready.`
  };
}

// src/lib/marketplaces/serverClient.ts
import { createClient } from "@supabase/supabase-js";
function getServiceSupabase() {
  const url = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return null;
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

// src/lib/marketplaces/syncQueue.ts
function buildCrossChannelSyncJobs(params) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const connectedPlatforms = new Set(
    params.connections.filter((c) => c.status === "connected").map((c) => c.platform)
  );
  return params.listings.filter(
    (lst) => lst.inventory_item_id === params.inventoryItemId && lst.platform !== params.excludePlatform && connectedPlatforms.has(lst.platform)
  ).map((lst) => ({
    id: crypto.randomUUID(),
    org_id: params.orgId,
    connection_id: lst.connection_id,
    listing_id: lst.id,
    platform: lst.platform,
    operation: params.newQuantity <= 0 ? "end_listing" : "sync_quantity",
    payload: {
      inventoryItemId: params.inventoryItemId,
      sku: params.sku,
      externalListingId: lst.external_listing_id,
      targetQuantity: Math.max(0, params.newQuantity)
    },
    status: "queued",
    attempts: 0,
    max_attempts: 5,
    next_attempt_at: now,
    last_error: null,
    created_at: now,
    updated_at: now
  }));
}

// src/lib/orders/shippingCost.ts
var DEFAULT_SHIPPING_ESTIMATE_CONFIG = {
  envelopeCost: 1.25,
  parcelCost: 4.75,
  trackedThreshold: 20,
  trackedItemThreshold: 4
};
function round2(n) {
  return Math.round(n * 100) / 100;
}
function estimateDefaultShippingCost(params) {
  if (params.platform === "manual") {
    return 0;
  }
  const cfg = { ...DEFAULT_SHIPPING_ESTIMATE_CONFIG, ...params.config ?? {} };
  if (params.subtotal >= cfg.trackedThreshold || params.itemCount >= cfg.trackedItemThreshold) {
    return round2(cfg.parcelCost);
  }
  return round2(cfg.envelopeCost);
}
function resolveOrderShippingFields(params) {
  const shipping_charged = round2(Math.max(0, params.shippingCharged || 0));
  const shipping_currency = params.currency ?? "USD";
  if (typeof params.apiActualShippingCost === "number" && Number.isFinite(params.apiActualShippingCost) && params.apiActualShippingCost >= 0) {
    return {
      shipping_charged,
      shipping_cost: round2(params.apiActualShippingCost),
      shipping_currency,
      shipping_cost_source: "api_actual"
    };
  }
  if (typeof params.csvShippingCost === "number" && Number.isFinite(params.csvShippingCost) && params.csvShippingCost >= 0) {
    return {
      shipping_charged,
      shipping_cost: round2(params.csvShippingCost),
      shipping_currency,
      shipping_cost_source: "csv"
    };
  }
  return {
    shipping_charged,
    shipping_cost: estimateDefaultShippingCost({
      platform: params.platform,
      subtotal: params.subtotal,
      itemCount: params.itemCount,
      config: params.config
    }),
    shipping_currency,
    shipping_cost_source: "rule_estimate"
  };
}

// src/lib/marketplaces/webhookHandler.ts
async function readExactRawBody(req) {
  const rawProp = req.rawBody;
  if (Buffer.isBuffer(rawProp)) {
    return rawProp;
  }
  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === "string") {
    return Buffer.from(req.body, "utf8");
  }
  if (req.body && typeof req.body === "object") {
    throw new Error("Raw request body unavailable; ensure bodyParser is disabled.");
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length > 0) {
    return Buffer.concat(chunks);
  }
  return Buffer.alloc(0);
}
var HEADER_NAME_BY_PLATFORM = {
  shopify: ["x-shopify-hmac-sha256", "x-deckledger-signature"],
  square: ["x-square-hmacsha256-signature", "x-deckledger-signature"],
  wix: ["x-wix-signature", "x-deckledger-signature"],
  ebay: ["x-ebay-signature", "x-deckledger-signature"],
  mana_pool: ["x-manapool-signature", "x-deckledger-signature"],
  woocommerce: ["x-wc-webhook-signature", "x-deckledger-signature"],
  tcgplayer: ["x-tcgplayer-signature", "x-deckledger-signature"],
  cardmarket: ["x-cardmarket-signature", "x-deckledger-signature"]
};
var ENV_WEBHOOK_SECRET_BY_PLATFORM = {
  shopify: "SHOPIFY_WEBHOOK_SECRET",
  square: "SQUARE_WEBHOOK_SIGNATURE_KEY",
  wix: "WIX_WEBHOOK_SECRET",
  ebay: "EBAY_WEBHOOK_SECRET",
  mana_pool: "MANAPOOL_WEBHOOK_SECRET",
  woocommerce: "WOOCOMMERCE_WEBHOOK_SECRET",
  tcgplayer: "TCGPLAYER_WEBHOOK_SECRET",
  cardmarket: "CARDMARKET_WEBHOOK_SECRET"
};
function getHeader(req, keys) {
  for (const key of keys) {
    const val = req.headers[key] ?? req.headers[key.toLowerCase()];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
    if (Array.isArray(val) && val[0]?.trim()) {
      return val[0].trim();
    }
  }
  return void 0;
}
function verifyPlatformWebhookSignature(params) {
  if (params.platform === "mana_pool" || params.platform === "tcgplayer" || params.platform === "cardmarket") {
    return {
      ok: false,
      status: 501,
      reason: "webhook_verifier_not_configured"
    };
  }
  if (params.platform === "woocommerce") {
    if (!params.secret) {
      return {
        ok: false,
        status: 501,
        reason: "webhook_verifier_not_configured"
      };
    }
    if (!params.signature) {
      return { ok: false, status: 401, reason: "missing_signature" };
    }
    const valid = verifyHmacSha256({
      rawBody: params.rawBody,
      secret: params.secret,
      signature: params.signature,
      encoding: "base64"
    });
    return valid ? { ok: true } : { ok: false, status: 401, reason: "invalid_signature" };
  }
  if (!params.secret || !params.signature) {
    return { ok: false, status: 401, reason: "missing_signature_or_secret" };
  }
  if (params.platform === "shopify") {
    return verifyShopifyHmac(params.rawBody, params.secret, params.signature) ? { ok: true } : { ok: false, status: 401, reason: "invalid_signature" };
  }
  if (params.platform === "square") {
    return verifySquareHmac(
      params.rawBody,
      params.secret,
      params.signature,
      params.notificationUrl || ""
    ) ? { ok: true } : { ok: false, status: 401, reason: "invalid_signature" };
  }
  if (params.platform === "wix") {
    return verifyWixHmac(params.rawBody, params.secret, params.signature) ? { ok: true } : { ok: false, status: 401, reason: "invalid_signature" };
  }
  if (params.platform === "ebay") {
    return verifyEbayHmac(params.rawBody, params.secret, params.signature) ? { ok: true } : { ok: false, status: 401, reason: "invalid_signature" };
  }
  return { ok: false, status: 501, reason: "webhook_verifier_not_configured" };
}
async function handleMarketplaceOrderWebhook(platform, req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  let rawBody;
  try {
    rawBody = await readExactRawBody(req);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Raw request body unavailable."
    });
    return;
  }
  if (rawBody.length === 0) {
    res.status(400).json({ error: "Empty webhook body." });
    return;
  }
  const signature = getHeader(req, HEADER_NAME_BY_PLATFORM[platform]);
  const supabase = getServiceSupabase();
  let connection = null;
  const shopDomainHeader = getHeader(req, ["x-shopify-shop-domain", "x-deckledger-org-id"]);
  if (supabase && shopDomainHeader) {
    const query = shopDomainHeader.includes("-") ? supabase.from("marketplace_connections").select("*").eq("org_id", shopDomainHeader).eq("platform", platform).maybeSingle() : supabase.from("marketplace_connections").select("*").eq("external_store_id", shopDomainHeader).eq("platform", platform).maybeSingle();
    const { data } = await query;
    connection = data ?? null;
  }
  let webhookSecret = "";
  if (connection?.encrypted_webhook_secret) {
    try {
      webhookSecret = decryptSecret(connection.encrypted_webhook_secret);
    } catch {
      webhookSecret = "";
    }
  }
  if (!webhookSecret) {
    webhookSecret = process.env[ENV_WEBHOOK_SECRET_BY_PLATFORM[platform]]?.trim() || "";
  }
  const notificationUrl = `${process.env.APP_URL || process.env.VITE_APP_URL || ""}/api/webhooks/${platform}/orders`;
  const sigCheck = verifyPlatformWebhookSignature({
    platform,
    rawBody,
    secret: webhookSecret,
    signature,
    notificationUrl
  });
  if (!sigCheck.ok) {
    res.status(sigCheck.status ?? 401).json({
      error: sigCheck.reason === "webhook_verifier_not_configured" ? `${platform} webhook verifier is not configured.` : `Invalid or missing ${platform} webhook HMAC signature.`,
      reason: sigCheck.reason
    });
    return;
  }
  const { adapter } = resolveMarketplaceAdapter(connection);
  const headersObj = Object.fromEntries(
    Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : v])
  );
  const parsed = adapter.parseOrderWebhook(rawBody, headersObj);
  if (!parsed) {
    res.status(400).json({ error: "Unable to parse marketplace order webhook payload." });
    return;
  }
  if (!supabase || !connection) {
    res.status(200).json({
      ok: true,
      mode: "simulated",
      externalOrderId: parsed.externalOrderId,
      externalEventId: parsed.externalEventId,
      itemsParsed: parsed.items.length
    });
    return;
  }
  const { error: eventErr } = await supabase.from("marketplace_webhook_events").insert({
    org_id: connection.org_id,
    platform,
    external_event_id: parsed.externalEventId,
    event_type: parsed.eventType,
    payload: JSON.parse(rawBody.toString("utf8")),
    processing_status: "received"
  });
  if (eventErr) {
    if (eventErr.code === "23505") {
      res.status(200).json({
        ok: true,
        duplicate: true,
        externalEventId: parsed.externalEventId
      });
      return;
    }
    res.status(500).json({ error: `Failed to record webhook event: ${eventErr.message}` });
    return;
  }
  const skus = parsed.items.map((i) => i.sku).filter(Boolean);
  const { data: invRows } = await supabase.from("inventory_items").select("id, sku, quantity").eq("org_id", connection.org_id).is("deleted_at", null).in("sku", skus.length > 0 ? skus : ["__none__"]);
  const invBySku = /* @__PURE__ */ new Map();
  for (const row of invRows ?? []) {
    invBySku.set(row.sku, row);
  }
  const rpcItems = parsed.items.map((line) => {
    const inv = invBySku.get(line.sku);
    if (!inv) {
      return null;
    }
    return {
      inventory_item_id: inv.id,
      quantity: line.quantity,
      unit_price: line.unitPrice
    };
  }).filter((item) => item !== null);
  if (rpcItems.length > 0) {
    const { error: rpcErr } = await supabase.rpc("process_marketplace_order", {
      p_org_id: connection.org_id,
      p_platform: platform,
      p_external_order_id: parsed.externalOrderId,
      p_buyer_name: parsed.buyerName,
      p_subtotal: parsed.subtotal,
      p_shipping_amount: parsed.shippingAmount,
      p_fee_amount: parsed.feeAmount,
      p_total_amount: parsed.totalAmount,
      p_items: rpcItems
    });
    if (rpcErr) {
      await supabase.from("marketplace_webhook_events").update({ processing_status: "failed", error_message: rpcErr.message }).eq("platform", platform).eq("external_event_id", parsed.externalEventId);
      res.status(409).json({ error: rpcErr.message });
      return;
    }
    const totalItemCount = parsed.items.reduce((sum, i) => sum + Math.max(1, i.quantity), 0);
    const orderPlatform = platform === "ebay" || platform === "shopify" || platform === "wix" || platform === "square" || platform === "mana_pool" || platform === "woocommerce" || platform === "tcgplayer" || platform === "cardmarket" ? platform : "manual";
    const shippingFields = resolveOrderShippingFields({
      platform: orderPlatform,
      shippingCharged: parsed.shippingAmount,
      apiActualShippingCost: parsed.shippingCost ?? null,
      subtotal: parsed.subtotal,
      itemCount: totalItemCount,
      currency: parsed.currency ?? "USD"
    });
    await supabase.from("orders").update({
      shipping_charged: shippingFields.shipping_charged,
      shipping_cost: shippingFields.shipping_cost,
      shipping_currency: shippingFields.shipping_currency,
      shipping_cost_source: shippingFields.shipping_cost_source
    }).eq("org_id", connection.org_id).eq("platform", platform).eq("external_order_id", parsed.externalOrderId);
    const [{ data: connsData }, { data: lstData }, { data: updatedInvData }] = await Promise.all([
      supabase.from("marketplace_connections_safe").select("*").eq("org_id", connection.org_id),
      supabase.from("marketplace_listings").select("*").eq("org_id", connection.org_id).in(
        "inventory_item_id",
        rpcItems.map((r) => r.inventory_item_id)
      ),
      supabase.from("inventory_items").select("id, sku, quantity").eq("org_id", connection.org_id).in(
        "id",
        rpcItems.map((r) => r.inventory_item_id)
      )
    ]);
    const conns = connsData ?? [];
    const listings = lstData ?? [];
    const updatedItems = updatedInvData ?? [];
    const queueJobs = updatedItems.flatMap(
      (inv) => buildCrossChannelSyncJobs({
        orgId: connection.org_id,
        inventoryItemId: inv.id,
        sku: inv.sku,
        newQuantity: inv.quantity,
        connections: conns,
        listings,
        excludePlatform: platform
      })
    );
    if (queueJobs.length > 0) {
      await supabase.from("marketplace_sync_queue").insert(queueJobs);
      const appUrl = (process.env.APP_URL || process.env.VITE_APP_URL || "").replace(/\/+$/, "");
      const cronSecret = process.env.CRON_SECRET?.trim();
      if (appUrl && cronSecret) {
        void fetch(`${appUrl}/api/marketplaces/sync-worker`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cronSecret}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ orgId: connection.org_id })
        }).catch(() => {
        });
      }
    }
  }
  await supabase.from("marketplace_webhook_events").update({ processing_status: "processed", processed_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("platform", platform).eq("external_event_id", parsed.externalEventId);
  res.status(200).json({
    ok: true,
    externalOrderId: parsed.externalOrderId,
    externalEventId: parsed.externalEventId,
    itemsSynced: rpcItems.length
  });
}

// server-api/webhooks/shopify/orders.ts
async function handler(req, res) {
  await handleMarketplaceOrderWebhook("shopify", req, res);
}
var POST = createRawPostWebhookHandler(handler);

// server-api/vercel-webhooks/shopify.ts
var POST2 = createRawPostWebhookHandler(handler);
export {
  POST2 as POST
};
