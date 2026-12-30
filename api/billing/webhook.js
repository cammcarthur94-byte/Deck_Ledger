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

// src/lib/billing/plans.ts
var MONTHLY_SCAN_CAPS = {
  trial: 50,
  starter: 3e3,
  shop_pro: 8e3,
  store: 2e4,
  scale: 5e4
};
var BILLING_PLANS = [
  {
    id: "trial",
    legacyTier: "starter",
    name: "7-Day Trial",
    tagline: "Try AI scanning and slot tracking risk-free for 7 days.",
    monthlyPriceUsd: 0,
    annualMonthlyPriceUsd: 0,
    annualBilledUsd: 0,
    monthlyScanCap: MONTHLY_SCAN_CAPS.trial,
    seats: 1,
    gamesIncluded: "all",
    channelsLabel: "1 marketplace",
    maxChannels: 1,
    activeCardsCap: 250,
    features: [
      "50 AI card scans (hard cap)",
      "1 team seat \xB7 All 16+ games included",
      "Up to 250 active cards \xB7 1 marketplace",
      "Pull sheets, shelf slots & price rules"
    ]
  },
  {
    id: "starter",
    legacyTier: "starter",
    name: "Starter",
    tagline: "For solo sellers & weekend show dealers.",
    monthlyPriceUsd: 19,
    annualMonthlyPriceUsd: 15,
    annualBilledUsd: 180,
    monthlyScanCap: MONTHLY_SCAN_CAPS.starter,
    seats: 1,
    gamesIncluded: "all",
    channelsLabel: "2 marketplaces",
    maxChannels: 2,
    prioritySync: false,
    activeCardsCap: 25e3,
    features: [
      "QR mobile scanning",
      "CSV Hub (exports & templates for all marketplaces)",
      "Basic storage locations",
      "Market repricing across all 16+ games"
    ]
  },
  {
    id: "shop_pro",
    legacyTier: "pro",
    name: "Pro",
    tagline: "For active sellers & growing card shops.",
    monthlyPriceUsd: 49,
    annualMonthlyPriceUsd: 39,
    annualBilledUsd: 468,
    monthlyScanCap: MONTHLY_SCAN_CAPS.shop_pro,
    seats: 3,
    gamesIncluded: "all",
    channelsLabel: "4 marketplaces",
    maxChannels: 4,
    prioritySync: false,
    activeCardsCap: 75e3,
    popular: true,
    features: [
      "Everything in Starter, plus:",
      "Scan & Sift bin rules & printable pull sheets",
      "Full CSV Hub presets (TCGplayer, Mana Pool, ManaBox)",
      "Fee-aware repricing across 4 live marketplaces"
    ]
  },
  {
    id: "store",
    legacyTier: "business",
    name: "Store",
    tagline: "For local game stores & multi-counter shops.",
    monthlyPriceUsd: 99,
    annualMonthlyPriceUsd: 79,
    annualBilledUsd: 948,
    monthlyScanCap: MONTHLY_SCAN_CAPS.store,
    seats: 8,
    gamesIncluded: "all",
    channelsLabel: "All marketplaces",
    maxChannels: null,
    prioritySync: false,
    activeCardsCap: null,
    features: [
      "Everything in Pro, plus:",
      "Multi-room warehouse slots & bulk repricing floors",
      "Profit & loss analytics across all channels",
      "Saved CSV mapping profiles & one-click rollback"
    ],
    comingSoonFeatures: ["Buylist & Trade-In", "Show Mode / Offline POS"]
  },
  {
    id: "scale",
    legacyTier: "scale",
    name: "Scale",
    tagline: "For multi-branch operations & high-volume breakers.",
    monthlyPriceUsd: 249,
    annualMonthlyPriceUsd: 199,
    annualBilledUsd: 2388,
    monthlyScanCap: MONTHLY_SCAN_CAPS.scale,
    seats: 15,
    gamesIncluded: "all",
    channelsLabel: "All + priority",
    maxChannels: null,
    prioritySync: true,
    activeCardsCap: null,
    features: [
      "Everything in Store, plus:",
      "Priority onboarding/migration & multi-branch stock",
      "Fastest sync polling & webhook priority",
      "15 seats with role-based staff activity logs"
    ],
    comingSoonFeatures: ["Buylist & Trade-In", "Show Mode / Offline POS"]
  }
];
var PAID_SUBSCRIPTION_PLANS = BILLING_PLANS.filter((p) => p.id !== "trial");
var SCAN_PACK_ADDON = {
  id: "scan_pack_250",
  name: "Scan Pack 250",
  priceUsd: 5,
  bonusScans: 250,
  description: "+250 bonus AI scans \xB7 Never expires mid-month and rolls over until used."
};
var SCAN_PACK_1000_ADDON = {
  id: "scan_pack_1000",
  name: "Scan Pack 1,000",
  priceUsd: 15,
  bonusScans: 1e3,
  description: "+1,000 bonus AI scans \xB7 Best value for high-volume shops and shows."
};
function toBillingPlanId(planTier) {
  if (planTier === "trial" || planTier === "starter" || planTier === "shop_pro" || planTier === "store" || planTier === "scale") {
    return planTier;
  }
  if (planTier === "pro") return "shop_pro";
  if (planTier === "business") return "store";
  return "starter";
}
function createDefaultOrgBilling(orgId, planTier = "shop_pro", scansUsed = 0, bonusBalance = 0) {
  const now = /* @__PURE__ */ new Date();
  const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1e3);
  const planId = toBillingPlanId(planTier);
  return {
    org_id: orgId,
    plan_id: planId,
    status: planId === "trial" ? "trialing" : "active",
    stripe_customer_id: null,
    stripe_subscription_id: null,
    current_period_start: now.toISOString(),
    current_period_end: periodEnd.toISOString(),
    trial_ends_at: planId === "trial" ? new Date(now.getTime() + 7 * 24 * 60 * 60 * 1e3).toISOString() : null,
    cancel_at_period_end: false,
    scans_used_this_period: scansUsed,
    bonus_scans_balance: bonusBalance,
    inventory_pack_qty: 0,
    updated_at: now.toISOString()
  };
}

// src/lib/billing/serverQuota.ts
var inMemoryBillingStore = /* @__PURE__ */ new Map();
var inMemoryWebhookEventIds = /* @__PURE__ */ new Set();
function mapStripeSubscriptionStatus(raw) {
  switch (String(raw ?? "").toLowerCase()) {
    case "trialing":
      return "trialing";
    case "active":
      return "active";
    case "past_due":
    case "unpaid":
      return "past_due";
    case "canceled":
    case "incomplete_expired":
      return "canceled";
    default:
      return "active";
  }
}
function unixSecToIso(val) {
  if (typeof val === "number" && Number.isFinite(val)) {
    return new Date(val * 1e3).toISOString();
  }
  if (typeof val === "string" && val.trim()) {
    return val;
  }
  return null;
}
async function processStripeWebhookEvent(params) {
  const { event, supabase } = params;
  if (supabase) {
    const { error: insertErr } = await supabase.from("billing_webhook_events").insert({
      stripe_event_id: event.id,
      event_type: event.type
    });
    if (insertErr) {
      if (insertErr.code === "23505") {
        return { duplicate: true, handled: false };
      }
      throw new Error(`Failed to record billing webhook event: ${insertErr.message}`);
    }
  } else {
    if (inMemoryWebhookEventIds.has(event.id)) {
      return { duplicate: true, handled: false };
    }
    inMemoryWebhookEventIds.add(event.id);
  }
  const obj = event.data.object ?? {};
  const metadata = obj.metadata ?? {};
  const orgId = typeof metadata.org_id === "string" ? metadata.org_id.trim() : "";
  try {
    if (event.type === "checkout.session.completed") {
      const mode = String(obj.mode ?? "");
      const purchaseType = String(metadata.purchase_type ?? "");
      const bonusScans = purchaseType === "scan_pack_1000" ? SCAN_PACK_1000_ADDON.bonusScans : purchaseType === "scan_pack_250" ? SCAN_PACK_ADDON.bonusScans : 0;
      if (mode === "payment" && bonusScans > 0 && orgId) {
        if (supabase) {
          const { error } = await supabase.rpc("credit_bonus_scans", {
            p_org_id: orgId,
            p_scans: bonusScans
          });
          if (error) {
            throw new Error(`credit_bonus_scans failed: ${error.message}`);
          }
        } else {
          const cur = inMemoryBillingStore.get(orgId) ?? createDefaultOrgBilling(orgId, "trial", 0, 0);
          cur.bonus_scans_balance += bonusScans;
          cur.updated_at = (/* @__PURE__ */ new Date()).toISOString();
          inMemoryBillingStore.set(orgId, cur);
        }
        return { duplicate: false, handled: true };
      }
      return { duplicate: false, handled: false };
    }
    if (event.type === "customer.subscription.created" || event.type === "customer.subscription.updated") {
      const stripeSubId = typeof obj.id === "string" ? obj.id : null;
      const stripeCustId = typeof obj.customer === "string" ? obj.customer : null;
      const purchaseType = String(metadata.purchase_type ?? "");
      if (purchaseType === "inventory_pack_50k") {
        const itemsObj = obj.items;
        const itemQty = itemsObj?.data?.[0]?.quantity;
        const metaQty = Number(metadata.inventory_pack_qty ?? 0);
        const packQty = Math.max(0, Math.floor(typeof itemQty === "number" ? itemQty : metaQty || 1));
        if (supabase && orgId) {
          const { error } = await supabase.from("org_billing").update({
            inventory_pack_qty: packQty,
            updated_at: (/* @__PURE__ */ new Date()).toISOString()
          }).eq("org_id", orgId);
          if (error) {
            throw new Error(`org_billing inventory pack update failed: ${error.message}`);
          }
          return { duplicate: false, handled: true };
        }
        if (orgId) {
          const existing = inMemoryBillingStore.get(orgId) ?? createDefaultOrgBilling(orgId, "store", 0, 0);
          existing.inventory_pack_qty = packQty;
          existing.updated_at = (/* @__PURE__ */ new Date()).toISOString();
          inMemoryBillingStore.set(orgId, existing);
          return { duplicate: false, handled: true };
        }
        return { duplicate: false, handled: false };
      }
      const planId = toBillingPlanId(
        typeof metadata.plan_id === "string" ? metadata.plan_id : "shop_pro"
      );
      const status = mapStripeSubscriptionStatus(obj.status);
      const periodStart = unixSecToIso(obj.current_period_start);
      const periodEnd = unixSecToIso(obj.current_period_end);
      const cancelAtPeriodEnd = Boolean(obj.cancel_at_period_end);
      if (supabase) {
        let existingRow = null;
        if (orgId) {
          const { data, error } = await supabase.from("org_billing").select("org_id, current_period_start").eq("org_id", orgId).maybeSingle();
          if (error) {
            throw new Error(`org_billing lookup failed: ${error.message}`);
          }
          existingRow = data ?? null;
        } else if (stripeSubId) {
          const { data, error } = await supabase.from("org_billing").select("org_id, current_period_start").eq("stripe_subscription_id", stripeSubId).maybeSingle();
          if (error) {
            throw new Error(`org_billing subscription lookup failed: ${error.message}`);
          }
          existingRow = data ?? null;
        }
        const targetOrgId = orgId || existingRow?.org_id || "";
        if (!targetOrgId) return { duplicate: false, handled: false };
        const isNewPeriod = Boolean(periodStart) && existingRow?.current_period_start !== periodStart;
        const updatePayload = {
          org_id: targetOrgId,
          plan_id: planId,
          status,
          stripe_customer_id: stripeCustId,
          stripe_subscription_id: stripeSubId,
          current_period_start: periodStart,
          current_period_end: periodEnd,
          cancel_at_period_end: cancelAtPeriodEnd,
          updated_at: (/* @__PURE__ */ new Date()).toISOString()
        };
        if (isNewPeriod) {
          updatePayload.scans_used_this_period = 0;
        }
        const { error: upsertErr } = await supabase.from("org_billing").upsert(updatePayload, { onConflict: "org_id" });
        if (upsertErr) {
          throw new Error(`org_billing upsert failed: ${upsertErr.message}`);
        }
        return { duplicate: false, handled: true };
      }
      if (orgId) {
        const existing = inMemoryBillingStore.get(orgId) ?? createDefaultOrgBilling(orgId, planId, 0, 0);
        const isNewPeriod = Boolean(periodStart) && existing.current_period_start !== periodStart;
        existing.plan_id = planId;
        existing.status = status;
        existing.stripe_customer_id = stripeCustId ?? existing.stripe_customer_id;
        existing.stripe_subscription_id = stripeSubId ?? existing.stripe_subscription_id;
        existing.current_period_start = periodStart ?? existing.current_period_start;
        existing.current_period_end = periodEnd ?? existing.current_period_end;
        existing.cancel_at_period_end = cancelAtPeriodEnd;
        if (isNewPeriod) {
          existing.scans_used_this_period = 0;
        }
        existing.updated_at = (/* @__PURE__ */ new Date()).toISOString();
        inMemoryBillingStore.set(orgId, existing);
        return { duplicate: false, handled: true };
      }
      return { duplicate: false, handled: false };
    }
    if (event.type === "customer.subscription.deleted") {
      const stripeSubId = typeof obj.id === "string" ? obj.id : null;
      const purchaseType = String(metadata.purchase_type ?? "");
      if (purchaseType === "inventory_pack_50k") {
        if (supabase && orgId) {
          const { error } = await supabase.from("org_billing").update({
            inventory_pack_qty: 0,
            updated_at: (/* @__PURE__ */ new Date()).toISOString()
          }).eq("org_id", orgId);
          if (error) {
            throw new Error(`org_billing inventory pack cancel failed: ${error.message}`);
          }
          return { duplicate: false, handled: true };
        }
        if (orgId && inMemoryBillingStore.has(orgId)) {
          const existing = inMemoryBillingStore.get(orgId);
          existing.inventory_pack_qty = 0;
          existing.updated_at = (/* @__PURE__ */ new Date()).toISOString();
          return { duplicate: false, handled: true };
        }
        return { duplicate: false, handled: false };
      }
      if (supabase) {
        const query = supabase.from("org_billing").update({
          status: "canceled",
          cancel_at_period_end: false,
          updated_at: (/* @__PURE__ */ new Date()).toISOString()
        });
        if (orgId) {
          const { error } = await query.eq("org_id", orgId);
          if (error) {
            throw new Error(`org_billing cancel failed: ${error.message}`);
          }
        } else if (stripeSubId) {
          const { error } = await query.eq("stripe_subscription_id", stripeSubId);
          if (error) {
            throw new Error(`org_billing subscription cancel failed: ${error.message}`);
          }
        }
        return { duplicate: false, handled: true };
      }
      if (orgId && inMemoryBillingStore.has(orgId)) {
        const existing = inMemoryBillingStore.get(orgId);
        existing.status = "canceled";
        existing.cancel_at_period_end = false;
        existing.updated_at = (/* @__PURE__ */ new Date()).toISOString();
        return { duplicate: false, handled: true };
      }
      return { duplicate: false, handled: false };
    }
    if (event.type === "invoice.payment_failed") {
      const stripeCustId = typeof obj.customer === "string" ? obj.customer : null;
      if (supabase) {
        const query = supabase.from("org_billing").update({ status: "past_due", updated_at: (/* @__PURE__ */ new Date()).toISOString() });
        if (orgId) {
          const { error } = await query.eq("org_id", orgId);
          if (error) {
            throw new Error(`org_billing past_due update failed: ${error.message}`);
          }
        } else if (stripeCustId) {
          const { error } = await query.eq("stripe_customer_id", stripeCustId);
          if (error) {
            throw new Error(`org_billing customer past_due update failed: ${error.message}`);
          }
        }
        return { duplicate: false, handled: true };
      }
      if (orgId && inMemoryBillingStore.has(orgId)) {
        const existing = inMemoryBillingStore.get(orgId);
        existing.status = "past_due";
        existing.updated_at = (/* @__PURE__ */ new Date()).toISOString();
        return { duplicate: false, handled: true };
      }
      return { duplicate: false, handled: false };
    }
    return { duplicate: false, handled: false };
  } catch (err) {
    if (supabase) {
      await supabase.from("billing_webhook_events").delete().eq("stripe_event_id", event.id);
    } else {
      inMemoryWebhookEventIds.delete(event.id);
    }
    throw err;
  }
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

// src/lib/observability/reportError.ts
var SECRET_PATTERNS = [
  [/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]"],
  [/eyJ[A-Za-z0-9\-_]+\.eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]*/g, "[JWT_REDACTED]"],
  [/AIza[0-9A-Za-z\-_]{20,}/g, "[API_KEY_REDACTED]"],
  [/sk_(live|test)_[0-9A-Za-z]{16,}/gi, "[STRIPE_KEY_REDACTED]"],
  [/data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]{32,}/g, "[IMAGE_DATA_REDACTED]"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL_REDACTED]"]
];
var SENSITIVE_KEY_RE = /(token|secret|password|api_?key|authorization|cookie|base64|dataUrl|email|phone)/i;
function scrubSensitiveText(input) {
  let out = input;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}
function scrubErrorMetadata(meta) {
  if (!meta) {
    return void 0;
  }
  const clean = {};
  for (const [key, val] of Object.entries(meta)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      clean[key] = "[REDACTED]";
      continue;
    }
    if (typeof val === "string") {
      clean[key] = val.length > 300 && /^[A-Za-z0-9+/=]+$/.test(val.slice(0, 64)) ? "[BASE64_REDACTED]" : scrubSensitiveText(val);
    } else if (typeof val === "number" || typeof val === "boolean" || val === null) {
      clean[key] = val;
    } else {
      clean[key] = "[OBJECT]";
    }
  }
  return clean;
}
function reportError(error, context, metadata) {
  const errObj = error instanceof Error ? error : new Error(String(error));
  const report = {
    context: scrubSensitiveText(context),
    name: errObj.name || "Error",
    message: scrubSensitiveText(errObj.message || "Unknown error"),
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    metadata: scrubErrorMetadata(metadata)
  };
  if (typeof console !== "undefined" && typeof console.error === "function") {
    console.error("[DeckLedger]", report);
  }
  if (typeof process !== "undefined" && process.env.SENTRY_DSN?.trim()) {
  }
  return report;
}

// server-api/billing/_stripe.ts
import Stripe from "stripe";
var cachedStripe = null;
function getStripeClient() {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new Error("Server billing is not configured: missing STRIPE_SECRET_KEY.");
  }
  if (!cachedStripe) {
    cachedStripe = new Stripe(secretKey);
  }
  return cachedStripe;
}
function getStripeWebhookSecret() {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    throw new Error("Server billing is not configured: missing STRIPE_WEBHOOK_SECRET.");
  }
  return secret;
}

// server-api/billing/webhook.ts
async function readRawBody(req) {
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
async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const signature = req.headers?.["stripe-signature"];
  if (typeof signature !== "string" || !signature.trim()) {
    res.status(400).json({ error: "Missing stripe-signature header." });
    return;
  }
  let event;
  try {
    const stripe = getStripeClient();
    const webhookSecret = getStripeWebhookSecret();
    const rawBody = await readRawBody(req);
    event = stripe.webhooks.constructEvent(
      rawBody,
      signature,
      webhookSecret
    );
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Invalid Stripe webhook signature."
    });
    return;
  }
  try {
    const supabase = getServiceSupabase();
    const result = await processStripeWebhookEvent({ event, supabase });
    res.status(200).json({ received: true, ...result });
  } catch (err) {
    reportError(err, "api/billing/webhook", { eventId: event.id, eventType: event.type });
    res.status(500).json({
      error: err instanceof Error ? err.message : "Failed to process Stripe webhook."
    });
  }
}
var POST = createRawPostWebhookHandler(handler);

// server-api/vercel-webhooks/billing.ts
var POST2 = createRawPostWebhookHandler(handler);
export {
  POST2 as POST
};
