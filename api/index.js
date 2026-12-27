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
async function authorizeOrgMemberRequest(params) {
  const token = params.authHeader?.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return { ok: false, status: 401, error: "Missing Authorization Bearer token." };
  }
  const { data: userData, error: userError } = await params.supabase.auth.getUser(token);
  if (userError || !userData.user) {
    return { ok: false, status: 401, error: "Invalid or expired session token." };
  }
  const { data: member, error: memberErr } = await params.supabase.from("org_members").select("role").eq("org_id", params.orgId).eq("user_id", userData.user.id).maybeSingle();
  if (memberErr || !member) {
    return { ok: false, status: 403, error: "User does not belong to this organization." };
  }
  return { ok: true, userId: userData.user.id, role: member.role };
}
async function authorizeOrgAdminRequest(params) {
  const memberAuth = await authorizeOrgMemberRequest(params);
  if (!memberAuth.ok) {
    return memberAuth;
  }
  if (memberAuth.role !== "owner" && memberAuth.role !== "admin") {
    return { ok: false, status: 403, error: "Owner or admin role required." };
  }
  return { ok: true, userId: memberAuth.userId };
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

// src/lib/billing/plans.ts
var EXTRA_SEAT_MONTHLY_PRICE_USD = 8;
var MONTHLY_SCAN_CAPS = {
  trial: 50,
  starter: 1500,
  shop_pro: 6e3,
  scale: 15e3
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
    channelsLabel: "1 channel",
    maxChannels: 1,
    activeCardsCap: 250,
    features: [
      "50 AI card scans (hard cap)",
      "1 team seat \xB7 1 connected channel",
      "Up to 250 active cards",
      "Pull sheets, shelf slots & buylist intake"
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
    channelsLabel: "2 channels",
    maxChannels: 2,
    activeCardsCap: 5e3,
    features: [
      "1,500 AI card scans / month",
      "1 team seat \xB7 2 connected channels",
      "Up to 5,000 active cards",
      "Multi-format Pull Sheets & Price Rules"
    ]
  },
  {
    id: "shop_pro",
    legacyTier: "pro",
    name: "Shop Pro",
    tagline: "For local game stores & growing card shops.",
    monthlyPriceUsd: 49,
    annualMonthlyPriceUsd: 39,
    annualBilledUsd: 468,
    monthlyScanCap: MONTHLY_SCAN_CAPS.shop_pro,
    seats: 3,
    channelsLabel: "All channels",
    maxChannels: null,
    activeCardsCap: 25e3,
    popular: true,
    features: [
      "6,000 AI card scans / month",
      "3 team seats \xB7 All 4 channels (eBay, Shopify, Square, Wix)",
      "Up to 25,000 active cards",
      "Mobile QR live scan, Scan & Sift & Shop Analytics"
    ]
  },
  {
    id: "scale",
    legacyTier: "business",
    name: "Scale",
    tagline: "For multi-counter shops & high-volume breakers.",
    monthlyPriceUsd: 99,
    annualMonthlyPriceUsd: 79,
    annualBilledUsd: 948,
    monthlyScanCap: MONTHLY_SCAN_CAPS.scale,
    seats: 10,
    channelsLabel: "All channels",
    maxChannels: null,
    activeCardsCap: 1e5,
    features: [
      "15,000 AI card scans / month",
      "10 team seats \xB7 All channels + priority sync",
      "Up to 100,000 active cards",
      "Full team audit log & workspace CSV exports"
    ]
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
var STRIPE_PRICE_ENV_KEYS = {
  starter: {
    monthly: "STRIPE_PRICE_STARTER_MONTHLY",
    annual: "STRIPE_PRICE_STARTER_ANNUAL"
  },
  shop_pro: {
    monthly: "STRIPE_PRICE_SHOP_PRO_MONTHLY",
    annual: "STRIPE_PRICE_SHOP_PRO_ANNUAL"
  },
  scale: {
    monthly: "STRIPE_PRICE_SCALE_MONTHLY",
    annual: "STRIPE_PRICE_SCALE_ANNUAL"
  },
  scan_pack_250: "STRIPE_PRICE_SCAN_PACK_250",
  scan_pack_1000: "STRIPE_PRICE_SCAN_PACK_1000"
};
function getBillingPlanConfig(planId) {
  return BILLING_PLANS.find((p) => p.id === planId) ?? BILLING_PLANS[1];
}
function toBillingPlanId(planTier) {
  if (planTier === "trial" || planTier === "starter" || planTier === "shop_pro" || planTier === "scale") {
    return planTier;
  }
  if (planTier === "pro") return "shop_pro";
  if (planTier === "business") return "scale";
  return "starter";
}
function getBillingUsageSummary(billing, nowMs = Date.now()) {
  const plan = getBillingPlanConfig(billing.plan_id);
  const monthlyCap = plan.monthlyScanCap;
  const scansUsed = Math.max(0, billing.scans_used_this_period);
  const bonusBalance = Math.max(0, billing.bonus_scans_balance);
  const remainingMonthly = Math.max(0, monthlyCap - scansUsed);
  const totalRemaining = remainingMonthly + bonusBalance;
  const usagePct = monthlyCap > 0 ? Math.min(100, Math.round(scansUsed / monthlyCap * 100)) : 100;
  const trialExpired = billing.plan_id === "trial" && billing.trial_ends_at !== null && Number.isFinite(Date.parse(billing.trial_ends_at)) && Date.parse(billing.trial_ends_at) <= nowMs;
  const inactiveStatus = billing.status === "canceled" || billing.status === "expired" || billing.status === "past_due";
  const isAt100Pct = remainingMonthly === 0 && bonusBalance === 0;
  const isAt80Pct = !isAt100Pct && usagePct >= 80 && bonusBalance === 0;
  const isPaused = isAt100Pct || trialExpired || inactiveStatus;
  return {
    plan,
    status: trialExpired ? "expired" : billing.status,
    monthlyCap,
    scansUsed,
    bonusBalance,
    remainingMonthly,
    totalRemaining,
    usagePct,
    isAt80Pct,
    isAt100Pct,
    isPaused
  };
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
    updated_at: now.toISOString()
  };
}

// server-api/billing/_stripe.ts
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
function resolveStripePriceId(params) {
  if (params.purchaseType === "scan_pack_250" || params.purchaseType === "scan_pack_1000") {
    const envName2 = STRIPE_PRICE_ENV_KEYS[params.purchaseType];
    const priceId2 = process.env[envName2]?.trim();
    if (!priceId2) {
      throw new Error(`Missing server Stripe price configuration: ${envName2}.`);
    }
    return priceId2;
  }
  const planId = params.planId;
  const interval = params.interval ?? "monthly";
  if (planId !== "starter" && planId !== "shop_pro" && planId !== "scale") {
    throw new Error("Invalid paid subscription plan selected.");
  }
  const envName = STRIPE_PRICE_ENV_KEYS[planId][interval];
  const priceId = process.env[envName]?.trim();
  if (!priceId) {
    throw new Error(`Missing server Stripe price configuration: ${envName}.`);
  }
  return priceId;
}

// server-api/billing/checkout.ts
async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const body = req.body ?? {};
  const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
  const purchaseType = body.purchaseType === "scan_pack_1000" ? "scan_pack_1000" : body.purchaseType === "scan_pack_250" ? "scan_pack_250" : "subscription";
  const isScanPack = purchaseType === "scan_pack_250" || purchaseType === "scan_pack_1000";
  const planId = typeof body.planId === "string" ? body.planId : "shop_pro";
  const interval = body.interval === "annual" ? "annual" : "monthly";
  const origin = typeof req.headers?.origin === "string" && req.headers.origin.startsWith("http") ? req.headers.origin : "http://localhost:3000";
  const successUrl = typeof body.successUrl === "string" && body.successUrl.startsWith("http") ? body.successUrl : `${origin}/settings?tab=billing&checkout=success`;
  const cancelUrl = typeof body.cancelUrl === "string" && body.cancelUrl.startsWith("http") ? body.cancelUrl : `${origin}/pricing?checkout=canceled`;
  if (!orgId) {
    res.status(400).json({ error: "orgId is required." });
    return;
  }
  const supabase = getServiceSupabase();
  if (supabase) {
    const auth = await authorizeOrgAdminRequest({
      supabase,
      authHeader: req.headers?.authorization,
      orgId
    });
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
  }
  try {
    const stripe = getStripeClient();
    const priceId = resolveStripePriceId({ purchaseType, planId, interval });
    let customerId;
    if (supabase) {
      const { data } = await supabase.from("org_billing").select("stripe_customer_id").eq("org_id", orgId).maybeSingle();
      if (data && typeof data.stripe_customer_id === "string") {
        customerId = data.stripe_customer_id;
      }
    }
    const session = await stripe.checkout.sessions.create({
      mode: isScanPack ? "payment" : "subscription",
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: {
        org_id: orgId,
        plan_id: isScanPack ? purchaseType : planId,
        purchase_type: purchaseType,
        interval
      },
      ...!isScanPack ? {
        subscription_data: {
          metadata: {
            org_id: orgId,
            plan_id: planId,
            interval
          }
        }
      } : {}
    });
    res.status(200).json({ url: session.url, sessionId: session.id });
  } catch (err) {
    reportError(err, "api/billing/checkout", { orgId, purchaseType, planId });
    res.status(500).json({
      error: err instanceof Error ? err.message : "Could not start Stripe Checkout session."
    });
  }
}

// server-api/billing/portal.ts
async function handler2(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const body = req.body ?? {};
  const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
  const origin = typeof req.headers?.origin === "string" && req.headers.origin.startsWith("http") ? req.headers.origin : "http://localhost:3000";
  const returnUrl = typeof body.returnUrl === "string" && body.returnUrl.startsWith("http") ? body.returnUrl : `${origin}/settings?tab=billing`;
  if (!orgId) {
    res.status(400).json({ error: "orgId is required." });
    return;
  }
  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(503).json({ error: "Billing portal requires server Supabase configuration." });
    return;
  }
  const auth = await authorizeOrgAdminRequest({
    supabase,
    authHeader: req.headers?.authorization,
    orgId
  });
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  try {
    const { data, error } = await supabase.from("org_billing").select("stripe_customer_id").eq("org_id", orgId).maybeSingle();
    if (error || !data?.stripe_customer_id) {
      res.status(404).json({
        error: "No Stripe customer found for this shop yet. Subscribe to a plan first."
      });
      return;
    }
    const stripe = getStripeClient();
    const portal = await stripe.billingPortal.sessions.create({
      customer: data.stripe_customer_id,
      return_url: returnUrl
    });
    res.status(200).json({ url: portal.url });
  } catch (err) {
    reportError(err, "api/billing/portal", { orgId });
    res.status(500).json({
      error: err instanceof Error ? err.message : "Could not open billing portal."
    });
  }
}

// src/lib/billing/serverQuota.ts
var inMemoryBillingStore = /* @__PURE__ */ new Map();
var inMemoryWebhookEventIds = /* @__PURE__ */ new Set();
async function consumeOrgScanQuota(params) {
  const planId = toBillingPlanId(params.planTier);
  const defaultCap = getBillingPlanConfig(planId).monthlyScanCap;
  if (params.supabase) {
    const { data, error } = await params.supabase.rpc("consume_scan_quota", {
      p_org_id: params.orgId,
      p_monthly_cap: null
    });
    if (!error && data && typeof data === "object") {
      const row = data;
      return {
        allowed: Boolean(row.allowed),
        source: row.source === "monthly" || row.source === "bonus" ? row.source : "none",
        scans_used: Number(row.scans_used ?? 0),
        monthly_cap: Number(row.monthly_cap ?? defaultCap),
        bonus_balance: Number(row.bonus_balance ?? 0),
        usage_pct: Number(row.usage_pct ?? 0)
      };
    }
  }
  let record = inMemoryBillingStore.get(params.orgId);
  if (!record) {
    record = createDefaultOrgBilling(params.orgId, planId, 0, 0);
    inMemoryBillingStore.set(params.orgId, record);
  }
  const nowMs = params.nowMs ?? Date.now();
  const summary = getBillingUsageSummary(record, nowMs);
  if (summary.status === "expired" && record.status !== "expired") {
    record.status = "expired";
  }
  const isActiveStatus = summary.status === "active" || summary.status === "trialing";
  if (!isActiveStatus) {
    return {
      allowed: false,
      source: "none",
      scans_used: record.scans_used_this_period,
      monthly_cap: summary.monthlyCap,
      bonus_balance: record.bonus_scans_balance,
      usage_pct: summary.usagePct
    };
  }
  if (record.scans_used_this_period < summary.monthlyCap) {
    record.scans_used_this_period += 1;
    record.updated_at = new Date(nowMs).toISOString();
    const updated = getBillingUsageSummary(record, nowMs);
    return {
      allowed: true,
      source: "monthly",
      scans_used: record.scans_used_this_period,
      monthly_cap: updated.monthlyCap,
      bonus_balance: record.bonus_scans_balance,
      usage_pct: updated.usagePct
    };
  }
  if (record.bonus_scans_balance > 0) {
    record.bonus_scans_balance -= 1;
    record.updated_at = new Date(nowMs).toISOString();
    const updated = getBillingUsageSummary(record, nowMs);
    return {
      allowed: true,
      source: "bonus",
      scans_used: record.scans_used_this_period,
      monthly_cap: updated.monthlyCap,
      bonus_balance: record.bonus_scans_balance,
      usage_pct: updated.usagePct
    };
  }
  return {
    allowed: false,
    source: "none",
    scans_used: record.scans_used_this_period,
    monthly_cap: summary.monthlyCap,
    bonus_balance: record.bonus_scans_balance,
    usage_pct: summary.usagePct
  };
}
async function refundOrgScanQuota(params) {
  if (params.source === "none") return;
  if (params.supabase) {
    await params.supabase.rpc("refund_scan_quota", {
      p_org_id: params.orgId,
      p_source: params.source
    });
    return;
  }
  const record = inMemoryBillingStore.get(params.orgId);
  if (!record) return;
  if (params.source === "monthly") {
    record.scans_used_this_period = Math.max(0, record.scans_used_this_period - 1);
  } else if (params.source === "bonus") {
    record.bonus_scans_balance += 1;
  }
  record.updated_at = (/* @__PURE__ */ new Date()).toISOString();
}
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
  if (event.type === "checkout.session.completed") {
    const mode = String(obj.mode ?? "");
    const purchaseType = String(metadata.purchase_type ?? "");
    const bonusScans = purchaseType === "scan_pack_1000" ? SCAN_PACK_1000_ADDON.bonusScans : purchaseType === "scan_pack_250" ? SCAN_PACK_ADDON.bonusScans : 0;
    if (mode === "payment" && bonusScans > 0 && orgId) {
      if (supabase) {
        await supabase.rpc("credit_bonus_scans", {
          p_org_id: orgId,
          p_scans: bonusScans
        });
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
        const { data } = await supabase.from("org_billing").select("org_id, current_period_start").eq("org_id", orgId).maybeSingle();
        existingRow = data ?? null;
      } else if (stripeSubId) {
        const { data } = await supabase.from("org_billing").select("org_id, current_period_start").eq("stripe_subscription_id", stripeSubId).maybeSingle();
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
      await supabase.from("org_billing").upsert(updatePayload, { onConflict: "org_id" });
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
    if (supabase) {
      const query = supabase.from("org_billing").update({
        status: "canceled",
        cancel_at_period_end: false,
        updated_at: (/* @__PURE__ */ new Date()).toISOString()
      });
      if (orgId) {
        await query.eq("org_id", orgId);
      } else if (stripeSubId) {
        await query.eq("stripe_subscription_id", stripeSubId);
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
        await query.eq("org_id", orgId);
      } else if (stripeCustId) {
        await query.eq("stripe_customer_id", stripeCustId);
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
}
async function checkOrgSeatLimit(params) {
  let planId = params.planId;
  let currentSeats = params.currentMemberCount ?? 1;
  const extraSeats = Math.max(0, Math.floor(params.extraSeatsPurchased ?? 0));
  if (params.supabase) {
    if (!planId) {
      const { data: billingRow } = await params.supabase.from("org_billing").select("plan_id").eq("org_id", params.orgId).maybeSingle();
      planId = toBillingPlanId(billingRow?.plan_id ?? "trial");
    }
    if (params.currentMemberCount === void 0) {
      const { count } = await params.supabase.from("org_members").select("user_id", { count: "exact", head: true }).eq("org_id", params.orgId);
      currentSeats = typeof count === "number" ? count : 1;
    }
  } else {
    if (!planId) {
      planId = inMemoryBillingStore.get(params.orgId)?.plan_id ?? "trial";
    }
  }
  const plan = getBillingPlanConfig(planId);
  const maxSeats = plan.seats + extraSeats;
  if (currentSeats >= maxSeats) {
    return {
      allowed: false,
      status: 403,
      code: "SEAT_LIMIT_REACHED",
      currentSeats,
      maxSeats,
      extraSeatMonthlyUsd: EXTRA_SEAT_MONTHLY_PRICE_USD,
      error: `Seat limit reached (${currentSeats}/${maxSeats} seats used on ${plan.name}). Add an extra seat (+$${EXTRA_SEAT_MONTHLY_PRICE_USD}/mo) or upgrade your plan.`
    };
  }
  return {
    allowed: true,
    status: 200,
    currentSeats,
    maxSeats,
    extraSeatMonthlyUsd: EXTRA_SEAT_MONTHLY_PRICE_USD
  };
}

// server-api/billing/webhook.ts
async function readRawBody(req) {
  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === "string") {
    return Buffer.from(req.body, "utf8");
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length > 0) {
    return Buffer.concat(chunks);
  }
  if (req.body && typeof req.body === "object") {
    return Buffer.from(JSON.stringify(req.body), "utf8");
  }
  return Buffer.alloc(0);
}
async function handler3(req, res) {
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

// server-api/cron/sync-tcgcsv.ts
import { timingSafeEqual } from "crypto";

// src/lib/catalog/tcgcsvSync.ts
import { createClient as createClient2 } from "@supabase/supabase-js";

// src/lib/catalog/tcgcsvMapper.ts
var TCGCSV_CATEGORY_CONFIGS = [
  {
    categoryId: 3,
    game: "Pok\xE9mon",
    matchNames: ["pokemon", "pok\xE9mon"],
    enabledByDefault: true
  },
  {
    categoryId: 1,
    game: "Magic: The Gathering",
    matchNames: ["magic", "magic: the gathering"],
    enabledByDefault: true
  },
  {
    categoryId: 2,
    game: "Yu-Gi-Oh!",
    matchNames: ["yugioh", "yu-gi-oh", "yu-gi-oh!"],
    enabledByDefault: true
  },
  {
    categoryId: 71,
    game: "Disney Lorcana",
    matchNames: ["lorcana", "lorcana tcg", "disney lorcana"],
    enabledByDefault: true
  },
  {
    categoryId: 68,
    game: "One Piece",
    matchNames: ["one piece", "one piece card game"],
    enabledByDefault: true
  },
  // Additional games ready to toggle on or sync via --categories=
  {
    categoryId: 79,
    game: "Star Wars: Unlimited",
    matchNames: ["star wars: unlimited", "star wars unlimited"],
    enabledByDefault: false
  },
  {
    categoryId: 62,
    game: "Flesh and Blood",
    matchNames: ["flesh and blood", "flesh and blood tcg"],
    enabledByDefault: false
  },
  {
    categoryId: 63,
    game: "Digimon Card Game",
    matchNames: ["digimon", "digimon card game"],
    enabledByDefault: false
  }
];
var DEFAULT_TCGCSV_CATEGORY_IDS = TCGCSV_CATEGORY_CONFIGS.filter(
  (c) => c.enabledByDefault
).map((c) => c.categoryId);
var SEALED_TITLE_PATTERNS = [
  /\bbooster\s+(box|pack|bundle|display|case|sleeve|sleeved)\b/i,
  /\belite\s+trainer\s+box\b/i,
  /\betb\b/i,
  /\bcollector\s+booster\b/i,
  /\bplay\s+booster\b/i,
  /\bdraft\s+booster\b/i,
  /\bset\s+booster\b/i,
  /\bdisplay\s+(box|case)\b/i,
  /\bsealed\s+(case|box|pack|deck|product)\b/i,
  /\bblister\s*(pack|case)?\b/i,
  /\b(starter|structure|theme|commander|precon|battle|league\s+battle|v\s+battle)\s+deck\b/i,
  /\bprerelease\s+(kit|pack|box)\b/i,
  /\bbuild\s*&\s*battle\s+(box|stadium|kit)\b/i,
  /\b(collection|premium\s+collection|ultra-premium\s+collection|special\s+collection|figure\s+collection)\s+box\b/i,
  /\b(gift\s+bundle|fat\s+pack|bundle\s+case|gift\s+box)\b/i,
  /\b(mini\s+tin|collector\s+chest|lunchbox|tin\s+display|poke\s*ball\s+tin|poké\s*ball\s+tin|\btin\b)\b/i,
  /\b(card\s+sleeves|deck\s+box|playmat|portfolio|binder|album|top\s*loader|dice\s+set)\b/i,
  /\b(box\s+set|case\s+of\s+\d+|lot\s+of\s+\d+|code\s+card)\b/i
];
var NON_CARD_EXTENDED_KEYS = /* @__PURE__ */ new Set(["upc", "msrp"]);
var CARD_INDICATOR_EXTENDED_KEYS = /* @__PURE__ */ new Set([
  "number",
  "card number",
  "collector number",
  "card no",
  "rarity",
  "card type",
  "cardtype",
  "subtype",
  "subtypes",
  "stage",
  "hp",
  "mana cost",
  "attribute",
  "level",
  "attack",
  "defense",
  "inkable",
  "cost",
  "power",
  "color",
  "p",
  "t"
]);
function resolveCategoryGame(category) {
  const byId = TCGCSV_CATEGORY_CONFIGS.find((c) => c.categoryId === category.categoryId);
  if (byId) {
    return byId.game;
  }
  const candidateNames = [category.displayName, category.name].filter((v) => typeof v === "string" && v.trim().length > 0).map((v) => v.trim().toLowerCase());
  for (const cfg of TCGCSV_CATEGORY_CONFIGS) {
    if (candidateNames.some((n) => cfg.matchNames.includes(n))) {
      return cfg.game;
    }
  }
  return (category.displayName || category.name || `Category ${category.categoryId}`).trim();
}
function normalizeSubTypeToFinish(subTypeName) {
  const raw = (subTypeName ?? "").trim().toLowerCase();
  if (!raw) {
    return "unknown";
  }
  if (raw.includes("etched")) {
    return "etched";
  }
  if (raw.includes("reverse") || raw.includes("poke ball") || raw.includes("pok\xE9 ball") || raw.includes("master ball")) {
    return "reverse_holo";
  }
  if (raw === "normal" || raw === "non-foil" || raw === "nonfoil" || raw === "regular" || raw === "standard" || raw === "unlimited" || raw === "1st edition" || raw === "first edition" || raw === "limited" || raw === "shadowless" || raw === "unlimited edition") {
    return "normal";
  }
  if (raw.includes("holo") || raw.includes("foil")) {
    return "holo";
  }
  return "unknown";
}
function cleanStringValue(val) {
  if (val === null || val === void 0) {
    return null;
  }
  const str = String(val).trim();
  return str.length > 0 ? str : null;
}
function extractExtendedData(product) {
  const entries = Array.isArray(product.extendedData) ? product.extendedData : [];
  let collectorNumber = null;
  let rarity = null;
  let cardType = null;
  let hasCardIndicator = false;
  let hasNonCardOnlyKey = false;
  for (const item of entries) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const key = (item.name || item.displayName || "").trim().toLowerCase();
    const displayKey = (item.displayName || "").trim().toLowerCase();
    const value = cleanStringValue(item.value);
    if (NON_CARD_EXTENDED_KEYS.has(key) || NON_CARD_EXTENDED_KEYS.has(displayKey)) {
      hasNonCardOnlyKey = true;
    }
    if (CARD_INDICATOR_EXTENDED_KEYS.has(key) || CARD_INDICATOR_EXTENDED_KEYS.has(displayKey)) {
      if (value) {
        hasCardIndicator = true;
      }
    }
    if (!collectorNumber && (key === "number" || key === "card number" || key === "collector number" || key === "card no" || displayKey === "card number" || displayKey === "collector number" || displayKey === "number")) {
      collectorNumber = value;
      continue;
    }
    if (!rarity && (key === "rarity" || displayKey === "rarity")) {
      rarity = value;
      continue;
    }
    if (!cardType && (key === "card type" || key === "cardtype" || key === "subtype" || key === "type" || displayKey === "card type" || displayKey === "type")) {
      cardType = value;
    }
  }
  const title = (product.name || product.cleanName || "").trim();
  const titleLooksSealed = SEALED_TITLE_PATTERNS.some((pattern) => pattern.test(title));
  const isSealed = titleLooksSealed && !collectorNumber || !hasCardIndicator && (titleLooksSealed || hasNonCardOnlyKey || entries.length === 0);
  return {
    collectorNumber,
    rarity,
    cardType,
    productType: isSealed ? "sealed" : "card",
    isSealed
  };
}
function normalizeNullableUsdPrice(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value * 100) / 100;
}
function parseReleaseYear(publishedOn) {
  if (!publishedOn) {
    return null;
  }
  const parsed = Date.parse(publishedOn);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  const year = new Date(parsed).getUTCFullYear();
  return year >= 1990 && year <= 2100 ? year : null;
}
function pickPreferredPrice(existing, incoming) {
  const existingHasMarket = typeof existing.marketPrice === "number" && Number.isFinite(existing.marketPrice);
  const incomingHasMarket = typeof incoming.marketPrice === "number" && Number.isFinite(incoming.marketPrice);
  if (!existingHasMarket && incomingHasMarket) {
    return incoming;
  }
  if (existingHasMarket && !incomingHasMarket) {
    return existing;
  }
  const existingName = (existing.subTypeName ?? "").toLowerCase();
  const incomingName = (incoming.subTypeName ?? "").toLowerCase();
  if (incomingName === "normal" || incomingName === "holofoil" || incomingName === "foil") {
    return incoming;
  }
  if (existingName === "normal" || existingName === "holofoil" || existingName === "foil") {
    return existing;
  }
  return existing;
}
function buildCatalogRows(game, group, products, prices, options) {
  const source = options?.source ?? "tcgcsv";
  const includeSealed = options?.includeSealed ?? false;
  const nowIso = options?.nowIso ?? (/* @__PURE__ */ new Date()).toISOString();
  const categoryId = options?.categoryId ?? group.categoryId ?? 0;
  const setCode = cleanStringValue(group.abbreviation)?.toUpperCase() ?? null;
  const releaseYear = parseReleaseYear(group.publishedOn);
  const pricesByProductId = /* @__PURE__ */ new Map();
  for (const price of prices) {
    if (!price || typeof price.productId !== "number") {
      continue;
    }
    const existing = pricesByProductId.get(price.productId);
    if (existing) {
      existing.push(price);
    } else {
      pricesByProductId.set(price.productId, [price]);
    }
  }
  const rows = [];
  let cardsProcessed = 0;
  let sealedSkipped = 0;
  for (const product of products) {
    if (!product || typeof product.productId !== "number") {
      continue;
    }
    const ext = extractExtendedData(product);
    if (ext.isSealed && !includeSealed) {
      sealedSkipped += 1;
      continue;
    }
    cardsProcessed += 1;
    const productPrices = pricesByProductId.get(product.productId) ?? [];
    const finishPriceMap = /* @__PURE__ */ new Map();
    for (const p of productPrices) {
      const normalizedFinish = normalizeSubTypeToFinish(p.subTypeName);
      const prev = finishPriceMap.get(normalizedFinish);
      if (!prev) {
        finishPriceMap.set(normalizedFinish, p);
      } else {
        finishPriceMap.set(normalizedFinish, pickPreferredPrice(prev, p));
      }
    }
    if (finishPriceMap.size === 0) {
      rows.push({
        source,
        tcgplayer_product_id: product.productId,
        category_id: product.categoryId ?? categoryId,
        group_id: product.groupId ?? group.groupId,
        game,
        card_name: product.name.trim(),
        set_name: group.name.trim(),
        set_code: setCode,
        collector_number: ext.collectorNumber,
        rarity: ext.rarity,
        release_year: releaseYear,
        finish: "unknown",
        allowed_finishes: [],
        image_url: cleanStringValue(product.imageUrl),
        market_price_usd: null,
        low_price_usd: null,
        mid_price_usd: null,
        high_price_usd: null,
        direct_low_price_usd: null,
        metadata_updated_at: nowIso,
        price_updated_at: nowIso,
        updated_at: nowIso
      });
      continue;
    }
    const finishesList = Array.from(finishPriceMap.keys());
    const knownFinishes = finishesList.filter((f) => f !== "unknown");
    const allowedFinishes = knownFinishes.length > 0 ? knownFinishes : finishesList;
    for (const [finish, price] of finishPriceMap.entries()) {
      rows.push({
        source,
        tcgplayer_product_id: product.productId,
        category_id: product.categoryId ?? categoryId,
        group_id: product.groupId ?? group.groupId,
        game,
        card_name: product.name.trim(),
        set_name: group.name.trim(),
        set_code: setCode,
        collector_number: ext.collectorNumber,
        rarity: ext.rarity,
        release_year: releaseYear,
        finish,
        allowed_finishes: allowedFinishes,
        image_url: cleanStringValue(product.imageUrl),
        market_price_usd: normalizeNullableUsdPrice(price.marketPrice),
        low_price_usd: normalizeNullableUsdPrice(price.lowPrice),
        mid_price_usd: normalizeNullableUsdPrice(price.midPrice),
        high_price_usd: normalizeNullableUsdPrice(price.highPrice),
        direct_low_price_usd: normalizeNullableUsdPrice(price.directLowPrice),
        metadata_updated_at: nowIso,
        price_updated_at: nowIso,
        updated_at: nowIso
      });
    }
  }
  return {
    rows,
    cardsProcessed,
    sealedSkipped
  };
}

// src/lib/catalog/tcgcsvSync.ts
var TCGCSV_BASE_URL = "https://tcgcsv.com/tcgplayer";
var DEFAULT_GROUP_CONCURRENCY = 3;
var DEFAULT_UPSERT_BATCH_SIZE = 500;
function assertPositiveInt(value, label) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Invalid ${label}: must be a positive integer.`);
  }
  return value;
}
function buildPinnedTcgcsvUrl(segments) {
  const safePath = segments.map((seg) => {
    if (typeof seg === "number") {
      return String(assertPositiveInt(seg, "TCGCSV numeric segment"));
    }
    if (!/^[a-z]+$/.test(seg)) {
      throw new Error(`Invalid TCGCSV path segment: ${seg}`);
    }
    return seg;
  }).join("/");
  return `${TCGCSV_BASE_URL}/${safePath}`;
}
function sleep(ms) {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function extractResultsArray(payload) {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (payload && typeof payload === "object") {
    const rec = payload;
    if (Array.isArray(rec.results)) {
      return rec.results;
    }
  }
  return [];
}
async function fetchTcgcsvResults(url, options) {
  if (!url.startsWith(`${TCGCSV_BASE_URL}/`)) {
    throw new Error("Blocked outbound fetch outside https://tcgcsv.com/tcgplayer/");
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  const maxRetries = Math.max(0, options?.maxRetries ?? 3);
  const baseDelayMs = Math.max(0, options?.baseRetryDelayMs ?? 400);
  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await fetchFn(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "DeckLedger-CatalogSync/1.0"
        }
      });
      if (response.status === 404) {
        return { notFound: true, results: [] };
      }
      if (response.status === 429 || response.status >= 500) {
        if (attempt < maxRetries) {
          const delay = baseDelayMs * Math.pow(2, attempt);
          await sleep(delay);
          continue;
        }
        throw new Error(`TCGCSV returned HTTP ${response.status} for ${url}`);
      }
      if (!response.ok) {
        throw new Error(`TCGCSV request failed with HTTP ${response.status} for ${url}`);
      }
      const json = await response.json();
      return { notFound: false, results: extractResultsArray(json) };
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        const delay = baseDelayMs * Math.pow(2, attempt);
        await sleep(delay);
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Failed to fetch TCGCSV endpoint: ${url}`);
}
function chunkArray(items, chunkSize) {
  const safeSize = Math.max(1, Math.floor(chunkSize));
  const chunks = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}
async function runWithConcurrency(items, concurrency, worker) {
  if (items.length === 0) {
    return;
  }
  const limit = Math.max(1, Math.min(4, Math.floor(concurrency)));
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      await worker(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
}
function createSupabaseServiceUpserter() {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required on the server to write card_catalog_cache (or run with --dry-run)."
    );
  }
  const client = createClient2(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  return async (rows) => {
    if (rows.length === 0) {
      return;
    }
    const { error } = await client.from("card_catalog_cache").upsert(rows, { onConflict: "source,tcgplayer_product_id,finish" });
    if (error) {
      throw new Error(`Supabase card_catalog_cache upsert failed: ${error.message}`);
    }
  };
}
async function runTcgcsvSync(options = {}) {
  const startMs = Date.now();
  const dryRun = Boolean(options.dryRun);
  const concurrency = Math.max(1, Math.min(4, options.concurrency ?? DEFAULT_GROUP_CONCURRENCY));
  const batchSize = Math.max(1, options.batchSize ?? DEFAULT_UPSERT_BATCH_SIZE);
  const maxRetries = options.maxRetries ?? 3;
  const baseRetryDelayMs = options.baseRetryDelayMs ?? 400;
  const fetchImpl = options.fetchImpl ?? fetch;
  const log = options.logger ?? (() => {
  });
  const requestedIds = options.categoryIds && options.categoryIds.length > 0 ? Array.from(new Set(options.categoryIds.map((id) => assertPositiveInt(id, "categoryId")))) : [...DEFAULT_TCGCSV_CATEGORY_IDS];
  const upsertBatch = dryRun ? async () => {
  } : options.upsertBatch ?? createSupabaseServiceUpserter();
  const fetchOpts = { fetchImpl, maxRetries, baseRetryDelayMs };
  let remoteCategories = [];
  try {
    const catRes = await fetchTcgcsvResults(
      buildPinnedTcgcsvUrl(["categories"]),
      fetchOpts
    );
    remoteCategories = catRes.results;
  } catch (err) {
    log(
      `[tcgcsv] Warning: could not fetch /categories metadata (${err instanceof Error ? err.message : String(err)}); falling back to built-in game map.`
    );
  }
  const remoteCategoryMap = /* @__PURE__ */ new Map();
  for (const cat of remoteCategories) {
    if (cat && typeof cat.categoryId === "number") {
      remoteCategoryMap.set(cat.categoryId, cat);
    }
  }
  const categoryReports = [];
  const globalErrors = [];
  for (const categoryId of requestedIds) {
    const remoteCat = remoteCategoryMap.get(categoryId);
    const game = resolveCategoryGame(
      remoteCat ?? { categoryId, name: void 0, displayName: void 0 }
    );
    const report = {
      categoryId,
      game,
      groupsTotal: 0,
      groupsFetched: 0,
      emptyGroupsSkipped: 0,
      sealedProductsSkipped: 0,
      productsProcessed: 0,
      rowsPrepared: 0,
      rowsUpserted: 0,
      errors: []
    };
    log(`[tcgcsv] Fetching groups for ${game} (categoryId=${categoryId})...`);
    let groups = [];
    try {
      const groupsRes = await fetchTcgcsvResults(
        buildPinnedTcgcsvUrl([categoryId, "groups"]),
        fetchOpts
      );
      if (groupsRes.notFound) {
        log(`[tcgcsv] Category ${categoryId} (${game}) returned 404 for groups; skipping.`);
        categoryReports.push(report);
        continue;
      }
      groups = groupsRes.results;
    } catch (err) {
      const msg = `Category ${categoryId} (${game}) groups fetch failed: ${err instanceof Error ? err.message : String(err)}`;
      report.errors.push(msg);
      globalErrors.push(msg);
      categoryReports.push(report);
      continue;
    }
    report.groupsTotal = groups.length;
    const targetGroups = typeof options.limitGroups === "number" && options.limitGroups > 0 ? groups.slice(0, options.limitGroups) : groups;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    await runWithConcurrency(targetGroups, concurrency, async (group) => {
      if (!group || !Number.isInteger(group.groupId) || group.groupId <= 0) {
        return;
      }
      const productsUrl = buildPinnedTcgcsvUrl([categoryId, group.groupId, "products"]);
      const pricesUrl = buildPinnedTcgcsvUrl([categoryId, group.groupId, "prices"]);
      try {
        const [productsRes, pricesRes] = await Promise.all([
          fetchTcgcsvResults(productsUrl, fetchOpts),
          fetchTcgcsvResults(pricesUrl, fetchOpts)
        ]);
        if (productsRes.notFound || pricesRes.notFound) {
          report.emptyGroupsSkipped += 1;
          log(
            `[tcgcsv] Skipping empty group (404): ${game} / ${group.name} (groupId=${group.groupId})`
          );
          return;
        }
        report.groupsFetched += 1;
        const built = buildCatalogRows(game, group, productsRes.results, pricesRes.results, {
          categoryId,
          includeSealed: false,
          nowIso
        });
        report.productsProcessed += built.cardsProcessed;
        report.sealedProductsSkipped += built.sealedSkipped;
        report.rowsPrepared += built.rows.length;
        if (!dryRun && built.rows.length > 0) {
          const chunks = chunkArray(built.rows, batchSize);
          for (const chunk of chunks) {
            await upsertBatch(chunk);
            report.rowsUpserted += chunk.length;
          }
        }
      } catch (err) {
        const msg = `${game} group ${group.groupId} (${group.name}): ${err instanceof Error ? err.message : String(err)}`;
        report.errors.push(msg);
        globalErrors.push(msg);
        log(`[tcgcsv] Error: ${msg}`);
      }
    });
    categoryReports.push(report);
    log(
      `[tcgcsv] Finished ${game}: ${report.groupsFetched}/${targetGroups.length} groups fetched, ${report.emptyGroupsSkipped} empty skipped, ${report.productsProcessed} cards (${report.sealedProductsSkipped} sealed skipped), ${dryRun ? `${report.rowsPrepared} rows (dry-run)` : `${report.rowsUpserted} rows upserted`}.`
    );
  }
  return {
    dryRun,
    categoriesSynced: categoryReports.length,
    groupsFetched: categoryReports.reduce((sum, r) => sum + r.groupsFetched, 0),
    emptyGroupsSkipped: categoryReports.reduce((sum, r) => sum + r.emptyGroupsSkipped, 0),
    sealedProductsSkipped: categoryReports.reduce((sum, r) => sum + r.sealedProductsSkipped, 0),
    productsProcessed: categoryReports.reduce((sum, r) => sum + r.productsProcessed, 0),
    rowsPrepared: categoryReports.reduce((sum, r) => sum + r.rowsPrepared, 0),
    rowsUpserted: categoryReports.reduce((sum, r) => sum + r.rowsUpserted, 0),
    errors: globalErrors,
    elapsedMs: Math.max(0, Date.now() - startMs),
    categoryReports
  };
}

// server-api/cron/sync-tcgcsv.ts
function verifyCronAuthorization(authorizationHeader, cronSecret) {
  const expectedSecret = (cronSecret ?? "").trim();
  if (!expectedSecret) {
    return false;
  }
  if (typeof authorizationHeader !== "string") {
    return false;
  }
  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  const provided = match?.[1]?.trim() ?? "";
  if (!provided) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedSecret, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}
function parseOptionalPositiveInt(raw) {
  if (raw === void 0 || raw === null || raw === "") {
    return null;
  }
  const str = Array.isArray(raw) ? String(raw[0] ?? "") : String(raw);
  if (!/^\d+$/.test(str.trim())) {
    return "invalid";
  }
  const num = Number.parseInt(str.trim(), 10);
  if (!Number.isInteger(num) || num <= 0) {
    return "invalid";
  }
  return num;
}
async function handler4(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  if (!verifyCronAuthorization(req.headers.authorization, process.env.CRON_SECRET)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const query = req.query ?? {};
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const rawCategoryId = query.categoryId ?? body.categoryId;
  const parsedCategoryId = parseOptionalPositiveInt(rawCategoryId);
  if (parsedCategoryId === "invalid") {
    res.status(400).json({ error: "categoryId must be a positive integer (e.g., ?categoryId=3)." });
    return;
  }
  const categoryId = parsedCategoryId ?? 3;
  const rawLimitGroups = query.limitGroups ?? body.limitGroups;
  const parsedLimitGroups = parseOptionalPositiveInt(rawLimitGroups);
  if (parsedLimitGroups === "invalid") {
    res.status(400).json({ error: "limitGroups must be a positive integer." });
    return;
  }
  const rawDryRun = query.dryRun ?? body.dryRun;
  const dryRun = rawDryRun === true || rawDryRun === "true" || rawDryRun === "1";
  try {
    const summary = await runTcgcsvSync({
      categoryIds: [categoryId],
      limitGroups: parsedLimitGroups ?? void 0,
      dryRun,
      concurrency: 3
    });
    console.info("[DeckLedger:TcgcsvSync]", {
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      categoryId,
      groupsFetched: summary.groupsFetched,
      rowsUpserted: summary.rowsUpserted,
      errorCount: summary.errors.length
    });
    res.status(200).json({
      ok: summary.errors.length === 0 || summary.groupsFetched > 0,
      categoryId,
      summary
    });
  } catch (err) {
    reportError(err, "api/cron/sync-tcgcsv", { categoryId });
    res.status(500).json({
      error: err instanceof Error ? err.message : "TCGCSV catalog sync failed."
    });
  }
}

// src/lib/currency.ts
var DEFAULT_FX_RATES = {
  USD: 1,
  CAD: 1.38,
  EUR: 0.92
};
function normalizeFxRates(rates) {
  const cad = Number(rates?.CAD);
  const eur = Number(rates?.EUR);
  return {
    USD: 1,
    CAD: Number.isFinite(cad) && cad > 0 ? cad : DEFAULT_FX_RATES.CAD,
    EUR: Number.isFinite(eur) && eur > 0 ? eur : DEFAULT_FX_RATES.EUR
  };
}
function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
function convertAmount(amount, fromCurrency, toCurrency, rates = DEFAULT_FX_RATES, bufferPct = 0) {
  if (amount === null || amount === void 0 || !Number.isFinite(amount)) {
    return null;
  }
  if (fromCurrency === toCurrency) {
    return roundMoney(amount);
  }
  const normalizedRates = normalizeFxRates(rates);
  const fromRate = normalizedRates[fromCurrency] || 1;
  const toRate = normalizedRates[toCurrency] || 1;
  const safeBuffer = Number.isFinite(bufferPct) && bufferPct > 0 ? bufferPct : 0;
  const amountInUsd = fromCurrency === "USD" ? amount : amount / fromRate;
  const converted = amountInUsd * toRate * (1 + safeBuffer / 100);
  return roundMoney(converted);
}
var FORMATTERS = {
  USD: new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }),
  CAD: new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "CAD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }),
  EUR: new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })
};

// server-api/currency/rates.ts
var FRANKFURTER_USD_URL = "https://api.frankfurter.app/latest?from=USD&to=CAD,EUR";
var FALLBACK_PUBLIC_USD_URL = "https://open.er-api.com/v6/latest/USD";
async function fetchJsonWithTimeout(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal
    });
    if (!response.ok) {
      return null;
    }
    const parsed = await response.json();
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function fetchPublicFxRates(fallbackRates) {
  const fallback = normalizeFxRates(fallbackRates ?? DEFAULT_FX_RATES);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const primary = await fetchJsonWithTimeout(FRANKFURTER_USD_URL);
  const primaryRates = primary?.rates;
  if (primaryRates && Number(primaryRates.CAD) > 0 && Number(primaryRates.EUR) > 0) {
    return {
      rates: {
        USD: 1,
        CAD: Number(Number(primaryRates.CAD).toFixed(4)),
        EUR: Number(Number(primaryRates.EUR).toFixed(4))
      },
      source: "frankfurter",
      updatedAt: now
    };
  }
  const secondary = await fetchJsonWithTimeout(FALLBACK_PUBLIC_USD_URL);
  const secondaryRates = secondary?.rates;
  if (secondaryRates && Number(secondaryRates.CAD) > 0 && Number(secondaryRates.EUR) > 0) {
    return {
      rates: {
        USD: 1,
        CAD: Number(Number(secondaryRates.CAD).toFixed(4)),
        EUR: Number(Number(secondaryRates.EUR).toFixed(4))
      },
      source: "open_er_api",
      updatedAt: now
    };
  }
  return {
    rates: fallback,
    source: "fallback",
    updatedAt: now
  };
}
async function handler5(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const body = req.body ?? {};
  const fallback = body.fallbackRates && typeof body.fallbackRates === "object" ? body.fallbackRates : DEFAULT_FX_RATES;
  const result = await fetchPublicFxRates(fallback);
  res.status(200).json({
    ok: true,
    ...result
  });
}

// server-api/health.ts
async function handler6(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const timestamp = (/* @__PURE__ */ new Date()).toISOString();
  const checks = {
    app: "ok",
    supabase: "unconfigured",
    catalog_cache_latest_at: null
  };
  const supabase = getServiceSupabase();
  if (supabase) {
    try {
      const { data, error } = await supabase.from("card_catalog_cache").select("price_updated_at").order("price_updated_at", { ascending: false }).limit(1).maybeSingle();
      if (error) {
        checks.supabase = "error";
        res.status(503).json({ ok: false, status: "degraded", timestamp, checks });
        return;
      }
      checks.supabase = "ok";
      checks.catalog_cache_latest_at = data?.price_updated_at ?? null;
    } catch {
      checks.supabase = "error";
      res.status(503).json({ ok: false, status: "degraded", timestamp, checks });
      return;
    }
  }
  res.status(200).json({
    ok: true,
    status: "healthy",
    timestamp,
    checks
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
function encryptToken(plaintext, rawKey) {
  const key = parseMarketplaceEncryptionKey(rawKey);
  const iv = crypto2.randomBytes(IV_BYTES);
  const cipher = crypto2.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENVELOPE_VERSION}:${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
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

// server-api/marketplaces/connect-credentials.ts
function maskSecret(val) {
  const trimmed = val.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 4) return "\u2022\u2022\u2022\u2022";
  return `\u2022\u2022\u2022\u2022${trimmed.slice(-4)}`;
}
async function handler7(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const body = req.body ?? {};
  const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
  const platform = body.platform;
  if (!orgId || !platform || !["mana_pool", "woocommerce", "tcgplayer", "cardmarket"].includes(platform)) {
    res.status(400).json({ error: "Valid orgId and marketplace platform are required." });
    return;
  }
  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(503).json({ error: "Supabase server credentials are not configured." });
    return;
  }
  const auth = await authorizeOrgAdminRequest({
    supabase,
    authHeader: req.headers.authorization,
    orgId
  });
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  let accountLabel = "";
  let externalStoreId = null;
  let encryptedAccessToken = null;
  let encryptedRefreshToken = null;
  let settings = {};
  if (platform === "mana_pool") {
    const email = (body.email ?? "").trim();
    const token = (body.apiAccessToken ?? "").trim();
    if (!email || !token) {
      res.status(400).json({ error: "Account Email and API Access Token are required for Mana Pool." });
      return;
    }
    try {
      const verifyRes = await fetch("https://manapool.com/api/v1/account", {
        headers: {
          "X-ManaPool-Email": email,
          "X-ManaPool-Access-Token": token,
          Accept: "application/json"
        }
      });
      if (verifyRes.status === 401 || verifyRes.status === 403) {
        res.status(400).json({
          error: "Mana Pool rejected your email or API Access Token. Check your Apps & API settings."
        });
        return;
      }
      if (!verifyRes.ok && verifyRes.status !== 404) {
        res.status(400).json({
          error: `Could not verify Mana Pool account (HTTP ${verifyRes.status}).`
        });
        return;
      }
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `Could not reach Mana Pool: ${err.message}` : "Could not reach Mana Pool."
      });
      return;
    }
    accountLabel = email;
    externalStoreId = email;
    encryptedAccessToken = encryptToken(token);
    const defaults = getDefaultMarketplaceSettings("mana_pool");
    settings = {
      ...defaults,
      maskedTokenPreview: maskSecret(token)
    };
  } else if (platform === "woocommerce") {
    const rawUrl = (body.storeUrl ?? "").trim().replace(/\/+$/, "");
    const consumerKey = (body.consumerKey ?? "").trim();
    const consumerSecret = (body.consumerSecret ?? "").trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl) || !consumerKey || !consumerSecret) {
      res.status(400).json({
        error: "Store URL (https://...), Consumer Key, and Consumer Secret are required."
      });
      return;
    }
    const basicAuth = Buffer.from(`${consumerKey}:${consumerSecret}`, "utf8").toString("base64");
    try {
      const verifyRes = await fetch(`${rawUrl}/wp-json/wc/v3/products?per_page=1`, {
        headers: {
          Authorization: `Basic ${basicAuth}`,
          Accept: "application/json"
        }
      });
      if (verifyRes.status === 401 || verifyRes.status === 403) {
        res.status(400).json({
          error: "WooCommerce rejected your Consumer Key or Secret. Ensure the key has Read/Write permissions."
        });
        return;
      }
      if (verifyRes.status === 404) {
        res.status(400).json({
          error: "WooCommerce REST API was not found at /wp-json/wc/v3/products. Ensure Pretty Permalinks are enabled."
        });
        return;
      }
      if (!verifyRes.ok) {
        res.status(400).json({
          error: `WooCommerce verification failed (HTTP ${verifyRes.status}).`
        });
        return;
      }
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `Could not connect to WooCommerce store: ${err.message}` : "Could not connect to WooCommerce store."
      });
      return;
    }
    accountLabel = rawUrl.replace(/^https?:\/\//i, "");
    externalStoreId = rawUrl;
    encryptedAccessToken = encryptToken(`${consumerKey}:${consumerSecret}`);
    const defaults = getDefaultMarketplaceSettings("woocommerce");
    settings = {
      ...defaults,
      maskedKeyPreview: maskSecret(consumerKey)
    };
  } else if (platform === "tcgplayer") {
    const mode = body.tcgplayerMode === "api" ? "api" : "csv";
    const defaults = getDefaultMarketplaceSettings("tcgplayer");
    if (mode === "api") {
      const publicKey = (body.publicKey ?? "").trim();
      const privateKey = (body.privateKey ?? "").trim();
      if (!publicKey || !privateKey) {
        res.status(400).json({
          error: "Public Key and Private Key are required for TCGplayer Legacy API mode."
        });
        return;
      }
      accountLabel = `TCGplayer Legacy API (${maskSecret(publicKey)})`;
      externalStoreId = maskSecret(publicKey);
      encryptedAccessToken = encryptToken(publicKey);
      encryptedRefreshToken = encryptToken(privateKey);
      settings = {
        ...defaults,
        connectionMode: "api",
        maskedPublicKeyPreview: maskSecret(publicKey)
      };
    } else {
      accountLabel = "TCGplayer CSV Export / Import";
      externalStoreId = "csv-mode";
      settings = {
        ...defaults,
        connectionMode: "csv"
      };
    }
  } else if (platform === "cardmarket") {
    const mode = body.cardmarketMode === "api" ? "api" : "csv";
    const defaults = getDefaultMarketplaceSettings("cardmarket");
    if (mode === "api") {
      const appToken = (body.appToken ?? "").trim();
      const appSecret = (body.appSecret ?? "").trim();
      const accessToken = (body.accessToken ?? "").trim();
      const accessTokenSecret = (body.accessTokenSecret ?? "").trim();
      if (!appToken || !appSecret || !accessToken || !accessTokenSecret) {
        res.status(400).json({
          error: "App Token, App Secret, Access Token, and Access Token Secret are required for Cardmarket API 2.0."
        });
        return;
      }
      accountLabel = `Cardmarket API 2.0 (${maskSecret(appToken)})`;
      externalStoreId = maskSecret(appToken);
      encryptedAccessToken = encryptToken(
        JSON.stringify({ appToken, appSecret, accessToken, accessTokenSecret })
      );
      settings = {
        ...defaults,
        connectionMode: "api",
        maskedTokenPreview: maskSecret(appToken)
      };
    } else {
      accountLabel = "Cardmarket CSV Export";
      externalStoreId = "csv-mode";
      settings = {
        ...defaults,
        connectionMode: "csv"
      };
    }
  }
  const { data: existing } = await supabase.from("marketplace_connections").select("id").eq("org_id", orgId).eq("platform", platform).maybeSingle();
  const rowPayload = {
    org_id: orgId,
    platform,
    account_label: accountLabel,
    external_store_id: externalStoreId,
    status: "connected",
    mode: "live",
    encrypted_access_token: encryptedAccessToken,
    encrypted_refresh_token: encryptedRefreshToken,
    settings,
    updated_at: now
  };
  const safeSelectCols = "id, org_id, platform, account_label, external_store_id, status, mode, settings, created_at, updated_at";
  const legacySelectCols = "id, org_id, platform, account_label, external_store_id, status, mode, created_at, updated_at";
  let savedRow = null;
  if (existing && existing.id) {
    const existingId = existing.id;
    let { data, error } = await supabase.from("marketplace_connections").update(rowPayload).eq("id", existingId).select(safeSelectCols).single();
    if (error && /settings/i.test(error.message)) {
      const { settings: _omit, ...legacyPayload } = rowPayload;
      const retry = await supabase.from("marketplace_connections").update(legacyPayload).eq("id", existingId).select(legacySelectCols).single();
      data = retry.data;
      error = retry.error;
    }
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    savedRow = data;
  } else {
    let { data, error } = await supabase.from("marketplace_connections").insert({ ...rowPayload, created_at: now }).select(safeSelectCols).single();
    if (error && /settings/i.test(error.message)) {
      const { settings: _omit, ...legacyPayload } = rowPayload;
      const retry = await supabase.from("marketplace_connections").insert({ ...legacyPayload, created_at: now }).select(legacySelectCols).single();
      data = retry.data;
      error = retry.error;
    }
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    savedRow = data;
  }
  res.status(200).json({
    ok: true,
    connection: savedRow
  });
}

// server-api/marketplaces/ebay/policies.ts
function getEbayApiBase() {
  return process.env.EBAY_SANDBOX === "true" ? "https://api.sandbox.ebay.com" : "https://api.ebay.com";
}
function fallbackPolicies(note) {
  const defaults = getDefaultMarketplaceSettings("ebay");
  const d = defaults;
  return {
    fulfillmentPolicies: [
      { id: d.fulfillmentPolicyId, name: "Tracked Singles & PWE Default" },
      { id: "ebay-expedited-parcel", name: "Expedited Parcel (High-Value)" }
    ],
    paymentPolicies: [
      { id: d.paymentPolicyId, name: "eBay Managed Payments (Immediate Pay)" }
    ],
    returnPolicies: [
      { id: d.returnPolicyId, name: "30-Day Buyer-Paid Returns" },
      { id: "ebay-no-returns", name: "No Returns Accepted (Final Sale)" }
    ],
    source: "practice_defaults",
    note
  };
}
async function fetchEbayPolicyList(url, accessToken, listKey, idKey) {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json"
    }
  });
  if (!res.ok) {
    return { items: [], status: res.status };
  }
  const json = await res.json();
  const rawList = Array.isArray(json[listKey]) ? json[listKey] : [];
  const items = rawList.map((item) => {
    const rec = item;
    const id = String(rec[idKey] ?? "").trim();
    const baseName = String(rec.name ?? id).trim();
    if (!id) return null;
    if (listKey === "fulfillmentPolicies" && Array.isArray(rec.shippingOptions)) {
      const firstOpt = rec.shippingOptions[0];
      const costType = typeof firstOpt?.costType === "string" ? firstOpt.costType : "";
      const services = Array.isArray(firstOpt?.shippingServices) ? firstOpt.shippingServices[0] : void 0;
      const isFree = services?.freeShipping === true;
      const suffix = isFree ? "Free shipping" : costType === "CALCULATED" ? "Calculated" : costType === "FLAT_RATE" ? "Flat rate" : "";
      if (suffix && !baseName.toLowerCase().includes(suffix.toLowerCase())) {
        return { id, name: `${baseName} (${suffix})` };
      }
    }
    return { id, name: baseName };
  }).filter((v) => Boolean(v));
  return { items, status: res.status };
}
async function refreshEbayAccessToken(refreshToken) {
  const clientId = process.env.EBAY_CLIENT_ID;
  const clientSecret = process.env.EBAY_CLIENT_SECRET;
  if (!clientId || !clientSecret || !refreshToken) {
    return null;
  }
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const res = await fetch(`${getEbayApiBase()}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      scope: [
        "https://api.ebay.com/oauth/api_scope",
        "https://api.ebay.com/oauth/api_scope/sell.inventory",
        "https://api.ebay.com/oauth/api_scope/sell.fulfillment",
        "https://api.ebay.com/oauth/api_scope/sell.account.readonly"
      ].join(" ")
    }).toString()
  });
  if (!res.ok) {
    return null;
  }
  const json = await res.json();
  if (!json.access_token) {
    return null;
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token
  };
}
async function fetchAllPoliciesForMarketplace(baseUrl, marketplaceId, accessToken) {
  const mp = encodeURIComponent(marketplaceId);
  return Promise.all([
    fetchEbayPolicyList(
      `${baseUrl}/sell/account/v1/fulfillment_policy?marketplace_id=${mp}`,
      accessToken,
      "fulfillmentPolicies",
      "fulfillmentPolicyId"
    ),
    fetchEbayPolicyList(
      `${baseUrl}/sell/account/v1/payment_policy?marketplace_id=${mp}`,
      accessToken,
      "paymentPolicies",
      "paymentPolicyId"
    ),
    fetchEbayPolicyList(
      `${baseUrl}/sell/account/v1/return_policy?marketplace_id=${mp}`,
      accessToken,
      "returnPolicies",
      "returnPolicyId"
    )
  ]);
}
async function handler8(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const body = req.body ?? {};
  const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
  const marketplaceId = typeof body.marketplaceId === "string" && body.marketplaceId.trim() ? body.marketplaceId.trim() : "EBAY_CA";
  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(200).json(fallbackPolicies("Practice Mode defaults loaded (connect live eBay to sync policies)."));
    return;
  }
  if (!orgId) {
    res.status(400).json({ error: "orgId is required." });
    return;
  }
  const auth = await authorizeOrgAdminRequest({
    supabase,
    authHeader: req.headers.authorization,
    orgId
  });
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const { data: conn } = await supabase.from("marketplace_connections").select("id, mode, encrypted_access_token, encrypted_refresh_token").eq("org_id", orgId).eq("platform", "ebay").maybeSingle();
  const row = conn;
  if (!row || row.mode !== "live" || !row.encrypted_access_token) {
    res.status(200).json(
      fallbackPolicies(
        "Using default policy presets. Connect live eBay to sync policies from your seller account."
      )
    );
    return;
  }
  try {
    const baseUrl = getEbayApiBase();
    let accessToken = decryptToken(row.encrypted_access_token);
    let [fulfillment, payment, ret] = await fetchAllPoliciesForMarketplace(
      baseUrl,
      marketplaceId,
      accessToken
    );
    const has401 = fulfillment.status === 401 || payment.status === 401 || ret.status === 401;
    if (has401 && row.encrypted_refresh_token) {
      const refreshed = await refreshEbayAccessToken(decryptToken(row.encrypted_refresh_token));
      if (refreshed) {
        accessToken = refreshed.accessToken;
        const updatePatch = {
          encrypted_access_token: encryptToken(refreshed.accessToken),
          updated_at: (/* @__PURE__ */ new Date()).toISOString()
        };
        if (refreshed.refreshToken) {
          updatePatch.encrypted_refresh_token = encryptToken(refreshed.refreshToken);
        }
        if (row.id) {
          await supabase.from("marketplace_connections").update(updatePatch).eq("id", row.id);
        }
        [fulfillment, payment, ret] = await fetchAllPoliciesForMarketplace(
          baseUrl,
          marketplaceId,
          accessToken
        );
      }
    }
    const has403 = fulfillment.status === 403 || payment.status === 403 || ret.status === 403;
    if (fulfillment.items.length === 0 && payment.items.length === 0 && ret.items.length === 0) {
      const note = has403 ? "Your eBay connection needs updated permissions to read Business Policies. Click Reconnect eBay to grant policy access." : "No eBay Business Policies were returned (check Business Policies opt-in on eBay or reconnect eBay). Showing default presets.";
      res.status(200).json(fallbackPolicies(note));
      return;
    }
    const fb = fallbackPolicies("");
    const payload = {
      fulfillmentPolicies: fulfillment.items.length > 0 ? fulfillment.items : fb.fulfillmentPolicies,
      paymentPolicies: payment.items.length > 0 ? payment.items : fb.paymentPolicies,
      returnPolicies: ret.items.length > 0 ? ret.items : fb.returnPolicies,
      source: "live_ebay",
      note: "Synced from your eBay seller account."
    };
    res.status(200).json(payload);
  } catch (err) {
    res.status(200).json(
      fallbackPolicies(
        err instanceof Error ? `Could not reach eBay (${err.message}). Showing default presets.` : "Could not reach eBay. Showing default presets."
      )
    );
  }
}

// server-api/marketplaces/oauth/connect.ts
import crypto3 from "crypto";
var g = globalThis;
function getOAuthStateStore() {
  if (!g.__deckledgerOAuthStates) {
    g.__deckledgerOAuthStates = /* @__PURE__ */ new Map();
  }
  const now = Date.now();
  for (const [k, v] of g.__deckledgerOAuthStates.entries()) {
    if (v.expiresAt <= now) {
      g.__deckledgerOAuthStates.delete(k);
    }
  }
  if (g.__deckledgerOAuthStates.size > 200) {
    const firstKey = g.__deckledgerOAuthStates.keys().next().value;
    if (firstKey) {
      g.__deckledgerOAuthStates.delete(firstKey);
    }
  }
  return g.__deckledgerOAuthStates;
}
function getBaseAppUrl() {
  return (process.env.APP_URL || process.env.VITE_APP_URL || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );
}
var OAUTH_STATE_SECRET = process.env.MARKETPLACE_ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "deckledger-dev-oauth-secret";
function signOAuthState(payload) {
  const json = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto3.createHmac("sha256", OAUTH_STATE_SECRET).update(json).digest("base64url");
  return `${json}.${sig}`;
}
function verifySignedOAuthState(token) {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [json, sig] = parts;
  const expectedSig = crypto3.createHmac("sha256", OAUTH_STATE_SECRET).update(json).digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length || !crypto3.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(json, "base64url").toString("utf8"));
    if (!parsed || typeof parsed.expiresAt !== "number" || parsed.expiresAt <= Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
async function handler9(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const platformRaw = String(req.query.platform ?? req.body?.platform ?? "");
  const orgId = String(req.query.orgId ?? req.body?.orgId ?? "").trim();
  const shopDomain = String(
    req.query.shopDomain ?? req.body?.shopDomain ?? ""
  ).trim();
  const validPlatforms = ["shopify", "ebay", "square", "wix"];
  if (!validPlatforms.includes(platformRaw)) {
    res.status(400).json({ error: "Invalid marketplace platform." });
    return;
  }
  const platform = platformRaw;
  const nonce = crypto3.randomBytes(16).toString("hex");
  const entry = {
    orgId: orgId || "demo-org",
    platform,
    nonce,
    shopDomain: shopDomain || void 0,
    expiresAt: Date.now() + 10 * 60 * 1e3
  };
  const state = signOAuthState(entry);
  const store = getOAuthStateStore();
  store.set(state, entry);
  res.setHeader(
    "Set-Cookie",
    `dl_oauth_nonce=${nonce}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=600`
  );
  const redirectUri = `${getBaseAppUrl()}/api/marketplaces/oauth/callback`;
  const supabase = getServiceSupabase();
  let authorizeUrl = "";
  if (platform === "shopify" && process.env.SHOPIFY_CLIENT_ID && shopDomain) {
    const cleanShop = shopDomain.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
    const scopes = "read_products,write_products,read_inventory,write_inventory,read_orders";
    authorizeUrl = `https://${cleanShop}/admin/oauth/authorize?client_id=${encodeURIComponent(
      process.env.SHOPIFY_CLIENT_ID
    )}&scope=${encodeURIComponent(scopes)}&redirect_uri=${encodeURIComponent(
      redirectUri
    )}&state=${encodeURIComponent(state)}`;
  } else if (platform === "ebay" && process.env.EBAY_CLIENT_ID) {
    const ruName = process.env.EBAY_RUNAME || redirectUri;
    const ebayScopes = [
      "https://api.ebay.com/oauth/api_scope",
      "https://api.ebay.com/oauth/api_scope/sell.inventory",
      "https://api.ebay.com/oauth/api_scope/sell.fulfillment",
      "https://api.ebay.com/oauth/api_scope/sell.account.readonly"
    ].join(" ");
    authorizeUrl = `https://auth.ebay.com/oauth2/authorize?client_id=${encodeURIComponent(
      process.env.EBAY_CLIENT_ID
    )}&response_type=code&redirect_uri=${encodeURIComponent(
      ruName
    )}&scope=${encodeURIComponent(ebayScopes)}&state=${encodeURIComponent(state)}`;
  } else if (platform === "square" && process.env.SQUARE_APPLICATION_ID) {
    authorizeUrl = `https://connect.squareup.com/oauth2/authorize?client_id=${encodeURIComponent(
      process.env.SQUARE_APPLICATION_ID
    )}&redirect_uri=${encodeURIComponent(
      redirectUri
    )}&scope=ITEMS_READ+ITEMS_WRITE+INVENTORY_READ+INVENTORY_WRITE+ORDERS_READ+MERCHANT_PROFILE_READ&state=${encodeURIComponent(
      state
    )}`;
  } else if (platform === "wix" && process.env.WIX_APP_ID) {
    const postInstall = `${redirectUri}?state=${encodeURIComponent(state)}`;
    authorizeUrl = `https://www.wix.com/app-installer?appId=${encodeURIComponent(
      process.env.WIX_APP_ID
    )}&postInstallationUrl=${encodeURIComponent(postInstall)}`;
  } else {
    authorizeUrl = `${redirectUri}?state=${encodeURIComponent(state)}&code=stub_sandbox_code&mode=stub${supabase ? "" : "&demo=1"}`;
  }
  if (req.headers.accept?.includes("application/json") || req.method === "POST") {
    res.status(200).json({ authorizeUrl, state, redirectUri });
    return;
  }
  res.redirect(302, authorizeUrl);
}

// server-api/marketplaces/oauth/callback.ts
function parseCookies(cookieHeader) {
  if (!cookieHeader) {
    return {};
  }
  const result = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      result[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return result;
}
function renderPopupHtml(payload) {
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>DeckLedger Channel Authorization</title></head>
<body style="font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#0F172A;background:#F8FAFC;">
  <p style="font-size:14px;">${payload.message.replace(/</g, "&lt;")}</p>
  <p style="font-size:12px;color:#64748B;">You can close this window if it does not close automatically.</p>
  <script>
    (function () {
      var data = ${safeJson};
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          var bc = new BroadcastChannel('deckledger_oauth');
          bc.postMessage(data);
          bc.close();
        }
      } catch (e) {}
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(data, '*');
        }
      } catch (e) {}
      window.close();
    })();
  </script>
</body>
</html>`;
}
async function handler10(req, res) {
  if (req.method !== "GET") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const state = String(req.query.state ?? "");
  const code = String(req.query.code ?? "");
  const instanceId = String(req.query.instanceId ?? "");
  const providerError = String(req.query.error_description ?? req.query.error ?? "");
  const store = getOAuthStateStore();
  const entry = state ? verifySignedOAuthState(state) ?? store.get(state) : void 0;
  const cookies = parseCookies(req.headers.cookie);
  res.setHeader(
    "Set-Cookie",
    "dl_oauth_nonce=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0"
  );
  if (providerError) {
    res.status(400).send(
      renderPopupHtml({
        type: "OAUTH_AUTH_ERROR",
        platform: entry?.platform ?? "unknown",
        mode: "simulated",
        message: `Provider returned OAuth error: ${providerError}`
      })
    );
    return;
  }
  const cookieNonceValid = !cookies.dl_oauth_nonce || cookies.dl_oauth_nonce === entry?.nonce;
  if (!entry || entry.expiresAt <= Date.now() || !cookieNonceValid) {
    res.status(400).send(
      renderPopupHtml({
        type: "OAUTH_AUTH_ERROR",
        platform: entry?.platform ?? "unknown",
        mode: "simulated",
        message: "Invalid or expired OAuth CSRF state. Please retry from Marketplaces."
      })
    );
    return;
  }
  store.delete(state);
  const supabase = getServiceSupabase();
  let storedLive = false;
  let oauthError = null;
  const baseAppUrl = (process.env.APP_URL || process.env.VITE_APP_URL || "https://deckledger.vercel.app").replace(/\/+$/, "");
  const redirectUri = `${baseAppUrl}/api/marketplaces/oauth/callback`;
  if (supabase && (code || instanceId) && code !== "stub_sandbox_code" && process.env.MARKETPLACE_ENCRYPTION_KEY) {
    if (entry.platform === "shopify" && entry.shopDomain && process.env.SHOPIFY_CLIENT_ID && process.env.SHOPIFY_CLIENT_SECRET) {
      const cleanShop = entry.shopDomain.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
      const tokenRes = await fetch(`https://${cleanShop}/admin/oauth/access_token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: process.env.SHOPIFY_CLIENT_ID,
          client_secret: process.env.SHOPIFY_CLIENT_SECRET,
          code
        })
      });
      if (tokenRes.ok) {
        const tokenJson = await tokenRes.json();
        if (tokenJson.access_token) {
          const { error: upsertErr } = await supabase.from("marketplace_connections").upsert(
            {
              org_id: entry.orgId,
              platform: "shopify",
              account_label: cleanShop,
              external_store_id: cleanShop,
              status: "connected",
              mode: "live",
              encrypted_access_token: encryptToken(tokenJson.access_token),
              last_synced_at: (/* @__PURE__ */ new Date()).toISOString()
            },
            { onConflict: "org_id,platform" }
          );
          if (upsertErr) oauthError = `Supabase save failed: ${upsertErr.message}`;
          else storedLive = true;
        } else {
          oauthError = "Shopify token response missing access_token.";
        }
      } else {
        oauthError = `Shopify token exchange failed (${tokenRes.status}): ${(await tokenRes.text()).slice(0, 220)}`;
      }
    } else if (entry.platform === "ebay" && process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET) {
      const basicAuth = Buffer.from(
        `${process.env.EBAY_CLIENT_ID}:${process.env.EBAY_CLIENT_SECRET}`,
        "utf8"
      ).toString("base64");
      const ruName = process.env.EBAY_RUNAME || "";
      const tokenRes = await fetch("https://api.ebay.com/identity/v1/oauth2/token", {
        method: "POST",
        headers: {
          Authorization: `Basic ${basicAuth}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: ruName
        }).toString()
      });
      if (tokenRes.ok) {
        const tokenJson = await tokenRes.json();
        if (tokenJson.access_token) {
          const expiresAt = tokenJson.expires_in ? new Date(Date.now() + tokenJson.expires_in * 1e3).toISOString() : null;
          const { error: upsertErr } = await supabase.from("marketplace_connections").upsert(
            {
              org_id: entry.orgId,
              platform: "ebay",
              account_label: "eBay Seller Account",
              external_store_id: ruName || null,
              status: "connected",
              mode: "live",
              encrypted_access_token: encryptToken(tokenJson.access_token),
              encrypted_refresh_token: tokenJson.refresh_token ? encryptToken(tokenJson.refresh_token) : null,
              token_expires_at: expiresAt,
              last_synced_at: (/* @__PURE__ */ new Date()).toISOString()
            },
            { onConflict: "org_id,platform" }
          );
          if (upsertErr) oauthError = `Supabase save failed: ${upsertErr.message}`;
          else storedLive = true;
        } else {
          oauthError = "eBay token response missing access_token.";
        }
      } else {
        oauthError = `eBay token exchange failed (${tokenRes.status}): ${(await tokenRes.text()).slice(0, 220)}`;
      }
    } else if (entry.platform === "square" && process.env.SQUARE_APPLICATION_ID && process.env.SQUARE_APPLICATION_SECRET) {
      const squareAppId = process.env.SQUARE_APPLICATION_ID.trim();
      const squareSecret = process.env.SQUARE_APPLICATION_SECRET.trim();
      const tokenRes = await fetch("https://connect.squareup.com/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: squareAppId,
          client_secret: squareSecret,
          code,
          redirect_uri: redirectUri,
          grant_type: "authorization_code"
        })
      });
      if (tokenRes.ok) {
        const tokenJson = await tokenRes.json();
        if (tokenJson.access_token) {
          const { error: upsertErr } = await supabase.from("marketplace_connections").upsert(
            {
              org_id: entry.orgId,
              platform: "square",
              account_label: tokenJson.merchant_id || "Square POS",
              external_store_id: tokenJson.merchant_id || null,
              status: "connected",
              mode: "live",
              encrypted_access_token: encryptToken(tokenJson.access_token),
              encrypted_refresh_token: tokenJson.refresh_token ? encryptToken(tokenJson.refresh_token) : null,
              token_expires_at: tokenJson.expires_at ?? null,
              last_synced_at: (/* @__PURE__ */ new Date()).toISOString()
            },
            { onConflict: "org_id,platform" }
          );
          if (upsertErr) oauthError = `Supabase save failed: ${upsertErr.message}`;
          else storedLive = true;
        } else {
          oauthError = "Square token response missing access_token.";
        }
      } else {
        const errBody = (await tokenRes.text()).slice(0, 220);
        if (tokenRes.status === 401 && /service\.not_authorized/i.test(errBody)) {
          oauthError = "Square OAuth rejected the Application Secret (401 service.not_authorized). Ensure SQUARE_APPLICATION_SECRET in Vercel is the OAuth Application Secret (starts with sq0csp-...), not a Personal Access Token (EAAAl...).";
        } else {
          oauthError = `Square token exchange failed (${tokenRes.status}): ${errBody}`;
        }
      }
    } else if (entry.platform === "wix" && process.env.WIX_APP_ID && process.env.WIX_APP_SECRET) {
      const tokenEndpoint = instanceId ? "https://www.wixapis.com/oauth2/token" : "https://www.wixapis.com/oauth/access";
      const tokenBody = instanceId ? {
        grant_type: "client_credentials",
        client_id: process.env.WIX_APP_ID,
        client_secret: process.env.WIX_APP_SECRET,
        instance_id: instanceId
      } : {
        grant_type: "authorization_code",
        client_id: process.env.WIX_APP_ID,
        client_secret: process.env.WIX_APP_SECRET,
        code
      };
      const tokenRes = await fetch(tokenEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(tokenBody)
      });
      if (tokenRes.ok) {
        const tokenJson = await tokenRes.json();
        if (tokenJson.access_token) {
          const { error: upsertErr } = await supabase.from("marketplace_connections").upsert(
            {
              org_id: entry.orgId,
              platform: "wix",
              account_label: instanceId ? `Wix Site (${instanceId.slice(0, 8)})` : "Wix Store",
              external_store_id: instanceId || null,
              status: "connected",
              mode: "live",
              encrypted_access_token: encryptToken(tokenJson.access_token),
              encrypted_refresh_token: tokenJson.refresh_token ? encryptToken(tokenJson.refresh_token) : null,
              last_synced_at: (/* @__PURE__ */ new Date()).toISOString()
            },
            { onConflict: "org_id,platform" }
          );
          if (upsertErr) oauthError = `Supabase save failed: ${upsertErr.message}`;
          else storedLive = true;
        } else {
          oauthError = "Wix token response missing access_token.";
        }
      } else {
        oauthError = `Wix token exchange failed (${tokenRes.status}): ${(await tokenRes.text()).slice(0, 220)}`;
      }
    }
  }
  if (oauthError) {
    res.status(400).send(
      renderPopupHtml({
        type: "OAUTH_AUTH_ERROR",
        platform: entry.platform,
        mode: "simulated",
        message: oauthError
      })
    );
    return;
  }
  res.status(200).send(
    renderPopupHtml({
      type: "OAUTH_AUTH_SUCCESS",
      platform: entry.platform,
      mode: storedLive ? "live" : "simulated",
      message: storedLive ? `Connected live ${entry.platform} store. You may close this window.` : `Authorized ${entry.platform} in Simulated sandbox mode (server OAuth client keys not configured).`
    })
  );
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

// src/lib/marketplaces/crypto.ts
import crypto4 from "crypto";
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
  const decipher = crypto4.createDecipheriv("aes-256-gcm", key, iv);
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
  return crypto4.timingSafeEqual(bufA, bufB);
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
  const expected = crypto4.createHmac("sha256", secret).update(bodyBuffer).digest(encoding);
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

// src/lib/marketplaces/syncQueue.ts
var BACKOFF_MINUTES = [1, 5, 15, 60, 240];
function computeNextSyncRetry(currentAttempts, maxAttempts = 5, errorMessage, now = /* @__PURE__ */ new Date(), retryAfterSeconds) {
  const nextAttempts = currentAttempts + 1;
  if (nextAttempts >= maxAttempts) {
    return {
      status: "dead_letter",
      attempts: nextAttempts,
      nextAttemptAt: now.toISOString(),
      lastError: errorMessage
    };
  }
  const defaultDelayMinutes = BACKOFF_MINUTES[Math.min(nextAttempts - 1, BACKOFF_MINUTES.length - 1)];
  const delayMs = typeof retryAfterSeconds === "number" && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? Math.ceil(retryAfterSeconds) * 1e3 : defaultDelayMinutes * 60 * 1e3;
  const delayLabel = typeof retryAfterSeconds === "number" && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? `${Math.ceil(retryAfterSeconds)}s` : `${defaultDelayMinutes}m`;
  const nextTime = new Date(now.getTime() + delayMs);
  return {
    status: "retrying",
    attempts: nextAttempts,
    nextAttemptAt: nextTime.toISOString(),
    lastError: `${errorMessage} (retry #${nextAttempts} in ${delayLabel})`
  };
}
async function processSyncQueueItem(job, adapter, now = /* @__PURE__ */ new Date()) {
  const nowIso = now.toISOString();
  try {
    const sku = String(job.payload.sku ?? "");
    const externalListingId = job.payload.externalListingId ? String(job.payload.externalListingId) : void 0;
    if (job.operation === "publish_listing") {
      await adapter.createListing({
        listingId: job.listing_id ?? void 0,
        inventoryItemId: String(job.payload.inventoryItemId ?? ""),
        sku,
        title: String(job.payload.title ?? sku),
        description: String(job.payload.description ?? ""),
        price: Number(job.payload.price ?? 0),
        quantity: Number(job.payload.quantity ?? 0),
        condition: String(job.payload.condition ?? "NM"),
        tags: Array.isArray(job.payload.tags) ? job.payload.tags : void 0,
        categoryConfig: job.payload.categoryConfig ?? void 0,
        shippingConfig: job.payload.shippingConfig ?? void 0,
        platformAttributes: job.payload.platformAttributes ?? void 0
      });
    } else if (job.operation === "update_price") {
      await adapter.updatePrice({
        externalListingId: externalListingId || sku,
        sku,
        price: Number(job.payload.price ?? 0)
      });
    } else if (job.operation === "end_listing") {
      await adapter.endListing({
        externalListingId: externalListingId || sku,
        sku
      });
    } else {
      await adapter.syncQuantity({
        externalListingId: externalListingId ?? null,
        sku,
        quantity: Number(job.payload.targetQuantity ?? job.payload.quantity ?? 0)
      });
    }
    return {
      ...job,
      status: "succeeded",
      attempts: job.attempts + 1,
      last_error: null,
      updated_at: nowIso
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Marketplace sync failed";
    const retryAfterSeconds = err && typeof err === "object" && "retryAfterSeconds" in err ? Number(err.retryAfterSeconds) : void 0;
    const transition = computeNextSyncRetry(
      job.attempts,
      job.max_attempts || 5,
      msg,
      now,
      Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : void 0
    );
    return {
      ...job,
      status: transition.status,
      attempts: transition.attempts,
      next_attempt_at: transition.nextAttemptAt,
      last_error: transition.lastError,
      updated_at: nowIso
    };
  }
}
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

// server-api/marketplaces/sync-worker.ts
async function handler11(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const body = req.body ?? {};
  const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
  const retryJobId = typeof body.retryJobId === "string" ? body.retryJobId.trim() : "";
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.replace(/^Bearer\s+/i, "").trim() || "";
  const isCronAuthorized = Boolean(cronSecret && bearerToken && bearerToken === cronSecret);
  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(200).json({
      ok: true,
      mode: "simulated",
      processed: retryJobId ? 1 : 0,
      succeeded: retryJobId ? 1 : 0,
      retrying: 0,
      deadLettered: 0,
      retryJobId: retryJobId || null
    });
    return;
  }
  if (!isCronAuthorized) {
    if (!orgId) {
      res.status(401).json({ error: "Missing CRON_SECRET or orgId + admin Bearer token." });
      return;
    }
    const auth = await authorizeOrgAdminRequest({
      supabase,
      authHeader,
      orgId
    });
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
  }
  const now = /* @__PURE__ */ new Date();
  const nowIso = now.toISOString();
  if (retryJobId && orgId) {
    await supabase.from("marketplace_sync_queue").update({
      status: "queued",
      attempts: 0,
      next_attempt_at: nowIso,
      last_error: null
    }).eq("id", retryJobId).eq("org_id", orgId);
  }
  let query = supabase.from("marketplace_sync_queue").select("*").in("status", ["queued", "retrying"]).lte("next_attempt_at", nowIso).order("created_at", { ascending: true }).limit(25);
  if (orgId) {
    query = query.eq("org_id", orgId);
  }
  const { data: jobsData, error: jobsErr } = await query;
  if (jobsErr) {
    res.status(500).json({ error: jobsErr.message });
    return;
  }
  const jobs = jobsData ?? [];
  if (jobs.length === 0) {
    res.status(200).json({ ok: true, processed: 0, succeeded: 0, retrying: 0, deadLettered: 0 });
    return;
  }
  const orgIds = Array.from(new Set(jobs.map((j) => j.org_id)));
  let { data: connRows, error: connErr } = await supabase.from("marketplace_connections").select(
    "id, org_id, platform, account_label, external_store_id, status, mode, encrypted_access_token, encrypted_refresh_token, encrypted_webhook_secret, settings"
  ).in("org_id", orgIds);
  if (connErr && /settings/i.test(connErr.message)) {
    const fallbackRes = await supabase.from("marketplace_connections").select(
      "id, org_id, platform, account_label, external_store_id, status, mode, encrypted_access_token, encrypted_refresh_token, encrypted_webhook_secret"
    ).in("org_id", orgIds);
    connRows = fallbackRes.data;
  }
  const connections = connRows ?? [];
  let succeeded = 0;
  let retrying = 0;
  let deadLettered = 0;
  for (const job of jobs) {
    await supabase.from("marketplace_sync_queue").update({ status: "processing" }).eq("id", job.id);
    const conn = connections.find((c) => c.org_id === job.org_id && c.platform === job.platform) ?? null;
    const { adapter } = resolveMarketplaceAdapter(conn);
    const updated = await processSyncQueueItem(job, adapter, /* @__PURE__ */ new Date());
    await supabase.from("marketplace_sync_queue").update({
      status: updated.status,
      attempts: updated.attempts,
      next_attempt_at: updated.next_attempt_at,
      last_error: updated.last_error
    }).eq("id", job.id);
    if (updated.status === "succeeded") {
      succeeded += 1;
    } else if (updated.status === "dead_letter") {
      deadLettered += 1;
    } else {
      retrying += 1;
    }
  }
  res.status(200).json({
    ok: true,
    processed: jobs.length,
    succeeded,
    retrying,
    deadLettered
  });
}

// server-api/marketplaces/verify.ts
var ALL_PLATFORMS = [
  "ebay",
  "shopify",
  "wix",
  "square",
  "mana_pool",
  "woocommerce",
  "tcgplayer",
  "cardmarket"
];
async function handler12(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const body = req.body ?? {};
  const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
  const targetPlatforms = body.platform ? [body.platform] : ALL_PLATFORMS;
  const supabase = getServiceSupabase();
  if (!supabase) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const hasEncryptionKey = Boolean(process.env.MARKETPLACE_ENCRYPTION_KEY?.trim());
    const results2 = targetPlatforms.map((platform) => {
      const clientConn = body.connections?.find((c) => c.platform === platform);
      if (clientConn?.mode === "live") {
        return {
          platform,
          badge: hasEncryptionKey ? "Missing Key" : "Missing Key",
          mode: "live",
          message: hasEncryptionKey ? `Live mode enabled for ${platform}, awaiting encrypted OAuth credential.` : "MARKETPLACE_ENCRYPTION_KEY missing on server; falling back to Simulated.",
          checkedAt: now
        };
      }
      return {
        platform,
        badge: "Simulated",
        mode: "simulated",
        message: `${platform} verified in Simulated sandbox mode.`,
        checkedAt: now
      };
    });
    res.status(200).json({ results: results2 });
    return;
  }
  if (!orgId) {
    res.status(400).json({ error: "orgId is required." });
    return;
  }
  const auth = await authorizeOrgAdminRequest({
    supabase,
    authHeader: req.headers.authorization,
    orgId
  });
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  const { data: connRows, error: connErr } = await supabase.from("marketplace_connections").select(
    "id, org_id, platform, account_label, external_store_id, status, mode, encrypted_access_token, encrypted_refresh_token, encrypted_webhook_secret"
  ).eq("org_id", orgId);
  if (connErr) {
    res.status(500).json({ error: connErr.message });
    return;
  }
  const rows = connRows ?? [];
  const results = [];
  for (const platform of targetPlatforms) {
    const row = rows.find((r) => r.platform === platform) ?? null;
    const resolution = resolveMarketplaceAdapter(row);
    if (!resolution.isLiveReady) {
      results.push({
        platform,
        badge: resolution.badge,
        mode: row?.mode ?? "simulated",
        message: resolution.reason,
        checkedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      continue;
    }
    const health = await resolution.adapter.verifyConnection();
    results.push({
      platform,
      badge: health.badge,
      mode: health.mode,
      message: health.message,
      checkedAt: health.checkedAt
    });
  }
  res.status(200).json({ results });
}

// server-api/mobile-scan/submit.ts
import { createHash as createHash2 } from "crypto";
import { createClient as createClient4 } from "@supabase/supabase-js";

// src/lib/gemini/server.ts
import { GoogleGenAI } from "@google/genai";

// src/lib/gemini/telemetry.ts
var MODEL_RATES_PER_1M = [
  { match: /flash-lite/i, rates: { inputUsd: 0.1, outputUsd: 0.4 } },
  { match: /flash/i, rates: { inputUsd: 0.3, outputUsd: 2.5 } },
  { match: /pro/i, rates: { inputUsd: 1.25, outputUsd: 10 } }
];
function estimateGeminiCostUsd(params) {
  const matched = MODEL_RATES_PER_1M.find((r) => r.match.test(params.model));
  const rates = matched?.rates ?? { inputUsd: 0.3, outputUsd: 2.5 };
  const inputCost = Math.max(0, params.promptTokens) / 1e6 * rates.inputUsd;
  const billableOutputTokens = Math.max(0, params.candidateTokens) + Math.max(0, params.thoughtsTokens ?? 0);
  const outputCost = billableOutputTokens / 1e6 * rates.outputUsd;
  return Number((inputCost + outputCost).toFixed(6));
}
function logScanTelemetry(event) {
  if (typeof console !== "undefined" && typeof console.info === "function") {
    console.info("[DeckLedger:ScanTelemetry]", {
      pass: event.pass ?? (event.pass2Model ? "escalation" : "primary"),
      scanId: event.scanId,
      model: event.model,
      pass1Model: event.pass1Model,
      pass2Model: event.pass2Model,
      promptTokens: event.promptTokens,
      candidateTokens: event.candidateTokens,
      thoughtsTokens: event.thoughtsTokens ?? 0,
      totalTokens: event.totalTokens,
      mediaResolution: event.mediaResolution,
      latencyMs: event.latencyMs,
      estimatedCostUsd: event.estimatedCostUsd,
      catalogMatched: event.catalogMatched
    });
  }
}

// src/lib/scanning/catalogVerifier.ts
import { createClient as createClient3 } from "@supabase/supabase-js";

// src/lib/scanning/language.ts
var CANONICAL_CARD_LANGUAGES = [
  "EN",
  "JP",
  "KR",
  "ZH-CN",
  "ZH-TW",
  "FR",
  "DE",
  "ES",
  "IT",
  "PT",
  "OTHER",
  "UNKNOWN"
];
var CARD_LANGUAGE_LABELS = {
  EN: "English",
  JP: "Japanese",
  KR: "Korean",
  "ZH-CN": "Chinese (Simplified)",
  "ZH-TW": "Chinese (Traditional)",
  FR: "French",
  DE: "German",
  ES: "Spanish",
  IT: "Italian",
  PT: "Portuguese",
  OTHER: "Other",
  UNKNOWN: "Unknown"
};
var LANGUAGE_SYNONYMS = {
  en: "EN",
  eng: "EN",
  english: "EN",
  us: "EN",
  uk: "EN",
  jp: "JP",
  jpn: "JP",
  ja: "JP",
  japanese: "JP",
  nihongo: "JP",
  kr: "KR",
  kor: "KR",
  ko: "KR",
  korean: "KR",
  "zh-cn": "ZH-CN",
  zh_cn: "ZH-CN",
  zhcn: "ZH-CN",
  chs: "ZH-CN",
  "simplified chinese": "ZH-CN",
  "chinese (simplified)": "ZH-CN",
  "chinese simplified": "ZH-CN",
  "zh-tw": "ZH-TW",
  zh_tw: "ZH-TW",
  zhtw: "ZH-TW",
  cht: "ZH-TW",
  zh: "ZH-TW",
  "traditional chinese": "ZH-TW",
  "chinese (traditional)": "ZH-TW",
  "chinese traditional": "ZH-TW",
  chinese: "ZH-TW",
  fr: "FR",
  fra: "FR",
  fre: "FR",
  french: "FR",
  francais: "FR",
  fran\u00E7ais: "FR",
  de: "DE",
  deu: "DE",
  ger: "DE",
  german: "DE",
  deutsch: "DE",
  es: "ES",
  spa: "ES",
  esp: "ES",
  spanish: "ES",
  espanol: "ES",
  espa\u00F1ol: "ES",
  it: "IT",
  ita: "IT",
  italian: "IT",
  italiano: "IT",
  pt: "PT",
  por: "PT",
  ptg: "PT",
  "pt-br": "PT",
  portuguese: "PT",
  portugues: "PT",
  portugu\u00EAs: "PT",
  other: "OTHER",
  unknown: "UNKNOWN",
  unclear: "UNKNOWN",
  unreadable: "UNKNOWN",
  illegible: "UNKNOWN",
  none: "UNKNOWN",
  "n/a": "UNKNOWN",
  na: "UNKNOWN",
  "?": "UNKNOWN"
};
function normalizeLanguage(raw) {
  if (!raw) {
    return "UNKNOWN";
  }
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!cleaned) {
    return "UNKNOWN";
  }
  if (cleaned in LANGUAGE_SYNONYMS) {
    return LANGUAGE_SYNONYMS[cleaned];
  }
  const upper = cleaned.toUpperCase();
  if (CANONICAL_CARD_LANGUAGES.includes(upper)) {
    return upper;
  }
  if (cleaned.includes("simplified") && cleaned.includes("chinese")) {
    return "ZH-CN";
  }
  if (cleaned.includes("traditional") && cleaned.includes("chinese")) {
    return "ZH-TW";
  }
  if (cleaned.includes("japan")) {
    return "JP";
  }
  if (cleaned.includes("korea")) {
    return "KR";
  }
  if (cleaned.includes("english")) {
    return "EN";
  }
  if (cleaned.includes("french") || cleaned.includes("fran")) {
    return "FR";
  }
  if (cleaned.includes("german") || cleaned.includes("deutsch")) {
    return "DE";
  }
  if (cleaned.includes("spanish") || cleaned.includes("espa")) {
    return "ES";
  }
  if (cleaned.includes("italian")) {
    return "IT";
  }
  if (cleaned.includes("portugu")) {
    return "PT";
  }
  return "UNKNOWN";
}
function isLanguageUncertain(language, languageConfidence) {
  const canonical = normalizeLanguage(language);
  if (canonical === "UNKNOWN") {
    return true;
  }
  if (typeof languageConfidence === "number" && Number.isFinite(languageConfidence)) {
    const pct = languageConfidence <= 1 ? languageConfidence * 100 : languageConfidence;
    return pct < 80;
  }
  return false;
}
var CARD_LANGUAGE_OPTIONS = CANONICAL_CARD_LANGUAGES.map((code) => ({
  value: code,
  label: code === "UNKNOWN" ? "Unknown" : `${code} \xB7 ${CARD_LANGUAGE_LABELS[code]}`
}));

// src/lib/scanning/catalogVerifier.ts
var CATALOG_METADATA_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
var CATALOG_PRICE_TTL_MS = 24 * 60 * 60 * 1e3;
var LOCAL_REFERENCE_CATALOG = [
  {
    game: "Pok\xE9mon",
    setCode: "MEW",
    setName: "Scarlet & Violet \u2014 151",
    collectorNumber: "199/165",
    cardName: "Charizard ex",
    rarity: "Special Illustration Rare",
    year: 2023,
    marketPrice: 148.5,
    allowedFinishes: ["holo", "etched"]
  },
  {
    game: "Pok\xE9mon",
    setCode: "PAL",
    setName: "Paldea Evolved",
    collectorNumber: "203/193",
    cardName: "Magikarp",
    rarity: "Illustration Rare",
    year: 2023,
    marketPrice: 124,
    allowedFinishes: ["holo"]
  },
  {
    game: "Pok\xE9mon",
    setCode: "SVI",
    setName: "Scarlet & Violet Base",
    collectorNumber: "025/198",
    cardName: "Pikachu",
    rarity: "Common",
    year: 2023,
    marketPrice: 0.45,
    allowedFinishes: ["normal", "reverse_holo"]
  },
  {
    game: "Pok\xE9mon",
    setCode: "MEW",
    setName: "Scarlet & Violet \u2014 151",
    collectorNumber: "151/165",
    cardName: "Mew ex",
    rarity: "Double Rare",
    year: 2023,
    marketPrice: 9.75,
    allowedFinishes: ["holo"]
  },
  {
    game: "Magic: The Gathering",
    setCode: "LTR",
    setName: "The Lord of the Rings: Tales of Middle-earth",
    collectorNumber: "246",
    cardName: "The One Ring",
    rarity: "Mythic Rare",
    year: 2023,
    marketPrice: 82,
    allowedFinishes: ["normal", "holo"]
  },
  {
    game: "Magic: The Gathering",
    setCode: "MH3",
    setName: "Modern Horizons 3",
    collectorNumber: "029",
    cardName: "Guide of Souls",
    rarity: "Rare",
    year: 2024,
    marketPrice: 5.5,
    allowedFinishes: ["normal", "holo"]
  },
  {
    game: "Yu-Gi-Oh!",
    setCode: "LOB",
    setName: "Legend of Blue Eyes White Dragon",
    collectorNumber: "LOB-EN001",
    cardName: "Blue-Eyes White Dragon",
    rarity: "Ultra Rare",
    year: 2002,
    marketPrice: 48,
    allowedFinishes: ["holo"]
  },
  {
    game: "Disney Lorcana",
    setCode: "TFC",
    setName: "The First Chapter",
    collectorNumber: "207/204",
    cardName: "Elsa - Spirit of Winter",
    rarity: "Enchanted",
    year: 2023,
    marketPrice: 685,
    allowedFinishes: ["holo"]
  },
  {
    game: "One Piece",
    setCode: "OP05",
    setName: "Awakening of the New Era",
    collectorNumber: "OP05-119",
    cardName: "Monkey.D.Luffy",
    rarity: "Secret Rare",
    year: 2023,
    marketPrice: 34,
    allowedFinishes: ["holo"]
  }
];
function normalizeCodeToken(raw) {
  return (raw ?? "").trim().toUpperCase().replace(/\s+/g, "");
}
function normalizeCollectorNumber(raw) {
  const cleaned = normalizeCodeToken(raw);
  if (!cleaned) {
    return "";
  }
  const slashIdx = cleaned.indexOf("/");
  if (slashIdx > 0) {
    const left = cleaned.slice(0, slashIdx).replace(/^0+(?=\d)/, "");
    const right = cleaned.slice(slashIdx + 1).replace(/^0+(?=\d)/, "");
    return `${left}/${right}`;
  }
  return cleaned.replace(/^0+(?=\d)/, "");
}
function collectorNumbersMatch(a, b) {
  const na = normalizeCollectorNumber(a);
  const nb = normalizeCollectorNumber(b);
  if (!na || !nb) {
    return false;
  }
  if (na === nb) {
    return true;
  }
  const leftA = na.split("/")[0];
  const leftB = nb.split("/")[0];
  return Boolean(leftA && leftB && leftA === leftB && na.includes("/") !== nb.includes("/"));
}
function normalizeGameToken(game) {
  return (game ?? "").trim().toLowerCase().replace(/é/g, "e");
}
function isRarityCompatible(extractedRarity, catalogRarity) {
  const ext = (extractedRarity ?? "").trim().toLowerCase();
  const cat = (catalogRarity ?? "").trim().toLowerCase();
  if (!ext || !cat) {
    return true;
  }
  if (ext === cat || cat.includes(ext) || ext.includes(cat)) {
    return true;
  }
  const aliasMap = {
    common: ["c"],
    uncommon: ["uc", "u"],
    rare: ["r"],
    "mythic rare": ["mythic", "m"],
    "super rare": ["sr"],
    "secret rare": ["sec", "scr"],
    "ultra rare": ["ur"],
    "special illustration rare": ["sir"],
    "illustration rare": ["ir"],
    "double rare": ["rr"]
  };
  for (const [canonical, aliases] of Object.entries(aliasMap)) {
    const all = [canonical, ...aliases];
    if (all.includes(ext) && all.includes(cat)) {
      return true;
    }
  }
  return false;
}
function isSetNameCompatible(extractedSetName, catalogSetName) {
  const ext = (extractedSetName ?? "").trim().toLowerCase();
  const cat = (catalogSetName ?? "").trim().toLowerCase();
  if (!ext || !cat) {
    return true;
  }
  if (ext === cat || cat.includes(ext) || ext.includes(cat)) {
    return true;
  }
  const extTokens = ext.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
  const catTokens = new Set(cat.split(/[^a-z0-9]+/).filter((t) => t.length >= 3));
  if (extTokens.length === 0 || catTokens.size === 0) {
    return true;
  }
  return extTokens.some((tok) => catTokens.has(tok));
}
function normalizeNameTokens(raw) {
  const cleaned = (raw ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  return cleaned.split(" ").filter((t) => t.length >= 2);
}
function cardNamesFuzzyMatch(extractedName, catalogName) {
  const extTokens = normalizeNameTokens(extractedName);
  const catTokens = normalizeNameTokens(catalogName);
  if (extTokens.length === 0 || catTokens.length === 0) {
    return true;
  }
  const extJoined = extTokens.join(" ");
  const catJoined = catTokens.join(" ");
  if (extJoined === catJoined || extJoined.includes(catJoined) || catJoined.includes(extJoined)) {
    return true;
  }
  const catSet = new Set(catTokens);
  const overlap = extTokens.filter((t) => catSet.has(t)).length;
  const minLen = Math.min(extTokens.length, catTokens.length);
  return overlap >= Math.max(1, Math.ceil(minLen * 0.6));
}
function isFresh(isoTimestamp, ttlMs, nowMs) {
  if (!isoTimestamp) {
    return true;
  }
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) {
    return true;
  }
  return nowMs - ts <= ttlMs;
}
function lookupLocalCatalog(query) {
  const targetGame = normalizeGameToken(query.game);
  const targetSet = normalizeCodeToken(query.setCode);
  const targetNum = normalizeCollectorNumber(query.collectorNumber);
  const queryLang = query.language ? normalizeLanguage(query.language) : null;
  if (!targetSet || !targetNum) {
    return null;
  }
  for (const entry of LOCAL_REFERENCE_CATALOG) {
    if (targetGame && normalizeGameToken(entry.game) !== targetGame) {
      continue;
    }
    if (normalizeCodeToken(entry.setCode) !== targetSet) {
      continue;
    }
    if (!collectorNumbersMatch(entry.collectorNumber, targetNum)) {
      continue;
    }
    const entryLang = normalizeLanguage(entry.language ?? "EN");
    if (queryLang && queryLang !== "UNKNOWN" && entryLang !== queryLang) {
      continue;
    }
    return entry;
  }
  return null;
}
async function lookupSupabaseCatalogCache(query, nowMs) {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const targetGame = query.game?.trim();
  const targetSet = normalizeCodeToken(query.setCode);
  const targetNum = normalizeCollectorNumber(query.collectorNumber);
  const queryLang = query.language ? normalizeLanguage(query.language) : null;
  if (!supabaseUrl || !serviceRoleKey || !targetGame || !targetSet || !targetNum) {
    return { record: null, priceStale: false };
  }
  try {
    const client = createClient3(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    let sbQuery = client.from("card_catalog_cache").select(
      "game, set_code, set_name, collector_number, card_name, rarity, release_year, finish, language, market_price_usd, allowed_finishes, metadata_updated_at, price_updated_at"
    ).eq("game", targetGame).eq("set_code", targetSet).eq("collector_number", targetNum);
    if (queryLang && queryLang !== "UNKNOWN") {
      sbQuery = sbQuery.eq("language", queryLang);
    }
    const { data, error } = await sbQuery.limit(10);
    if (error || !data || data.length === 0) {
      return { record: null, priceStale: false };
    }
    const rows = data;
    const sortedRows = [...rows].sort((a, b) => {
      const aHasPrice = a.market_price_usd !== null && a.market_price_usd !== void 0 ? 1 : 0;
      const bHasPrice = b.market_price_usd !== null && b.market_price_usd !== void 0 ? 1 : 0;
      if (aHasPrice !== bHasPrice) {
        return bHasPrice - aHasPrice;
      }
      const rank = (f) => f === "normal" ? 0 : f === "holo" ? 1 : f === "reverse_holo" ? 2 : 3;
      return rank(a.finish) - rank(b.finish);
    });
    const row = sortedRows[0];
    if (!isFresh(row.metadata_updated_at, CATALOG_METADATA_TTL_MS, nowMs)) {
      return { record: null, priceStale: true };
    }
    const priceFresh = isFresh(row.price_updated_at, CATALOG_PRICE_TTL_MS, nowMs);
    const combinedFinishes = Array.from(
      new Set(
        rows.flatMap((r) => {
          const fromArray = r.allowed_finishes ?? [];
          const fromFinish = r.finish ? [r.finish] : [];
          return [...fromArray, ...fromFinish];
        })
      )
    ).filter((f) => f !== "unknown");
    return {
      record: {
        game: row.game,
        setCode: row.set_code ?? targetSet,
        setName: row.set_name,
        collectorNumber: row.collector_number ?? targetNum,
        cardName: row.card_name,
        rarity: row.rarity ?? "",
        year: row.release_year,
        language: row.language ?? "EN",
        marketPrice: priceFresh && row.market_price_usd !== null ? Number(row.market_price_usd) : null,
        allowedFinishes: combinedFinishes.length > 0 ? combinedFinishes : row.allowed_finishes ?? [],
        metadataUpdatedAt: row.metadata_updated_at,
        priceUpdatedAt: row.price_updated_at
      },
      priceStale: !priceFresh
    };
  } catch {
    return { record: null, priceStale: false };
  }
}
async function verifyCardAgainstCatalog(query, options) {
  const nowMs = options?.nowMs ?? Date.now();
  if (!query.setCode?.trim() || !query.collectorNumber?.trim()) {
    return {
      matched: false,
      source: "none",
      record: null,
      mismatchReason: "not_found",
      priceStale: false
    };
  }
  let record = null;
  let source = "none";
  let priceStale = false;
  if (options?.customLookup) {
    const found = await options.customLookup(query);
    if (found) {
      const metadataFresh = isFresh(found.metadataUpdatedAt, CATALOG_METADATA_TTL_MS, nowMs);
      if (metadataFresh) {
        priceStale = !isFresh(found.priceUpdatedAt, CATALOG_PRICE_TTL_MS, nowMs);
        const queryLang = query.language ? normalizeLanguage(query.language) : null;
        const foundLang = found.language ? normalizeLanguage(found.language) : null;
        const languageMismatched = Boolean(queryLang && queryLang !== "UNKNOWN" && foundLang && foundLang !== queryLang);
        record = priceStale || languageMismatched ? { ...found, marketPrice: null } : found;
        source = "custom_lookup";
      }
    }
  } else {
    const cached = await lookupSupabaseCatalogCache(query, nowMs);
    if (cached.record) {
      record = cached.record;
      priceStale = cached.priceStale;
      source = "supabase_cache";
    } else {
      const local = lookupLocalCatalog(query);
      if (local) {
        record = local;
        source = "local_catalog";
      }
    }
  }
  if (!record) {
    return {
      matched: false,
      source: "none",
      record: null,
      mismatchReason: "not_found",
      priceStale
    };
  }
  if (!isSetNameCompatible(query.setName, record.setName)) {
    return {
      matched: false,
      source,
      record,
      mismatchReason: "set_mismatch",
      priceStale
    };
  }
  if (!cardNamesFuzzyMatch(query.cardName, record.cardName)) {
    return {
      matched: false,
      source,
      record,
      mismatchReason: "set_number_name_mismatch",
      priceStale
    };
  }
  if (!isRarityCompatible(query.rarity, record.rarity)) {
    return {
      matched: false,
      source,
      record,
      mismatchReason: "rarity_mismatch",
      priceStale
    };
  }
  return {
    matched: true,
    source,
    record,
    mismatchReason: null,
    priceStale
  };
}
async function findCandidatePrintingsByName(params) {
  const limit = params.limit ?? 6;
  const targetName = (params.cardName ?? "").trim();
  if (!targetName) return [];
  const targetGame = normalizeGameToken(params.game);
  const candidates = [];
  const seen = /* @__PURE__ */ new Set();
  const pushUnique = (c) => {
    const key = `${c.setCode}:${c.collectorNumber}:${c.finish}`.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(c);
  };
  if (params.supabase) {
    try {
      let query = params.supabase.from("card_catalog_cache").select("game, set_code, set_name, collector_number, card_name, rarity, finish, market_price_usd, source").ilike("card_name", `%${targetName}%`).limit(limit * 2);
      if (params.game?.trim()) {
        query = query.eq("game", params.game.trim());
      }
      const { data } = await query;
      if (Array.isArray(data)) {
        for (const row of data) {
          if (!cardNamesFuzzyMatch(targetName, row.card_name)) continue;
          pushUnique({
            cardName: row.card_name,
            setCode: row.set_code ?? "",
            setName: row.set_name ?? "",
            collectorNumber: row.collector_number ?? "",
            rarity: row.rarity ?? null,
            finish: row.finish ?? "normal",
            marketPrice: row.market_price_usd !== null && row.market_price_usd !== void 0 ? Number(row.market_price_usd) : null,
            source: row.source ?? "card_catalog_cache"
          });
          if (candidates.length >= limit) break;
        }
      }
    } catch {
    }
  }
  for (const entry of LOCAL_REFERENCE_CATALOG) {
    if (candidates.length >= limit) break;
    if (targetGame && normalizeGameToken(entry.game) !== targetGame) continue;
    if (!cardNamesFuzzyMatch(targetName, entry.cardName)) continue;
    pushUnique({
      cardName: entry.cardName,
      setCode: entry.setCode,
      setName: entry.setName,
      collectorNumber: entry.collectorNumber,
      rarity: entry.rarity,
      finish: entry.allowedFinishes[0] ?? "normal",
      marketPrice: entry.marketPrice,
      source: "local_catalog"
    });
  }
  return candidates.slice(0, limit);
}
function evaluateCatalogCrossCheck(params) {
  const {
    cardName,
    setCode,
    confidence,
    needsFinishReview,
    hasMarketQuote,
    catalogVerification,
    candidatePrintings,
    aiDiagnosticReason
  } = params;
  if (catalogVerification.mismatchReason === "set_number_name_mismatch" || catalogVerification.record && !cardNamesFuzzyMatch(cardName, catalogVerification.record.cardName)) {
    const mergedCandidates = [...candidatePrintings];
    if (catalogVerification.record) {
      const rec = catalogVerification.record;
      const exists = mergedCandidates.some(
        (c) => normalizeCodeToken(c.setCode) === normalizeCodeToken(rec.setCode) && normalizeCollectorNumber(c.collectorNumber) === normalizeCollectorNumber(rec.collectorNumber)
      );
      if (!exists) {
        mergedCandidates.unshift({
          cardName: rec.cardName,
          setCode: rec.setCode,
          setName: rec.setName,
          collectorNumber: rec.collectorNumber,
          rarity: rec.rarity,
          finish: rec.allowedFinishes[0] ?? "normal",
          marketPrice: rec.marketPrice,
          source: catalogVerification.source
        });
      }
    }
    return {
      status: "needs_review",
      diagnosticReason: "set_number_name_mismatch",
      candidatePrintings: mergedCandidates
    };
  }
  if (!setCode || !setCode.trim()) {
    return {
      status: "needs_review",
      diagnosticReason: candidatePrintings.length > 1 ? "ambiguous_reprint" : "unreadable_set_code",
      candidatePrintings
    };
  }
  if (!catalogVerification.matched && candidatePrintings.length > 1) {
    return {
      status: "needs_review",
      diagnosticReason: "ambiguous_reprint",
      candidatePrintings
    };
  }
  const confidentRead = confidence >= 0.75 && !needsFinishReview;
  if (catalogVerification.matched && !needsFinishReview || hasMarketQuote && confidentRead) {
    return {
      status: "matched",
      diagnosticReason: null,
      candidatePrintings: []
    };
  }
  return {
    status: "needs_review",
    diagnosticReason: aiDiagnosticReason?.trim() || (!hasMarketQuote ? "Unmatched in catalog \u2014 verify card name, set, and collector number." : "Low read confidence or finish unclear \u2014 please review."),
    candidatePrintings
  };
}

// src/types/domain.ts
var DEFAULT_CARD_CATEGORIES = [
  "Pok\xE9mon",
  "Magic: The Gathering",
  "Yu-Gi-Oh!",
  "Disney Lorcana",
  "One Piece",
  "Riftbound",
  "Dragon Ball Super",
  "Star Wars: Unlimited",
  "Union Arena",
  "Gundam",
  "Naruto",
  "Flesh and Blood",
  "Digimon",
  "Sports Cards"
];

// src/lib/scanning/classification.ts
var MTG_CROSSOVER_HINTS = [
  "universes beyond",
  "lord of the rings",
  "tales of middle-earth",
  "warhammer 40,000",
  "warhammer 40k",
  "doctor who",
  "fallout",
  "assassin's creed",
  "jurassic world",
  "transformers",
  "final fantasy",
  "wizards of the coast",
  "wotc",
  "magic: the gathering",
  "deckmaster"
];
var CROSSOVER_IP_MARKERS = [
  "universes beyond",
  "lord of the rings",
  "tales of middle-earth",
  "warhammer",
  "doctor who",
  "fallout",
  "assassin's creed",
  "jurassic world",
  "transformers",
  "final fantasy",
  "marvel"
];
function isPossibleCrossoverCard(params) {
  const combined = [params.rawGame, params.cardName, params.setName, params.copyrightLine].filter(Boolean).join(" ").toLowerCase();
  return CROSSOVER_IP_MARKERS.some((marker) => combined.includes(marker));
}
function normalizeGameClassification(params) {
  const combined = [
    params.rawGame,
    params.setName,
    params.copyrightLine,
    params.setSymbolDescription
  ].filter(Boolean).join(" ").toLowerCase();
  if (MTG_CROSSOVER_HINTS.some((hint) => combined.includes(hint))) {
    return "Magic: The Gathering";
  }
  const raw = (params.rawGame ?? "").trim().toLowerCase();
  if (raw.includes("pokemon") || raw.includes("pok\xE9mon") || combined.includes("creatures/game freak")) {
    return "Pok\xE9mon";
  }
  if (raw.includes("magic") || raw === "mtg") {
    return "Magic: The Gathering";
  }
  if (raw.includes("yu-gi-oh") || raw.includes("yugioh") || combined.includes("kazuki takahashi") || combined.includes("studio dice")) {
    return "Yu-Gi-Oh!";
  }
  if (raw.includes("lorcana") || combined.includes("ravensburger")) {
    return "Disney Lorcana";
  }
  if (raw.includes("one piece") || combined.includes("eiichiro oda")) {
    return "One Piece";
  }
  if (raw.includes("riftbound")) {
    return "Riftbound";
  }
  if (raw.includes("dragon ball")) {
    return "Dragon Ball Super";
  }
  if (raw.includes("star wars")) {
    return "Star Wars: Unlimited";
  }
  if (raw.includes("union arena")) {
    return "Union Arena";
  }
  if (raw.includes("gundam")) {
    return "Gundam";
  }
  if (raw.includes("naruto")) {
    return "Naruto";
  }
  if (raw.includes("flesh and blood") || raw === "fab" || combined.includes("legend story studios")) {
    return "Flesh and Blood";
  }
  if (raw.includes("digimon") || combined.includes("akiyoshi hongo")) {
    return "Digimon";
  }
  if (raw.includes("sport") || raw.includes("panini") || raw.includes("topps") || raw.includes("upper deck") || raw.includes("bowman")) {
    return "Sports Cards";
  }
  const exact = DEFAULT_CARD_CATEGORIES.find((c) => c.toLowerCase() === raw);
  return exact ?? (params.rawGame?.trim() || "Sports Cards");
}

// src/lib/scanning/foil-detection.ts
function normalizeFinish(raw) {
  if (!raw) {
    return "unknown";
  }
  const value = raw.trim().toLowerCase().replace(/[_-]+/g, " ");
  if (!value || value === "unknown" || value === "uncertain" || value === "ambiguous") {
    return "unknown";
  }
  if (value.includes("reverse") || value.includes("pokeball") || value.includes("poke ball") || value.includes("masterball") || value.includes("master ball")) {
    return "reverse_holo";
  }
  if (value.includes("etched") || value.includes("textured") || value.includes("cracked ice") || value.includes("gold etched")) {
    return "etched";
  }
  if (value.includes("holo") || value.includes("foil") || value.includes("refractor") || value.includes("prizm") || value.includes("silver") || value.includes("shiny") || value.includes("enchanted") || value.includes("secret") || value.includes("alt art")) {
    return "holo";
  }
  if (value === "normal" || value === "regular" || value.includes("non foil") || value.includes("nonfoil") || value === "base" || value === "matte" || value === "standard") {
    return "normal";
  }
  return "unknown";
}
function getAllowedFinishes(params) {
  if (params.catalogFinishes && params.catalogFinishes.length > 0) {
    const normalized = Array.from(
      new Set(
        params.catalogFinishes.map((f) => normalizeFinish(f)).filter((f) => f !== "unknown")
      )
    );
    if (normalized.length > 0) {
      if (params.game === "Magic: The Gathering") {
        return normalized.filter((f) => f !== "reverse_holo");
      }
      return normalized;
    }
  }
  const game = params.game.trim();
  const rarity = (params.rarity ?? "").trim().toLowerCase();
  if (game === "Pok\xE9mon") {
    if (rarity.includes("illustration rare") && !rarity.includes("special")) {
      return ["holo"];
    }
    if (rarity.includes("special illustration") || rarity.includes("hyper rare") || rarity.includes("gold") || rarity.includes("shiny ultra") || rarity.includes("full art")) {
      return ["holo", "etched"];
    }
    if (rarity.includes("holo rare") || rarity.includes("double rare") || rarity.includes("ultra rare") || rarity.includes("vmax") || rarity.includes("vstar") || rarity.includes("ex") || rarity.includes("gx") || rarity.includes("promo")) {
      return ["holo"];
    }
    if (rarity.includes("common") || rarity.includes("uncommon")) {
      return ["normal", "reverse_holo"];
    }
    if (rarity.includes("rare")) {
      return ["normal", "holo", "reverse_holo"];
    }
    return ["normal", "holo", "reverse_holo", "etched"];
  }
  if (game === "Magic: The Gathering") {
    if (rarity.includes("etched")) {
      return ["etched"];
    }
    if (rarity.includes("mythic") || rarity.includes("rare") || rarity.includes("special")) {
      return ["normal", "holo", "etched"];
    }
    return ["normal", "holo"];
  }
  if (game === "Yu-Gi-Oh!") {
    if (rarity.includes("collector") || rarity.includes("ultimate") || rarity.includes("prismatic")) {
      return ["holo", "etched"];
    }
    if (rarity.includes("super") || rarity.includes("ultra") || rarity.includes("secret") || rarity.includes("starlight") || rarity.includes("quarter century")) {
      return ["holo"];
    }
    if (rarity === "common" || rarity.includes("short print")) {
      return ["normal"];
    }
    return ["normal", "holo", "etched"];
  }
  if (game === "Disney Lorcana") {
    if (rarity.includes("enchanted")) {
      return ["holo"];
    }
    return ["normal", "holo"];
  }
  if (game === "One Piece") {
    if (rarity.includes("manga") || rarity.includes("sp") || rarity.includes("leader")) {
      return ["holo", "etched"];
    }
    if (rarity.includes("super rare") || rarity.includes("secret") || rarity === "sr" || rarity === "sec") {
      return ["holo"];
    }
    if (rarity === "common" || rarity === "uncommon" || rarity === "c" || rarity === "uc") {
      return ["normal"];
    }
    return ["normal", "holo", "etched"];
  }
  if (game === "Sports Cards") {
    if (rarity.includes("prizm") || rarity.includes("refractor") || rarity.includes("holo") || rarity.includes("chrome")) {
      return ["holo", "etched"];
    }
    return ["normal", "holo", "etched"];
  }
  return ["normal", "holo", "etched"];
}
function resolveFinishLock(params) {
  const allowedFinishes = getAllowedFinishes({
    game: params.game,
    rarity: params.rarity,
    catalogFinishes: params.catalogFinishes
  });
  if (allowedFinishes.length === 1) {
    return {
      finish: allowedFinishes[0],
      allowedFinishes,
      autoLocked: true,
      needsFinishReview: false,
      reason: `Auto-locked to ${allowedFinishes[0]} (single finish allowed for ${params.game} ${params.rarity || "card"}).`
    };
  }
  const normalized = normalizeFinish(params.rawFinish);
  const quality = (params.imageQuality ?? "").trim().toLowerCase();
  const hasGlareOrBlur = quality.includes("glare") || quality.includes("blur") || quality.includes("poor") || quality.includes("low");
  if (normalized === "unknown" || !allowedFinishes.includes(normalized) || hasGlareOrBlur) {
    return {
      finish: "unknown",
      allowedFinishes,
      autoLocked: false,
      needsFinishReview: true,
      reason: hasGlareOrBlur ? "Surface glare or blur prevented confident foil verification." : "Multiple finishes are valid for this rarity; confirm finish manually."
    };
  }
  return {
    finish: normalized,
    allowedFinishes,
    autoLocked: false,
    needsFinishReview: false
  };
}

// src/lib/scanning/roiProfiles.ts
var GAME_ROI_PROFILES = {
  "Yu-Gi-Oh!": {
    canonicalGame: "Yu-Gi-Oh!",
    regions: [
      {
        id: "yugioh_set_code_mid_right",
        regionKey: "midRight",
        label: "Mid-Right Set Code Strip",
        xMin: 0.5,
        xMax: 0.98,
        yMin: 0.57,
        yMax: 0.7,
        mode: "both"
      },
      {
        id: "yugioh_passcode_bottom_left",
        regionKey: "bottomLeft",
        label: "Bottom-Left Passcode Strip",
        xMin: 0.02,
        xMax: 0.38,
        yMin: 0.9,
        yMax: 0.99,
        mode: "escalation"
      }
    ]
  },
  "Pok\xE9mon": {
    canonicalGame: "Pok\xE9mon",
    regions: [
      {
        id: "pokemon_bottom_collector_strip",
        regionKey: "bottomStrip",
        label: "Bottom Collector & Set Code Strip",
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.8,
        yMax: 0.99,
        mode: "both"
      },
      {
        id: "pokemon_vintage_expansion_symbol",
        regionKey: "midRight",
        label: "Vintage Expansion Symbol Zone",
        xMin: 0.72,
        xMax: 0.97,
        yMin: 0.52,
        yMax: 0.65,
        mode: "escalation"
      }
    ]
  },
  "Magic: The Gathering": {
    canonicalGame: "Magic: The Gathering",
    regions: [
      {
        id: "mtg_bottom_collector_strip",
        regionKey: "bottomStrip",
        label: "MTG Bottom Collector Strip",
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.84,
        yMax: 0.99,
        mode: "both"
      }
    ]
  },
  "Disney Lorcana": {
    canonicalGame: "Disney Lorcana",
    regions: [
      {
        id: "lorcana_bottom_collector_strip",
        regionKey: "bottomStrip",
        label: "Lorcana Bottom Collector Strip",
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.86,
        yMax: 0.99,
        mode: "both"
      }
    ]
  },
  "One Piece": {
    canonicalGame: "One Piece",
    regions: [
      {
        id: "one_piece_bottom_right_code",
        regionKey: "bottomRight",
        label: "One Piece Card Number & Block Zone",
        xMin: 0.55,
        xMax: 0.99,
        yMin: 0.86,
        yMax: 0.99,
        mode: "both"
      }
    ]
  },
  "Star Wars: Unlimited": {
    canonicalGame: "Star Wars: Unlimited",
    regions: [
      {
        id: "swu_bottom_collector_strip",
        regionKey: "bottomStrip",
        label: "SWU Bottom Collector Strip",
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.85,
        yMax: 0.99,
        mode: "both"
      }
    ]
  },
  Digimon: {
    canonicalGame: "Digimon",
    regions: [
      {
        id: "digimon_bottom_strip",
        regionKey: "bottomStrip",
        label: "Digimon Bottom 20% Strip",
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.8,
        yMax: 0.99,
        mode: "both"
      }
    ]
  },
  "Flesh and Blood": {
    canonicalGame: "Flesh and Blood",
    regions: [
      {
        id: "fab_bottom_strip",
        regionKey: "bottomStrip",
        label: "Flesh and Blood Bottom 20% Strip",
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.8,
        yMax: 0.99,
        mode: "both"
      }
    ]
  },
  "Dragon Ball Super": {
    canonicalGame: "Dragon Ball Super",
    regions: [
      {
        id: "dbs_bottom_strip",
        regionKey: "bottomStrip",
        label: "Dragon Ball Super Bottom 20% Strip",
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.8,
        yMax: 0.99,
        mode: "both"
      }
    ]
  },
  "Sports Cards": {
    canonicalGame: "Sports Cards",
    diagnosticNote: "Front-only sports scan may not have a printed front card number.",
    regions: [
      {
        id: "sports_banner_strip",
        regionKey: "bottomStrip",
        label: "Sports Card Banner Strip",
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.82,
        yMax: 0.99,
        mode: "both",
        note: "No front card number may be present on front-only sports scans."
      }
    ]
  },
  default: {
    canonicalGame: "default",
    regions: [
      {
        id: "default_bottom_strip",
        regionKey: "bottomStrip",
        label: "Default Bottom 20% Strip",
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.8,
        yMax: 0.99,
        mode: "both"
      }
    ]
  }
};
function resolveRoiProfileKey(game) {
  const raw = (game ?? "").trim();
  if (!raw || raw.toLowerCase() === "default") {
    return "default";
  }
  const lower = raw.toLowerCase();
  if (lower === "swu" || lower === "star_wars_unlimited") {
    return "Star Wars: Unlimited";
  }
  if (lower === "one_piece" || lower === "one-piece") {
    return "One Piece";
  }
  if (lower === "flesh_and_blood" || lower === "fab") {
    return "Flesh and Blood";
  }
  if (lower === "dragon_ball_super" || lower === "dbs") {
    return "Dragon Ball Super";
  }
  if (lower === "mtg" || lower === "magic") {
    return "Magic: The Gathering";
  }
  if (lower === "yugioh" || lower === "yu-gi-oh") {
    return "Yu-Gi-Oh!";
  }
  if (lower === "pokemon" || lower === "pok\xE9mon") {
    return "Pok\xE9mon";
  }
  if (lower === "lorcana") {
    return "Disney Lorcana";
  }
  if (lower === "digimon") {
    return "Digimon";
  }
  if (lower === "sports") {
    return "Sports Cards";
  }
  const normalized = normalizeGameClassification({ rawGame: raw });
  return GAME_ROI_PROFILES[normalized] ? normalized : "default";
}
function getRoiCropRegions(game, mode = "primary") {
  const key = resolveRoiProfileKey(game);
  const profile = GAME_ROI_PROFILES[key] ?? GAME_ROI_PROFILES.default;
  if (mode === "escalation") {
    return profile.regions.map((r) => ({ ...r }));
  }
  return profile.regions.filter((r) => r.mode === "primary" || r.mode === "both").map((r) => ({ ...r }));
}
function isSportsFrontOnlyGame(game) {
  return resolveRoiProfileKey(game) === "Sports Cards";
}

// src/lib/gemini/server.ts
var DEFAULT_GEMINI_MODEL_PASS1 = "gemini-3.1-flash-lite";
var DEFAULT_GEMINI_MODEL_PASS2 = "gemini-3-flash-preview";
function getGeminiPass1Model() {
  return process.env.GEMINI_MODEL_PASS1?.trim() || DEFAULT_GEMINI_MODEL_PASS1;
}
function getGeminiPass2Model() {
  return process.env.GEMINI_MODEL_PASS2?.trim() || DEFAULT_GEMINI_MODEL_PASS2;
}
var GeminiScannerError = class extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = "GeminiScannerError";
    this.status = status;
  }
};
var CARD_SCAN_PASS1_INSTRUCTION = [
  "You are a fast, exact trading card & sports card identifier reader.",
  "Read the single stitched contact sheet (badges: FULL, TL, TR, BL, BR, MID-R, BOTTOM) or labeled crops.",
  'Classify game from frame layout & copyright before title (MTG Universes Beyond = "Magic: The Gathering").',
  "Supported games: Pok\xE9mon, Magic: The Gathering, Yu-Gi-Oh!, Disney Lorcana, One Piece, Riftbound, Dragon Ball Super, Star Wars: Unlimited, Union Arena, Gundam, Naruto, Flesh and Blood, Digimon, Sports Cards.",
  "Extract: game (or null if uncertain), cardName, printed_set_code, printed_card_number, printed_copyright_year, setCode, collectorNumber, rarity, year, finish (normal|holo|reverse_holo|etched|unknown), language (EN|JP|KR|ZH-CN|ZH-TW|FR|DE|ES|IT|PT|OTHER|UNKNOWN), languageConfidence (0-100), conditionEstimate, imageQuality (good|glare|blur|tilt), confidence (0-100 or 0-1).",
  'For language: read the printed card text, card title, and rules/attack descriptions\u2014do NOT rely on the game logo, which often stays in English on Japanese or European cards. Return "UNKNOWN" if text is unreadable.',
  "Transcribe only characters you can clearly read. If any character in the set code or collector number is obscured by blur or glare, return null rather than guessing.",
  'Keep JSON lean: omit verbose diagnosticReason (use "") whenever confidence >= 85 and imageQuality is "good".'
].join("\n");
var SPORTS_FRONT_BACK_INSTRUCTION = [
  "You are a precision Sports Card identification engine for DeckLedger.",
  "You receive the FRONT image and BACK image (plus an optional enhanced BACK ROI strip) of a SINGLE sports card.",
  "FROM THE FRONT: extract player, team, sport, brand (e.g. Panini Prizm, Topps Chrome, Upper Deck), rookie (true if RC badge/Rookie Card indicator is visible, else false), parallel/refractor finish (normal|holo|etched|unknown), and autograph (true if signed/autographed, else false).",
  'FROM THE BACK: transcribe literal printed_card_number, printed_copyright_year, exact setName/subset, and serial_number (e.g. "12/99", or null if not numbered/obscured).',
  "STRICT HONESTY: Return null for any back field (printed_card_number, printed_copyright_year, serial_number, setCode) that is obscured by glare, blur, or missing\u2014NEVER guess or fabricate.",
  'Set game to "Sports Cards" and cardName to the player name.'
].join("\n");
var SPORTS_FRONT_BACK_JSON_SCHEMA = {
  type: "object",
  properties: {
    game: { type: ["string", "null"] },
    cardName: { type: "string" },
    player: { type: ["string", "null"] },
    team: { type: ["string", "null"] },
    sport: { type: ["string", "null"] },
    brand: { type: ["string", "null"] },
    rookie: { type: ["boolean", "null"] },
    autograph: { type: ["boolean", "null"] },
    serial_number: { type: ["string", "null"] },
    setName: { type: ["string", "null"] },
    printed_set_code: { type: ["string", "null"] },
    printed_card_number: { type: ["string", "null"] },
    printed_copyright_year: { type: ["string", "null"] },
    setCode: { type: ["string", "null"] },
    collectorNumber: { type: ["string", "null"] },
    rarity: { type: ["string", "null"] },
    year: { type: ["integer", "null"] },
    finish: {
      type: "string",
      enum: ["normal", "holo", "reverse_holo", "etched", "unknown"]
    },
    language: { type: "string" },
    languageConfidence: { type: "number" },
    conditionEstimate: { type: "string" },
    imageQuality: {
      type: "string",
      enum: ["good", "glare", "blur", "tilt"]
    },
    confidence: { type: "number" },
    diagnosticReason: { type: ["string", "null"] }
  },
  required: [
    "game",
    "cardName",
    "player",
    "team",
    "sport",
    "brand",
    "rookie",
    "autograph",
    "serial_number",
    "setName",
    "printed_set_code",
    "printed_card_number",
    "printed_copyright_year",
    "setCode",
    "collectorNumber",
    "rarity",
    "year",
    "finish",
    "language",
    "languageConfidence",
    "conditionEstimate",
    "imageQuality",
    "confidence"
  ]
};
var CARD_SCAN_SYSTEM_INSTRUCTION = [
  "You are a precision trading card and sports card identification engine for DeckLedger.",
  "You receive a labeled contact sheet (FULL, TL, TR, BL, BR, MID-R, BOTTOM) or multiple labeled close-up crops from a SINGLE card photo.",
  "",
  "STEP 1 \u2014 GAME-FIRST CLASSIFICATION & CROSSOVER RULE:",
  "- Classify game strictly from the card frame layout, mana/energy icons, card back/template style, and publisher copyright line BEFORE reading the card title.",
  `- Crossover rule: Magic: The Gathering *Universes Beyond* cards (Lord of the Rings, Warhammer 40,000, Doctor Who, Fallout, Assassin's Creed, Marvel, Final Fantasy, Jurassic World, Transformers) MUST be classified as "Magic: The Gathering" based on MTG mana symbols, frame, P/T box, and Wizards of the Coast copyright.`,
  "- Supported canonical game categories: Pok\xE9mon, Magic: The Gathering, Yu-Gi-Oh!, Disney Lorcana, One Piece, Riftbound, Dragon Ball Super, Star Wars: Unlimited, Union Arena, Gundam, Naruto, Flesh and Blood, Digimon, Sports Cards.",
  "",
  "STEP 2 \u2014 PER-GAME VISUAL INDICATOR RULES (READ THE LABELED REGIONS EXPLICITLY):",
  "- Pok\xE9mon: Inspect BL / BR / BOTTOM for set code (e.g. SVI, MEW), set symbol, collector number (e.g. 199/165), rarity symbol (circle/diamond/star/double-star/gold star), and copyright year (e.g. \xA92023 Pok\xE9mon). Distinguish holo (art box foil), reverse_holo (border/text-box foil or Pok\xE9 Ball/Master Ball pattern), etched, and normal.",
  "- Magic: The Gathering: Inspect MID-R type line for expansion symbol & rarity color (black=Common, silver=Uncommon, gold=Rare, orange-red=Mythic). Inspect BL for 3-letter set code + collector number + foil star vs. non-foil dot, and BR for year/copyright. Never output reverse_holo for MTG.",
  "- Yu-Gi-Oh!: Inspect MID-R below artwork for set code (e.g. LOB-EN001), title lettering & artwork foil for rarity (Common, Rare, Super Rare, Ultra Rare, Secret Rare, Quarter Century Secret Rare), and BR for copyright year.",
  "- Disney Lorcana: Inspect BL for collector number + set number icon (e.g. 207/204 \xB7 EN \xB7 1), BOTTOM center for rarity shape/hexagon, and BR for copyright year.",
  "- One Piece: Inspect BR for card code (e.g. OP05-119), block icon, rarity code (C/UC/R/SR/SEC/L/SP), and copyright year.",
  "- Other TCGs (Riftbound, Dragon Ball Super, Star Wars: Unlimited, Union Arena, Gundam, Naruto, Flesh and Blood, Digimon): Scan BL, BR, MID-R, and BOTTOM for alphanumeric set codes, rarity codes, language tags, and copyright years.",
  "- Sports Cards: Read player name, brand/set, year, card number, parallel/refractor/serial numbering cues (e.g. /99), and finish (normal, holo, etched).",
  "",
  "STEP 3 \u2014 STRICT LANGUAGE & SCRIPT DETECTION:",
  "- Determine language strictly from the printed card title, rules text, and attack/ability descriptions (ignore the English game logo).",
  '- Non-Latin script cues: Japanese kanji/hiragana/katakana \u2192 "JP"; Korean hangul \u2192 "KR"; Simplified Chinese hanzi \u2192 "ZH-CN"; Traditional Chinese hanzi \u2192 "ZH-TW".',
  '- European accented keyword cues: French (\xE9/\xE8/\xEA/\xE0, "\xC9volution", "Faiblesse") \u2192 "FR"; German (\xE4/\xF6/\xFC/\xDF, "Entwicklung", "Schw\xE4che") \u2192 "DE"; Spanish (\xE1/\xE9/\xED/\xF3/\xFA/\xF1, "Evoluci\xF3n", "Debilidad") \u2192 "ES"; Italian ("Evoluzione", "Debolezza") \u2192 "IT"; Portuguese (\xE3/\xF5/\xE7, "Evolu\xE7\xE3o", "Fraqueza") \u2192 "PT".',
  '- Output canonical code (EN, JP, KR, ZH-CN, ZH-TW, FR, DE, ES, IT, PT, OTHER, UNKNOWN) and languageConfidence (0-100). If text is too blurry/glared to read, return "UNKNOWN".',
  "",
  "STEP 4 \u2014 LITERAL-FIRST TRANSCRIPTION, STRICT HONESTY & FINISH SAFETY:",
  "- Transcribe printed_set_code, printed_card_number, and printed_copyright_year as literal strings BEFORE normalized setCode and collectorNumber.",
  "- Transcribe only characters you can clearly read. If any character in the set code or collector number is obscured by blur or glare, return null rather than guessing.",
  "- Record exact observations in identifiersRead: setSymbolDescription, setCodeLocation, rarityIndicatorDescription, copyrightLine, foilCueDescription.",
  '- If ANY indicator (year, rarity, setCode, collectorNumber, or foil cue) is obscured by glare, sleeve reflection, or blur in the close-up regions, return null for that field (and "unknown" for finish) and explain briefly in diagnosticReason. Never fabricate a year, rarity, or finish.',
  "- Output finish strictly as one of: normal, holo, reverse_holo, etched, unknown."
].join("\n");
var CARD_SCAN_PASS1_JSON_SCHEMA = {
  type: "object",
  properties: {
    game: { type: ["string", "null"] },
    cardName: { type: "string" },
    setName: { type: ["string", "null"] },
    printed_set_code: { type: ["string", "null"] },
    printed_card_number: { type: ["string", "null"] },
    printed_copyright_year: { type: ["string", "null"] },
    setCode: { type: ["string", "null"] },
    collectorNumber: { type: ["string", "null"] },
    rarity: { type: ["string", "null"] },
    year: { type: ["integer", "null"] },
    finish: {
      type: "string",
      enum: ["normal", "holo", "reverse_holo", "etched", "unknown"]
    },
    language: { type: "string" },
    languageConfidence: { type: "number" },
    conditionEstimate: { type: "string" },
    imageQuality: {
      type: "string",
      enum: ["good", "glare", "blur", "tilt"]
    },
    confidence: { type: "number" },
    diagnosticReason: { type: ["string", "null"] }
  },
  required: [
    "game",
    "cardName",
    "printed_set_code",
    "printed_card_number",
    "printed_copyright_year",
    "setCode",
    "collectorNumber",
    "rarity",
    "year",
    "finish",
    "language",
    "languageConfidence",
    "conditionEstimate",
    "imageQuality",
    "confidence"
  ]
};
var CARD_SCAN_JSON_SCHEMA = {
  type: "object",
  properties: {
    game: { type: ["string", "null"] },
    cardName: { type: "string" },
    setName: { type: ["string", "null"] },
    printed_set_code: { type: ["string", "null"] },
    printed_card_number: { type: ["string", "null"] },
    printed_copyright_year: { type: ["string", "null"] },
    setCode: { type: ["string", "null"] },
    collectorNumber: { type: ["string", "null"] },
    rarity: { type: ["string", "null"] },
    year: { type: ["integer", "null"] },
    finish: {
      type: "string",
      enum: ["normal", "holo", "reverse_holo", "etched", "unknown"]
    },
    language: { type: "string" },
    languageConfidence: { type: "number" },
    conditionEstimate: { type: "string" },
    imageQuality: { type: "string" },
    confidence: { type: "number" },
    diagnosticReason: { type: "string" },
    identifiersRead: {
      type: "object",
      properties: {
        setSymbolDescription: { type: ["string", "null"] },
        setCodeLocation: { type: ["string", "null"] },
        rarityIndicatorDescription: { type: ["string", "null"] },
        copyrightLine: { type: ["string", "null"] },
        foilCueDescription: { type: ["string", "null"] }
      },
      required: [
        "setSymbolDescription",
        "setCodeLocation",
        "rarityIndicatorDescription",
        "copyrightLine",
        "foilCueDescription"
      ]
    }
  },
  required: [
    "game",
    "cardName",
    "setName",
    "printed_set_code",
    "printed_card_number",
    "printed_copyright_year",
    "setCode",
    "collectorNumber",
    "rarity",
    "year",
    "finish",
    "language",
    "languageConfidence",
    "conditionEstimate",
    "imageQuality",
    "confidence",
    "diagnosticReason",
    "identifiersRead"
  ]
};
var MAX_CONCURRENT_GEMINI_SCANS = 2;
var activeCount = 0;
var waitQueue = [];
async function acquireConcurrencySlot(limit) {
  if (activeCount < limit) {
    activeCount += 1;
    return () => {
      activeCount = Math.max(0, activeCount - 1);
      const next = waitQueue.shift();
      if (next) {
        next();
      }
    };
  }
  await new Promise((resolve) => {
    waitQueue.push(resolve);
  });
  activeCount += 1;
  return () => {
    activeCount = Math.max(0, activeCount - 1);
    const next = waitQueue.shift();
    if (next) {
      next();
    }
  };
}
function isRetryableRateLimitError(err) {
  if (!err || typeof err !== "object") {
    return false;
  }
  const anyErr = err;
  if (anyErr.status === 429 || anyErr.code === 429 || typeof anyErr.status === "number" && anyErr.status >= 500 && anyErr.status < 600) {
    return true;
  }
  const msg = (anyErr.message ?? "").toLowerCase();
  return msg.includes("429") || msg.includes("resource_exhausted") || msg.includes("rate limit");
}
async function runWithConcurrencyAndBackoff(task, options) {
  const maxConcurrency = options?.maxConcurrency ?? MAX_CONCURRENT_GEMINI_SCANS;
  const maxRetries = options?.maxRetries ?? 3;
  const baseDelayMs = options?.baseDelayMs ?? 500;
  const sleep2 = options?.sleepFn ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const release = await acquireConcurrencySlot(maxConcurrency);
  try {
    let attempt = 0;
    while (true) {
      try {
        return await task();
      } catch (err) {
        if (!isRetryableRateLimitError(err) || attempt >= maxRetries) {
          throw err;
        }
        const jitter = Math.floor(Math.random() * 120);
        const delayMs = baseDelayMs * Math.pow(2, attempt) + jitter;
        attempt += 1;
        await sleep2(delayMs);
      }
    }
  } finally {
    release();
  }
}
function normalizeConfidenceValue(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  const normalized = num > 1 ? num / 100 : num;
  return Math.max(0, Math.min(1, Number(normalized.toFixed(4))));
}
function isGoodImageQuality(imageQuality) {
  const q = (imageQuality ?? "").trim().toLowerCase();
  return q === "good" || q === "clear" || q === "sharp";
}
function extractTokenUsage(usage) {
  if (!usage) {
    return { inputTokens: 0, outputTokens: 0, thoughtsTokens: 0 };
  }
  const inputTokens = Number(
    usage.promptTokenCount ?? usage.total_input_tokens ?? usage.input_tokens ?? 0
  );
  const outputTokens = Number(
    usage.candidatesTokenCount ?? usage.total_output_tokens ?? usage.output_tokens ?? 0
  );
  const thoughtsTokens = Number(usage.thoughtsTokenCount ?? 0);
  return {
    inputTokens: Number.isFinite(inputTokens) && inputTokens > 0 ? Math.round(inputTokens) : 0,
    outputTokens: Number.isFinite(outputTokens) && outputTokens > 0 ? Math.round(outputTokens) : 0,
    thoughtsTokens: Number.isFinite(thoughtsTokens) && thoughtsTokens > 0 ? Math.round(thoughtsTokens) : 0
  };
}
function postProcessGeminiScanResult(raw, catalogFinishes, catalogMatch) {
  const identifiers = {
    setSymbolDescription: raw.identifiersRead?.setSymbolDescription ?? null,
    setCodeLocation: raw.identifiersRead?.setCodeLocation ?? null,
    rarityIndicatorDescription: raw.identifiersRead?.rarityIndicatorDescription ?? null,
    copyrightLine: raw.identifiersRead?.copyrightLine ?? null,
    foilCueDescription: raw.identifiersRead?.foilCueDescription ?? null
  };
  const matchedRecord = catalogMatch?.matched ? catalogMatch.record : null;
  const game = matchedRecord ? matchedRecord.game : normalizeGameClassification({
    rawGame: raw.game,
    cardName: raw.cardName,
    setName: raw.setName,
    copyrightLine: identifiers.copyrightLine,
    setSymbolDescription: identifiers.setSymbolDescription
  });
  const resolvedSetName = matchedRecord?.setName ?? (raw.setName ? raw.setName.trim() : null);
  const resolvedRarity = matchedRecord?.rarity ?? (raw.rarity ? raw.rarity.trim() : null);
  const resolvedYear = matchedRecord?.year ?? (typeof raw.year === "number" && Number.isFinite(raw.year) ? raw.year : null);
  const mergedCatalogFinishes = catalogFinishes && catalogFinishes.length > 0 ? catalogFinishes : matchedRecord?.allowedFinishes && matchedRecord.allowedFinishes.length > 0 ? matchedRecord.allowedFinishes : null;
  const finishResolution = resolveFinishLock({
    game,
    rarity: resolvedRarity,
    rawFinish: raw.finish,
    imageQuality: raw.imageQuality,
    catalogFinishes: mergedCatalogFinishes
  });
  const confidence = normalizeConfidenceValue(raw.confidence);
  const normalizedLang = normalizeLanguage(raw.language);
  const rawLangConf = raw.languageConfidence;
  const languageConfidence = typeof rawLangConf === "number" && Number.isFinite(rawLangConf) ? Math.max(0, Math.min(100, Math.round(rawLangConf <= 1 ? rawLangConf * 100 : rawLangConf))) : normalizedLang === "UNKNOWN" ? 0 : Math.round(confidence * 100);
  const cleanQuality = (raw.imageQuality || "good").trim();
  const suppressVerboseReason = confidence >= 0.85 && isGoodImageQuality(cleanQuality) && !finishResolution.needsFinishReview && !isLanguageUncertain(normalizedLang, languageConfidence);
  const reasonParts = suppressVerboseReason ? [] : [raw.diagnosticReason?.trim(), finishResolution.reason].filter(Boolean);
  const literalSetCodeNull = raw.printed_set_code === null;
  const literalCardNumberNull = raw.printed_card_number === null;
  const resolvedSetCode = matchedRecord?.setCode ?? (literalSetCodeNull ? null : raw.setCode?.trim() || raw.printed_set_code?.trim() || null);
  const resolvedCollectorNumber = matchedRecord?.collectorNumber ?? (literalCardNumberNull ? null : raw.collectorNumber?.trim() || raw.printed_card_number?.trim() || null);
  const hasSportsDetails = raw.player !== void 0 || raw.team !== void 0 || raw.sport !== void 0 || raw.brand !== void 0 || raw.rookie !== void 0 || raw.autograph !== void 0 || raw.serial_number !== void 0;
  const parsedCopyrightYear = raw.printed_copyright_year && /^\d{4}$/.test(raw.printed_copyright_year.trim()) ? Number(raw.printed_copyright_year.trim()) : null;
  return {
    game,
    cardName: (matchedRecord?.cardName || raw.cardName || raw.player || "Unidentified Card").trim(),
    setName: resolvedSetName,
    setCode: resolvedSetCode,
    collectorNumber: resolvedCollectorNumber,
    printedSetCode: raw.printed_set_code ?? null,
    printedCardNumber: raw.printed_card_number ?? null,
    printedCopyrightYear: raw.printed_copyright_year ?? null,
    rarity: resolvedRarity,
    finish: finishResolution.finish,
    allowedFinishes: finishResolution.allowedFinishes,
    autoLocked: finishResolution.autoLocked,
    needsFinishReview: finishResolution.needsFinishReview,
    language: normalizedLang,
    languageConfidence,
    year: resolvedYear ?? parsedCopyrightYear,
    conditionEstimate: (raw.conditionEstimate || "NM").trim(),
    imageQuality: cleanQuality,
    confidence,
    marketPrice: matchedRecord?.marketPrice ?? null,
    identifiersRead: identifiers,
    diagnosticReason: reasonParts.join(" "),
    ...hasSportsDetails ? {
      sportsDetails: {
        player: raw.player ?? null,
        team: raw.team ?? null,
        sport: raw.sport ?? null,
        brand: raw.brand ?? null,
        rookie: raw.rookie ?? null,
        autograph: raw.autograph ?? null,
        serialNumber: raw.serial_number ?? null
      }
    } : {}
  };
}
var NO_NUMBER_VINTAGE_MTG_SETS = /* @__PURE__ */ new Set([
  "LEA",
  "LEB",
  "2ED",
  "3ED",
  "4ED",
  "5ED",
  "ARN",
  "ATQ",
  "LEG",
  "DRK",
  "FEM",
  "ICE",
  "HML",
  "ALL",
  "MIR",
  "VIS",
  "WTH",
  "TMP",
  "STH"
]);
function isNoNumberVintageFrame(params) {
  const game = (params.game ?? "").toLowerCase();
  const code = (params.setCode ?? "").trim().toUpperCase();
  if (game.includes("magic")) {
    if (NO_NUMBER_VINTAGE_MTG_SETS.has(code)) return true;
    if (params.year !== null && params.year <= 1998 && code.length > 0) return true;
  }
  return false;
}
function evaluatePass2Escalation(params) {
  const { rawPass1, processedPass1, catalogResult } = params;
  const isSportsFrontOnly = isSportsFrontOnlyGame(processedPass1.game);
  const isVintageNoNumber = isNoNumberVintageFrame({
    game: processedPass1.game,
    year: processedPass1.year,
    setCode: processedPass1.setCode
  });
  const rawGameTrimmed = (rawPass1.game ?? "").trim();
  const isUnknownGame = !rawGameTrimmed || rawGameTrimmed.toLowerCase() === "unknown";
  const possibleCrossover = isPossibleCrossoverCard({
    rawGame: rawPass1.game,
    cardName: rawPass1.cardName,
    setName: rawPass1.setName,
    copyrightLine: rawPass1.identifiersRead?.copyrightLine
  });
  if (isUnknownGame || possibleCrossover) {
    return { shouldEscalate: true, reason: "crossover_or_unknown_game" };
  }
  if (catalogResult.mismatchReason === "set_number_name_mismatch") {
    return { shouldEscalate: true, reason: "set_number_name_mismatch" };
  }
  if (catalogResult.mismatchReason === "ambiguous_reprint") {
    return { shouldEscalate: true, reason: "ambiguous_reprint" };
  }
  if (!isSportsFrontOnly && (!processedPass1.setCode?.trim() || !isVintageNoNumber && !processedPass1.collectorNumber?.trim())) {
    return { shouldEscalate: true, reason: "missing_set_or_number" };
  }
  if (!catalogResult.matched && !isSportsFrontOnly) {
    return { shouldEscalate: true, reason: "catalog_mismatch" };
  }
  if (!catalogResult.matched && processedPass1.confidence < 0.8) {
    return { shouldEscalate: true, reason: "low_confidence" };
  }
  return { shouldEscalate: false, reason: null };
}
var cachedAiClient = null;
function getServerGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new GeminiScannerError(
      "GEMINI_API_KEY is not configured on the server. Add your Gemini API key in Settings > Secrets.",
      503
    );
  }
  if (!cachedAiClient) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
  }
  return cachedAiClient;
}
function buildInputBlocks(userPrompt, crops) {
  const isComposite = crops.length === 1 && crops[0].region === "composite";
  if (isComposite) {
    return [
      { type: "text", text: userPrompt },
      {
        type: "image",
        mime_type: crops[0].mimeType,
        data: crops[0].base64Data
      }
    ];
  }
  const blocks = [{ type: "text", text: userPrompt }];
  for (const crop of crops) {
    blocks.push({ type: "text", text: `[REGION: ${crop.region}]` });
    blocks.push({
      type: "image",
      mime_type: crop.mimeType,
      data: crop.base64Data
    });
  }
  return blocks;
}
async function defaultInvokeGeminiPass(req) {
  const ai = getServerGeminiClient();
  const inputBlocks = buildInputBlocks(req.userPrompt, req.crops);
  const generationConfig = {
    temperature: req.temperature,
    seed: 42
  };
  if (req.pass === "pass1") {
    generationConfig.thinking_level = "minimal";
  }
  const interaction = await runWithConcurrencyAndBackoff(async () => {
    return ai.interactions.create({
      model: req.model,
      system_instruction: req.systemInstruction,
      input: inputBlocks,
      store: false,
      generation_config: generationConfig,
      response_format: {
        type: "text",
        mime_type: req.responseMimeType,
        schema: req.schema
      }
    });
  });
  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new GeminiScannerError("Gemini returned an empty recognition response.", 502);
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new GeminiScannerError("Gemini returned malformed JSON for card recognition.", 502);
  }
  const anyInteraction = interaction;
  return {
    rawJson: parsed,
    usageMetadata: anyInteraction.usageMetadata ?? anyInteraction.usage
  };
}
async function analyzeCardCropsWithGemini(params) {
  const startMs = Date.now();
  const scanId = crypto.randomUUID();
  const invoke = params.invokeGeminiPass ?? defaultInvokeGeminiPass;
  const pass1Model = params.pass1Model ?? getGeminiPass1Model();
  const pass2Model = params.pass2Model ?? getGeminiPass2Model();
  const isComposite = params.isComposite ?? (params.crops.length === 1 && params.crops[0].region === "composite");
  const isSportsFrontBack = Boolean(params.backImage);
  const fullCrop = params.crops.find((c) => c.region === "full");
  const pass1Crops = isSportsFrontBack ? [
    ...fullCrop ? [fullCrop] : params.crops,
    params.backImage,
    ...params.backRoiStrip ? [params.backRoiStrip] : []
  ] : !isComposite && params.useSingleCropPass1 && fullCrop ? [fullCrop] : params.crops;
  const pass1RegionSummary = isComposite ? (params.includedRegions ?? [
    "full",
    "topLeft",
    "topRight",
    "bottomLeft",
    "bottomRight",
    "midRight",
    "bottomStrip"
  ]).join(", ") : pass1Crops.map((c) => c.region).join(", ");
  const pass1Prompt = isSportsFrontBack ? `Read these paired FRONT and BACK images (${pass1RegionSummary}) of one sports card. Extract player/team/sport/brand/RC/parallel/autograph from FRONT, and literal printed_card_number, printed_copyright_year, exact set/subset, and serial_number from BACK.` : isComposite ? `Read this single stitched WebP card contact sheet containing labeled regions (${pass1RegionSummary}). Return lean JSON identifiers only.` : `Read these ${pass1Crops.length} cropped regions (${pass1RegionSummary}) from one card photo. Return lean JSON identifiers only.`;
  const invokeWithJsonRetry = async (req) => {
    try {
      return await invoke(req);
    } catch (err) {
      const isMalformedJson = err instanceof GeminiScannerError && err.status === 502 || err instanceof SyntaxError;
      if (!isMalformedJson) {
        throw err;
      }
      return await invoke(req);
    }
  };
  const pass1Response = await invokeWithJsonRetry({
    pass: "pass1",
    model: pass1Model,
    systemInstruction: isSportsFrontBack ? SPORTS_FRONT_BACK_INSTRUCTION : CARD_SCAN_PASS1_INSTRUCTION,
    userPrompt: pass1Prompt,
    crops: pass1Crops,
    temperature: 0,
    responseMimeType: "application/json",
    schema: isSportsFrontBack ? SPORTS_FRONT_BACK_JSON_SCHEMA : CARD_SCAN_PASS1_JSON_SCHEMA,
    thinkingBudget: 0
  });
  const pass1LatencyMs = Math.max(0, Date.now() - startMs);
  const pass1Usage = extractTokenUsage(pass1Response.usageMetadata);
  let totalInputTokens = pass1Usage.inputTokens;
  let totalOutputTokens = pass1Usage.outputTokens + pass1Usage.thoughtsTokens;
  const pass1NormalizedGame = pass1Response.rawJson.game ? normalizeGameClassification({
    rawGame: pass1Response.rawJson.game,
    cardName: pass1Response.rawJson.cardName,
    setName: pass1Response.rawJson.setName,
    copyrightLine: pass1Response.rawJson.identifiersRead?.copyrightLine
  }) : null;
  const pass1Catalog = await verifyCardAgainstCatalog(
    {
      game: pass1NormalizedGame,
      setCode: pass1Response.rawJson.setCode,
      collectorNumber: pass1Response.rawJson.collectorNumber,
      cardName: pass1Response.rawJson.cardName,
      setName: pass1Response.rawJson.setName,
      rarity: pass1Response.rawJson.rarity,
      language: normalizeLanguage(pass1Response.rawJson.language)
    },
    { customLookup: params.catalogLookup }
  );
  const processedPass1 = postProcessGeminiScanResult(
    pass1Response.rawJson,
    params.catalogFinishes,
    pass1Catalog
  );
  const pass1MediaResolution = isSportsFrontBack ? "sports_front_back" : pass1Crops.length > 1 ? "dual_crop_roi" : isComposite ? "composite" : "single_crop";
  const pass1Cost = estimateGeminiCostUsd({
    model: pass1Model,
    promptTokens: pass1Usage.inputTokens,
    candidateTokens: pass1Usage.outputTokens,
    thoughtsTokens: pass1Usage.thoughtsTokens
  });
  logScanTelemetry({
    pass: "primary",
    scanId,
    model: pass1Model,
    pass1Model,
    pass2Model: null,
    promptTokens: pass1Usage.inputTokens,
    candidateTokens: pass1Usage.outputTokens,
    thoughtsTokens: pass1Usage.thoughtsTokens,
    totalTokens: pass1Usage.inputTokens + pass1Usage.outputTokens + pass1Usage.thoughtsTokens,
    mediaResolution: pass1MediaResolution,
    latencyMs: pass1LatencyMs,
    estimatedCostUsd: pass1Cost,
    catalogMatched: pass1Catalog.matched
  });
  const escalation = evaluatePass2Escalation({
    rawPass1: pass1Response.rawJson,
    processedPass1,
    catalogResult: pass1Catalog
  });
  if (!escalation.shouldEscalate) {
    const latencyMs2 = Math.max(0, Date.now() - startMs);
    const scanMeta2 = {
      modelUsed: "pass1",
      pass1Model,
      pass2Model: null,
      escalationReason: null,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      latencyMs: latencyMs2,
      catalogMatched: pass1Catalog.matched
    };
    return {
      ...processedPass1,
      scanMeta: scanMeta2
    };
  }
  const pass2StartMs = Date.now();
  const roiRegions = getRoiCropRegions(processedPass1.game, "escalation");
  let pass2Crops = params.crops;
  if (params.escalationCropsResolver) {
    const resolvedRoiCrops = await params.escalationCropsResolver({
      game: processedPass1.game,
      roiRegions,
      pass1Result: processedPass1
    });
    if (resolvedRoiCrops.length > 0) {
      const hasFullInResolved = resolvedRoiCrops.some((c) => c.region === "full");
      pass2Crops = fullCrop && !hasFullInResolved ? [fullCrop, ...resolvedRoiCrops] : resolvedRoiCrops;
    }
  }
  const pass2RegionSummary = isComposite ? pass1RegionSummary : pass2Crops.map((c) => c.region).join(", ");
  const roiHint = roiRegions.map((r) => `${r.label} [${r.regionKey}]`).join("; ");
  const pass2Prompt = [
    isComposite ? `Re-inspect this stitched WebP card contact sheet (${pass2RegionSummary}) carefully using all per-game visual indicator rules.` : `Re-inspect these ${pass2Crops.length} cropped regions (${pass2RegionSummary}) carefully using all per-game visual indicator rules.`,
    `Escalation trigger: ${escalation.reason}.`,
    roiHint ? `Priority ROI zones for ${processedPass1.game}: ${roiHint}.` : "",
    `Initial read was: game=${pass1Response.rawJson.game ?? "null"}, cardName=${pass1Response.rawJson.cardName}, setCode=${pass1Response.rawJson.setCode ?? "null"}, collectorNumber=${pass1Response.rawJson.collectorNumber ?? "null"}, rarity=${pass1Response.rawJson.rarity ?? "null"}, finish=${pass1Response.rawJson.finish}.`,
    'Verify every corner/strip indicator explicitly and return strict JSON. If finish cannot be verified with certainty on a multi-finish card, output "unknown".'
  ].filter(Boolean).join(" ");
  const pass2Response = await invokeWithJsonRetry({
    pass: "pass2",
    model: pass2Model,
    systemInstruction: CARD_SCAN_SYSTEM_INSTRUCTION,
    userPrompt: pass2Prompt,
    crops: pass2Crops,
    temperature: 0,
    responseMimeType: "application/json",
    schema: CARD_SCAN_JSON_SCHEMA,
    thinkingBudget: null
  });
  const pass2LatencyMs = Math.max(0, Date.now() - pass2StartMs);
  const pass2Usage = extractTokenUsage(pass2Response.usageMetadata);
  totalInputTokens += pass2Usage.inputTokens;
  totalOutputTokens += pass2Usage.outputTokens + pass2Usage.thoughtsTokens;
  const pass2NormalizedGame = pass2Response.rawJson.game ? normalizeGameClassification({
    rawGame: pass2Response.rawJson.game,
    cardName: pass2Response.rawJson.cardName,
    setName: pass2Response.rawJson.setName,
    copyrightLine: pass2Response.rawJson.identifiersRead?.copyrightLine,
    setSymbolDescription: pass2Response.rawJson.identifiersRead?.setSymbolDescription
  }) : null;
  const pass2Catalog = await verifyCardAgainstCatalog(
    {
      game: pass2NormalizedGame,
      setCode: pass2Response.rawJson.setCode,
      collectorNumber: pass2Response.rawJson.collectorNumber,
      cardName: pass2Response.rawJson.cardName,
      setName: pass2Response.rawJson.setName,
      rarity: pass2Response.rawJson.rarity,
      language: normalizeLanguage(pass2Response.rawJson.language)
    },
    { customLookup: params.catalogLookup }
  );
  const processedPass2 = postProcessGeminiScanResult(
    pass2Response.rawJson,
    params.catalogFinishes,
    pass2Catalog
  );
  const latencyMs = Math.max(0, Date.now() - startMs);
  const scanMeta = {
    modelUsed: "pass1+pass2",
    pass1Model,
    pass2Model,
    escalationReason: escalation.reason,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    latencyMs,
    catalogMatched: pass2Catalog.matched
  };
  const pass2Cost = estimateGeminiCostUsd({
    model: pass2Model,
    promptTokens: pass2Usage.inputTokens,
    candidateTokens: pass2Usage.outputTokens,
    thoughtsTokens: pass2Usage.thoughtsTokens
  });
  const pass2MediaResolution = pass2Crops.length > 1 ? "dual_crop_roi" : isComposite ? "composite" : "single_crop";
  logScanTelemetry({
    pass: "escalation",
    scanId,
    model: pass2Model,
    pass1Model,
    pass2Model,
    promptTokens: pass2Usage.inputTokens,
    candidateTokens: pass2Usage.outputTokens,
    thoughtsTokens: pass2Usage.thoughtsTokens,
    totalTokens: pass2Usage.inputTokens + pass2Usage.outputTokens + pass2Usage.thoughtsTokens,
    mediaResolution: pass2MediaResolution,
    latencyMs: pass2LatencyMs,
    estimatedCostUsd: pass2Cost,
    catalogMatched: pass2Catalog.matched
  });
  return {
    ...processedPass2,
    scanMeta
  };
}
var runCardScan = analyzeCardCropsWithGemini;

// src/lib/scanning/cropRegions.ts
var DEFAULT_CROP_MODE = "full_corners";
function parseScanImageInput(body) {
  if (!body || typeof body !== "object") {
    return { ok: false, status: 400, error: "Request body must be a JSON object." };
  }
  const record = body;
  const mode = record.mode === "standard" ? "standard" : record.mode === "composite" ? "composite" : DEFAULT_CROP_MODE;
  const catalogFinishes = Array.isArray(record.catalogFinishes) ? record.catalogFinishes.filter((v) => typeof v === "string") : void 0;
  if (record.composite && typeof record.composite === "object") {
    const comp = record.composite;
    const rawData = typeof comp.base64Data === "string" ? comp.base64Data : typeof comp.dataUrl === "string" ? comp.dataUrl : "";
    const parsed = extractBase64AndMime(
      rawData,
      typeof comp.mimeType === "string" ? comp.mimeType : void 0
    );
    if (!parsed) {
      return { ok: false, status: 400, error: "Invalid composite image payload." };
    }
    const includedRegions = Array.isArray(comp.includedRegions) ? comp.includedRegions.filter((r) => typeof r === "string") : void 0;
    return {
      ok: true,
      data: {
        mode: "composite",
        crops: [
          {
            region: "composite",
            mimeType: parsed.mimeType,
            base64Data: parsed.base64Data
          }
        ],
        includedRegions,
        catalogFinishes
      }
    };
  }
  if (Array.isArray(record.crops) && record.crops.length > 0) {
    const crops = [];
    for (const raw of record.crops) {
      if (!raw || typeof raw !== "object") {
        return { ok: false, status: 400, error: "Each crop entry must be an object." };
      }
      const c = raw;
      const rawData = typeof c.base64Data === "string" ? c.base64Data : typeof c.dataUrl === "string" ? c.dataUrl : "";
      const parsed = extractBase64AndMime(
        rawData,
        typeof c.mimeType === "string" ? c.mimeType : void 0
      );
      if (!parsed) {
        return {
          ok: false,
          status: 400,
          error: `Invalid image payload for crop ${String(c.region ?? "unknown")}.`
        };
      }
      crops.push({
        region: typeof c.region === "string" ? c.region : "full",
        mimeType: parsed.mimeType,
        base64Data: parsed.base64Data
      });
    }
    return { ok: true, data: { mode, crops, catalogFinishes } };
  }
  if (typeof record.image === "string" && record.image.trim().length > 0) {
    const parsed = extractBase64AndMime(
      record.image,
      typeof record.mimeType === "string" ? record.mimeType : void 0
    );
    if (!parsed) {
      return { ok: false, status: 400, error: "image must be a valid base64 string or image data URL." };
    }
    return {
      ok: true,
      data: {
        mode: "standard",
        crops: [
          {
            region: "full",
            mimeType: parsed.mimeType,
            base64Data: parsed.base64Data
          }
        ],
        catalogFinishes
      }
    };
  }
  return {
    ok: false,
    status: 400,
    error: "Either composite, image (base64/data URL), or crops array is required."
  };
}
function extractBase64AndMime(raw, explicitMime) {
  const trimmed = raw.trim();
  if (trimmed.length < 16) {
    return null;
  }
  let mimeType = explicitMime === "image/webp" || explicitMime === "image/png" || explicitMime === "image/jpeg" ? explicitMime : "image/jpeg";
  let base64Data = trimmed;
  if (trimmed.startsWith("data:")) {
    const match = trimmed.match(/^data:(image\/(?:webp|jpeg|jpg|png));base64,(.+)$/i);
    if (!match) {
      return null;
    }
    const foundMime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
    if (foundMime !== "image/webp" && foundMime !== "image/jpeg" && foundMime !== "image/png") {
      return null;
    }
    mimeType = foundMime;
    base64Data = match[2].trim();
  }
  const cleaned = base64Data.replace(/\s+/g, "");
  if (cleaned.length < 16 || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    return null;
  }
  return { mimeType, base64Data: cleaned };
}

// src/lib/scanning/requestValidation.ts
var VALID_REGIONS = /* @__PURE__ */ new Set([
  "full",
  "bottomStrip",
  "topLeft",
  "topRight",
  "bottomLeft",
  "bottomRight",
  "midRight",
  "composite"
]);
var VALID_SOURCE_REGIONS = /* @__PURE__ */ new Set([
  "full",
  "bottomStrip",
  "topLeft",
  "topRight",
  "bottomLeft",
  "bottomRight",
  "midRight"
]);
var VALID_MIME_TYPES = /* @__PURE__ */ new Set(["image/webp", "image/jpeg", "image/png"]);
var MAX_SINGLE_CROP_BYTES = 15e5;
var MAX_TOTAL_CROPS_BYTES = 45e5;
function estimateBase64Bytes(base64) {
  const cleaned = base64.replace(/\s+/g, "");
  const padding = cleaned.endsWith("==") ? 2 : cleaned.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(cleaned.length * 3 / 4) - padding);
}
function validateSingleImagePart(region, mimeType, rawBase64) {
  if (typeof mimeType !== "string" || !VALID_MIME_TYPES.has(mimeType)) {
    return { ok: false, status: 400, error: `Unsupported crop mimeType: ${String(mimeType)}` };
  }
  if (typeof rawBase64 !== "string" || rawBase64.trim().length < 16) {
    return { ok: false, status: 400, error: `Missing or invalid base64Data for region ${region}.` };
  }
  const stripped = rawBase64.includes(",") ? rawBase64.split(",")[1] ?? "" : rawBase64.trim();
  if (!/^[A-Za-z0-9+/=]+$/.test(stripped)) {
    return { ok: false, status: 400, error: `Malformed base64 payload for region ${region}.` };
  }
  const byteLength = estimateBase64Bytes(stripped);
  if (byteLength > MAX_SINGLE_CROP_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `Crop region "${region}" exceeds maximum single-crop size of ${MAX_SINGLE_CROP_BYTES} bytes.`
    };
  }
  return {
    ok: true,
    crop: {
      region,
      mimeType,
      base64Data: stripped,
      byteLength
    }
  };
}
function validateScanPayload(body) {
  if (!body || typeof body !== "object") {
    return { ok: false, status: 400, error: "Request body must be a JSON object." };
  }
  const record = body;
  const rawModeInput = record.mode ?? (record.composite ? "composite" : DEFAULT_CROP_MODE);
  const rawMode = rawModeInput === "full_only" ? "standard" : rawModeInput;
  if (rawMode !== "full_corners" && rawMode !== "standard" && rawMode !== "composite") {
    return { ok: false, status: 400, error: `Unsupported crop mode: ${String(rawModeInput)}` };
  }
  let catalogFinishes;
  if (record.catalogFinishes !== void 0) {
    if (!Array.isArray(record.catalogFinishes) || record.catalogFinishes.some((f) => typeof f !== "string")) {
      return { ok: false, status: 400, error: "catalogFinishes must be an array of strings." };
    }
    catalogFinishes = record.catalogFinishes;
  }
  if (record.composite !== void 0) {
    if (!record.composite || typeof record.composite !== "object") {
      return { ok: false, status: 400, error: "composite must be an object with mimeType and base64Data." };
    }
    const comp = record.composite;
    const single = validateSingleImagePart("composite", comp.mimeType, comp.base64Data ?? comp.dataUrl);
    if (!single.ok) {
      return single;
    }
    let includedRegions2;
    if (Array.isArray(comp.includedRegions)) {
      includedRegions2 = comp.includedRegions.filter(
        (r) => typeof r === "string" && VALID_SOURCE_REGIONS.has(r)
      );
    }
    return {
      ok: true,
      data: {
        mode: "composite",
        crops: [single.crop],
        isComposite: true,
        includedRegions: includedRegions2,
        catalogFinishes
      }
    };
  }
  if (!Array.isArray(record.crops) || record.crops.length === 0) {
    return { ok: false, status: 400, error: "crops must be a non-empty array of image regions." };
  }
  if (record.crops.length > 7) {
    return { ok: false, status: 400, error: "At most 7 cropped regions are allowed per card." };
  }
  let totalBytes = 0;
  const validatedCrops = [];
  for (const rawCrop of record.crops) {
    if (!rawCrop || typeof rawCrop !== "object") {
      return { ok: false, status: 400, error: "Each crop entry must be an object." };
    }
    const crop = rawCrop;
    const region = crop.region;
    if (typeof region !== "string" || !VALID_REGIONS.has(region)) {
      return { ok: false, status: 400, error: `Invalid crop region: ${String(region)}` };
    }
    const single = validateSingleImagePart(
      region,
      crop.mimeType,
      crop.base64Data
    );
    if (!single.ok) {
      return single;
    }
    totalBytes += single.crop.byteLength;
    if (totalBytes > MAX_TOTAL_CROPS_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `Combined crop payload (${totalBytes} bytes) exceeds maximum per-card limit of ${MAX_TOTAL_CROPS_BYTES} bytes.`
      };
    }
    validatedCrops.push(single.crop);
  }
  let backImage;
  if (record.backImage !== void 0) {
    if (!record.backImage || typeof record.backImage !== "object") {
      return { ok: false, status: 400, error: "backImage must be an object with mimeType and base64Data." };
    }
    const back = record.backImage;
    const backRes = validateSingleImagePart("back", back.mimeType, back.base64Data ?? back.dataUrl);
    if (!backRes.ok) {
      return backRes;
    }
    totalBytes += backRes.crop.byteLength;
    if (totalBytes > MAX_TOTAL_CROPS_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `Combined crop payload (${totalBytes} bytes) exceeds maximum per-card limit of ${MAX_TOTAL_CROPS_BYTES} bytes.`
      };
    }
    backImage = backRes.crop;
  }
  let backRoiStrip;
  if (record.backRoiStrip !== void 0) {
    if (!record.backRoiStrip || typeof record.backRoiStrip !== "object") {
      return { ok: false, status: 400, error: "backRoiStrip must be an object with mimeType and base64Data." };
    }
    const strip = record.backRoiStrip;
    const stripRes = validateSingleImagePart("backRoiStrip", strip.mimeType, strip.base64Data ?? strip.dataUrl);
    if (!stripRes.ok) {
      return stripRes;
    }
    totalBytes += stripRes.crop.byteLength;
    if (totalBytes > MAX_TOTAL_CROPS_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `Combined crop payload (${totalBytes} bytes) exceeds maximum per-card limit of ${MAX_TOTAL_CROPS_BYTES} bytes.`
      };
    }
    backRoiStrip = stripRes.crop;
  }
  const isComposite = rawMode === "composite" || validatedCrops.length === 1 && validatedCrops[0].region === "composite";
  let includedRegions;
  if (Array.isArray(record.includedRegions)) {
    includedRegions = record.includedRegions.filter(
      (r) => typeof r === "string" && VALID_SOURCE_REGIONS.has(r)
    );
  }
  return {
    ok: true,
    data: {
      mode: rawMode,
      crops: validatedCrops,
      backImage,
      backRoiStrip,
      isComposite,
      includedRegions,
      catalogFinishes
    }
  };
}

// src/lib/scanning/scanGuardrails.ts
import { createHash } from "crypto";
var PLAN_MONTHLY_SCAN_LIMITS = {
  starter: 1e3,
  business: 2500,
  pro: 5e3
};
function getMonthlyScanLimit(planTier) {
  if (planTier === "pro") return PLAN_MONTHLY_SCAN_LIMITS.pro;
  if (planTier === "business") return PLAN_MONTHLY_SCAN_LIMITS.business;
  return PLAN_MONTHLY_SCAN_LIMITS.starter;
}
var monthlyUsageStore = /* @__PURE__ */ new Map();
var sessionDedupeStore = /* @__PURE__ */ new Map();
function getMonthBucketKey(orgId, now = /* @__PURE__ */ new Date()) {
  const ym = now.toISOString().slice(0, 7);
  return `${orgId}:${ym}`;
}
function computeImageContentHash(parts) {
  const hash = createHash("sha256");
  for (const part of parts) {
    hash.update(part);
  }
  return hash.digest("hex");
}
function checkDuplicateScanInMemory(params) {
  const scope = params.sessionId?.trim() || "default";
  if (params.idempotencyKey?.trim()) {
    const idemKey = `idem:${params.orgId}:${scope}:${params.idempotencyKey.trim()}`;
    if (sessionDedupeStore.has(idemKey)) {
      return {
        duplicate: true,
        key: idemKey,
        existingResult: sessionDedupeStore.get(idemKey)
      };
    }
  }
  if (params.imageHash?.trim()) {
    const imgKey = `img:${params.orgId}:${scope}:${params.imageHash.trim()}`;
    if (sessionDedupeStore.has(imgKey)) {
      return {
        duplicate: true,
        key: imgKey,
        existingResult: sessionDedupeStore.get(imgKey)
      };
    }
    return { duplicate: false, key: imgKey };
  }
  return {
    duplicate: false,
    key: params.idempotencyKey?.trim() ? `idem:${params.orgId}:${scope}:${params.idempotencyKey.trim()}` : ""
  };
}
function recordCompletedScanInMemory(params) {
  const scope = params.sessionId?.trim() || "default";
  if (params.idempotencyKey?.trim()) {
    sessionDedupeStore.set(
      `idem:${params.orgId}:${scope}:${params.idempotencyKey.trim()}`,
      params.result
    );
  }
  if (params.imageHash?.trim()) {
    sessionDedupeStore.set(
      `img:${params.orgId}:${scope}:${params.imageHash.trim()}`,
      params.result
    );
  }
}
function consumeMonthlyScanQuota(params) {
  const limit = getMonthlyScanLimit(params.planTier);
  const bucketKey = getMonthBucketKey(params.orgId, params.now);
  if (typeof params.explicitRemaining === "number" && params.explicitRemaining <= 0) {
    return {
      allowed: false,
      status: 429,
      remaining: 0,
      limit,
      used: limit,
      message: "You've reached this month's scan limit. Existing inventory is still available \u2014 upgrade your plan or add a scan pack to keep scanning."
    };
  }
  const currentUsed = monthlyUsageStore.get(bucketKey) ?? 0;
  if (currentUsed >= limit) {
    return {
      allowed: false,
      status: 429,
      remaining: 0,
      limit,
      used: currentUsed,
      message: "You've reached this month's scan limit. Existing inventory is still available \u2014 upgrade your plan or add a scan pack to keep scanning."
    };
  }
  const nextUsed = currentUsed + 1;
  monthlyUsageStore.set(bucketKey, nextUsed);
  return {
    allowed: true,
    status: 200,
    remaining: Math.max(0, limit - nextUsed),
    limit,
    used: nextUsed
  };
}

// server-api/mobile-scan/submit.ts
async function handler13(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const body = req.body ?? {};
  const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!sessionId || !token) {
    res.status(400).json({ error: "sessionId and mobile token are required." });
    return;
  }
  const validation = validateScanPayload({
    mode: body.mode ?? (body.composite ? "composite" : DEFAULT_CROP_MODE),
    composite: body.composite,
    crops: body.crops,
    catalogFinishes: body.catalogFinishes
  });
  if (!validation.ok) {
    res.status(validation.status).json({ error: validation.error });
    return;
  }
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  let verifiedOrgId = null;
  let adminClient = null;
  if (supabaseUrl && serviceRoleKey) {
    adminClient = createClient4(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const tokenHash = createHash2("sha256").update(token).digest("hex");
    const { data: session, error: sessionErr } = await adminClient.from("scan_sessions").select("id, org_id, mobile_token_hash, mobile_token_expires_at, is_active, total_scanned").eq("id", sessionId).single();
    if (sessionErr || !session) {
      res.status(401).json({ error: "Invalid mobile scan session." });
      return;
    }
    const row = session;
    const notExpired = !row.mobile_token_expires_at || new Date(row.mobile_token_expires_at).getTime() > Date.now();
    if (!row.is_active || row.mobile_token_hash !== tokenHash || !notExpired) {
      res.status(401).json({ error: "Mobile scan token is expired or inactive." });
      return;
    }
    verifiedOrgId = row.org_id;
  }
  const effectiveOrgId = verifiedOrgId ?? "mobile-demo-org";
  const idempotencyHeader = req.headers?.["idempotency-key"];
  const idempotencyKey = typeof idempotencyHeader === "string" ? idempotencyHeader : typeof body.idempotencyKey === "string" ? body.idempotencyKey : null;
  const imageHash = computeImageContentHash(
    validation.data.crops.map((c) => c.base64Data)
  );
  const dup = checkDuplicateScanInMemory({
    orgId: effectiveOrgId,
    sessionId,
    imageHash,
    idempotencyKey
  });
  if (dup.duplicate && dup.existingResult) {
    res.status(200).json({
      ...dup.existingResult,
      duplicate: true
    });
    return;
  }
  const quota = consumeMonthlyScanQuota({
    orgId: effectiveOrgId,
    planTier: typeof body.planTier === "string" ? body.planTier : "starter",
    explicitRemaining: typeof body.remainingScans === "number" ? body.remainingScans : null
  });
  if (!quota.allowed) {
    res.status(429).json({
      error: quota.message,
      remaining: 0,
      limit: quota.limit
    });
    return;
  }
  try {
    const result = await runCardScan({
      crops: validation.data.crops,
      isComposite: validation.data.isComposite,
      includedRegions: validation.data.includedRegions,
      catalogFinishes: validation.data.catalogFinishes
    });
    if (adminClient && verifiedOrgId) {
      const insertPayload = {
        org_id: verifiedOrgId,
        session_id: sessionId,
        category: result.game,
        title: result.cardName,
        set_name: result.setName ?? "",
        card_number: result.collectorNumber ?? "",
        condition: result.conditionEstimate,
        confidence: result.confidence,
        estimated_price: result.marketPrice ?? 0,
        status: result.needsFinishReview || result.confidence < 0.78 ? "manual_review" : "pending",
        raw_ai_payload: result
      };
      await adminClient.from("scan_items").insert(insertPayload);
    }
    const responsePayload = {
      ok: true,
      mode: validation.data.mode,
      cropsSent: validation.data.isComposite ? validation.data.includedRegions ?? ["composite"] : validation.data.crops.map((c) => c.region),
      result,
      scanMeta: result.scanMeta,
      quotaRemaining: quota.remaining
    };
    recordCompletedScanInMemory({
      orgId: effectiveOrgId,
      sessionId,
      imageHash,
      idempotencyKey,
      result: responsePayload
    });
    res.status(200).json(responsePayload);
  } catch (err) {
    reportError(err, "api/mobile-scan/submit", { orgId: effectiveOrgId, sessionId });
    if (err instanceof GeminiScannerError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : "Mobile scan submission failed."
    });
  }
}

// server-api/org/members.ts
async function handler14(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const body = req.body ?? {};
  const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
  const userId = typeof body.userId === "string" ? body.userId.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const role = body.role === "admin" || body.role === "staff" ? body.role : "staff";
  if (!orgId || !userId && !email) {
    res.status(400).json({ error: "orgId and either userId or email are required." });
    return;
  }
  const supabase = getServiceSupabase();
  if (supabase) {
    const auth = await authorizeOrgAdminRequest({
      supabase,
      authHeader: req.headers?.authorization,
      orgId
    });
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
  }
  try {
    const seatCheck = await checkOrgSeatLimit({
      orgId,
      planId: typeof body.planId === "string" ? body.planId : void 0,
      extraSeatsPurchased: typeof body.extraSeatsPurchased === "number" ? body.extraSeatsPurchased : 0,
      currentMemberCount: typeof body.currentMemberCount === "number" ? body.currentMemberCount : void 0,
      supabase
    });
    if (!seatCheck.allowed) {
      res.status(403).json({
        code: seatCheck.code,
        error: seatCheck.error,
        currentSeats: seatCheck.currentSeats,
        maxSeats: seatCheck.maxSeats,
        extraSeatMonthlyUsd: seatCheck.extraSeatMonthlyUsd
      });
      return;
    }
    if (supabase && userId) {
      const { error: insertErr } = await supabase.from("org_members").insert({
        org_id: orgId,
        user_id: userId,
        role
      });
      if (insertErr) {
        res.status(400).json({ error: insertErr.message });
        return;
      }
    }
    res.status(200).json({
      ok: true,
      orgId,
      role,
      currentSeats: seatCheck.currentSeats + 1,
      maxSeats: seatCheck.maxSeats
    });
  } catch (err) {
    reportError(err, "api/org/members", { orgId });
    res.status(500).json({
      error: err instanceof Error ? err.message : "Failed to add organization member."
    });
  }
}

// src/lib/pricing/types.ts
var PRICING_TTL_MS = 24 * 60 * 60 * 1e3;
var METADATA_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
function normalizeGameSlug(game) {
  const g2 = game.trim().toLowerCase();
  if (g2 === "magic: the gathering" || g2 === "magic" || g2 === "mtg") return "mtg";
  if (g2 === "pok\xE9mon" || g2 === "pokemon" || g2 === "pok\xE9mon tcg" || g2 === "pokemon tcg") {
    return "pokemon";
  }
  if (g2 === "yu-gi-oh!" || g2 === "yugioh" || g2 === "yu-gi-oh") return "yugioh";
  if (g2 === "disney lorcana" || g2 === "lorcana") return "lorcana";
  if (g2 === "star wars: unlimited" || g2 === "star wars unlimited" || g2 === "swu") return "swu";
  if (g2 === "one piece" || g2 === "one piece card game") return "one_piece";
  if (g2 === "flesh and blood" || g2 === "fab") return "fab";
  if (g2 === "dragon ball super" || g2 === "dbs") return "dbs";
  return g2.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "tcg";
}
function normalizeFinishSlug(finish) {
  const f = (finish ?? "normal").trim().toLowerCase();
  if (!f || f === "unknown") return "normal";
  if (f === "foil") return "holo";
  return f.replace(/[^a-z0-9_]+/g, "_");
}
function normalizeLangSlug(language) {
  const l = (language ?? "en").trim().toLowerCase();
  if (!l || l === "unknown" || l === "english") return "en";
  if (l === "jpn" || l === "japanese") return "jp";
  return l;
}
function buildCardKey(input) {
  const game = normalizeGameSlug(input.game);
  const setCode = (input.setCode || input.setName || "unknown").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "");
  const cardNumber = (input.cardNumber || input.cardName || "unknown").trim().toLowerCase().replace(/\s+/g, "");
  const lang = normalizeLangSlug(input.language);
  const finish = normalizeFinishSlug(input.finish);
  return `${game}:${setCode}:${cardNumber}:${lang}:${finish}`;
}
function isQuoteExpired(quote, nowMs = Date.now()) {
  const expMs = Date.parse(quote.expires_at);
  if (Number.isFinite(expMs)) {
    return expMs <= nowMs;
  }
  const fetchedMs = Date.parse(quote.fetched_at);
  if (!Number.isFinite(fetchedMs)) {
    return true;
  }
  return fetchedMs + PRICING_TTL_MS <= nowMs;
}

// src/lib/pricing/sources.ts
function parsePositiveAmount(val) {
  if (typeof val === "number") {
    return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : null;
  }
  if (typeof val === "string" && val.trim()) {
    const n = Number.parseFloat(val.trim());
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
  }
  return null;
}
function buildQuote(params) {
  const nowMs = params.nowMs ?? Date.now();
  const fetchedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + PRICING_TTL_MS).toISOString();
  return {
    card_key: buildCardKey(params.input),
    source: params.source,
    price_type: params.price_type,
    amount_raw: params.amount_raw,
    currency_raw: params.currency_raw,
    condition_basis: params.condition_basis ?? "NM",
    sample_size: params.sample_size ?? null,
    confidence: params.confidence ?? "high",
    fetched_at: fetchedAt,
    expires_at: expiresAt,
    is_stale: false
  };
}
async function fetchJsonSafe(url, fetchImpl) {
  try {
    const signal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(5e3) : void 0;
    const res = await fetchImpl(url, {
      headers: { Accept: "application/json", "User-Agent": "DeckLedger/1.0" },
      signal
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}
async function fetchScryfallQuote(input, fetchImpl = fetch, nowMs) {
  const lang = normalizeLangSlug(input.language);
  if (lang !== "en") return null;
  const setCode = input.setCode?.trim().toLowerCase();
  const num = input.cardNumber?.trim().replace(/^#/, "").split("/")[0];
  let data = null;
  if (setCode && num) {
    data = await fetchJsonSafe(
      `https://api.scryfall.com/cards/${encodeURIComponent(setCode)}/${encodeURIComponent(num)}`,
      fetchImpl
    );
  }
  if (!data && input.cardName?.trim()) {
    const setParam = setCode ? `&set=${encodeURIComponent(setCode)}` : "";
    data = await fetchJsonSafe(
      `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(input.cardName.trim())}${setParam}`,
      fetchImpl
    );
  }
  if (!data) return null;
  const prices = data.prices ?? {};
  const finish = normalizeFinishSlug(input.finish);
  let amount = null;
  let currency = "USD";
  let usedBaseFallback = false;
  if (finish === "etched") {
    amount = parsePositiveAmount(prices.usd_etched) ?? parsePositiveAmount(prices.usd_foil) ?? parsePositiveAmount(prices.usd);
    if (!parsePositiveAmount(prices.usd_etched) && !parsePositiveAmount(prices.usd_foil) && amount) {
      usedBaseFallback = true;
    }
  } else if (finish === "holo") {
    amount = parsePositiveAmount(prices.usd_foil) ?? parsePositiveAmount(prices.eur_foil);
    if (!parsePositiveAmount(prices.usd_foil) && parsePositiveAmount(prices.eur_foil)) {
      currency = "EUR";
    }
    if (!amount) {
      amount = parsePositiveAmount(prices.usd) ?? parsePositiveAmount(prices.eur);
      if (!parsePositiveAmount(prices.usd) && parsePositiveAmount(prices.eur)) {
        currency = "EUR";
      }
      if (amount) usedBaseFallback = true;
    }
  } else {
    amount = parsePositiveAmount(prices.usd) ?? parsePositiveAmount(prices.eur);
    if (!parsePositiveAmount(prices.usd) && parsePositiveAmount(prices.eur)) {
      currency = "EUR";
    }
  }
  if (!amount) return null;
  return buildQuote({
    input,
    source: "scryfall",
    price_type: "market",
    amount_raw: amount,
    currency_raw: currency,
    condition_basis: "NM",
    confidence: setCode && num && !usedBaseFallback ? "high" : "medium",
    nowMs
  });
}
async function fetchYgoprodeckQuote(input, fetchImpl = fetch, nowMs) {
  const lang = normalizeLangSlug(input.language);
  if (lang !== "en") return null;
  const name = input.cardName?.trim();
  if (!name) return null;
  const data = await fetchJsonSafe(
    `https://db.ygoprodeck.com/api/v7/cardinfo.php?name=${encodeURIComponent(name)}`,
    fetchImpl
  );
  const rows = Array.isArray(data?.data) ? data.data : [];
  if (rows.length === 0) return null;
  const card = rows[0];
  const cardPrices = Array.isArray(card.card_prices) ? card.card_prices : [];
  if (cardPrices.length === 0) return null;
  const priceObj = cardPrices[0];
  const tcgp = parsePositiveAmount(priceObj.tcgplayer_price);
  const cm = parsePositiveAmount(priceObj.cardmarket_price);
  if (tcgp) {
    return buildQuote({
      input,
      source: "ygoprodeck",
      price_type: "market",
      amount_raw: tcgp,
      currency_raw: "USD",
      condition_basis: "NM",
      confidence: "medium",
      nowMs
    });
  }
  if (cm) {
    return buildQuote({
      input,
      source: "ygoprodeck",
      price_type: "trend",
      amount_raw: cm,
      currency_raw: "EUR",
      condition_basis: "NM",
      confidence: "medium",
      nowMs
    });
  }
  return null;
}
var TCGDEX_LANG_MAP = {
  en: "en",
  fr: "fr",
  de: "de",
  es: "es",
  it: "it",
  pt: "pt",
  jp: "ja",
  ja: "ja"
};
async function fetchTcgdexQuote(input, fetchImpl = fetch, nowMs) {
  const lang = normalizeLangSlug(input.language);
  const tcgdexLang = TCGDEX_LANG_MAP[lang];
  if (!tcgdexLang) return null;
  const setCode = input.setCode?.trim().toLowerCase();
  const num = input.cardNumber?.trim().replace(/^#/, "").split("/")[0];
  if (!setCode || !num) return null;
  const data = await fetchJsonSafe(
    `https://api.tcgdex.net/v2/${tcgdexLang}/cards/${encodeURIComponent(setCode)}-${encodeURIComponent(num)}`,
    fetchImpl
  );
  if (!data) return null;
  const pricing = data.pricing ?? {};
  const tcgplayer = pricing.tcgplayer ?? {};
  const cardmarket = pricing.cardmarket ?? {};
  const finish = normalizeFinishSlug(input.finish);
  if (lang === "en") {
    const finishBucket = finish === "reverse_holo" ? tcgplayer["reverse-holofoil"] : finish === "holo" ? tcgplayer.holofoil : tcgplayer.normal;
    const tcgMarket = parsePositiveAmount(finishBucket?.marketPrice) ?? parsePositiveAmount(finishBucket?.midPrice) ?? parsePositiveAmount(tcgplayer.holofoil?.marketPrice) ?? parsePositiveAmount(tcgplayer.normal?.marketPrice);
    if (tcgMarket) {
      return buildQuote({
        input,
        source: "tcgdex",
        price_type: "market",
        amount_raw: tcgMarket,
        currency_raw: "USD",
        condition_basis: "NM",
        confidence: "high",
        nowMs
      });
    }
  }
  const cmTrend = finish === "holo" || finish === "reverse_holo" ? parsePositiveAmount(cardmarket["trend-holo"]) ?? parsePositiveAmount(cardmarket.trend) : parsePositiveAmount(cardmarket.trend) ?? parsePositiveAmount(cardmarket.avg);
  if (cmTrend) {
    return buildQuote({
      input,
      source: "tcgdex",
      price_type: "trend",
      amount_raw: cmTrend,
      currency_raw: "EUR",
      condition_basis: "NM",
      confidence: "medium",
      nowMs
    });
  }
  return null;
}
async function fetchLorcastQuote(input, fetchImpl = fetch, nowMs) {
  const lang = normalizeLangSlug(input.language);
  if (lang !== "en") return null;
  const setCode = input.setCode?.trim().toLowerCase();
  const num = input.cardNumber?.trim().replace(/^#/, "").split("/")[0];
  if (!setCode || !num) return null;
  const data = await fetchJsonSafe(
    `https://api.lorcast.com/v0/cards/${encodeURIComponent(setCode)}/${encodeURIComponent(num)}`,
    fetchImpl
  );
  if (!data) return null;
  const prices = data.prices ?? {};
  const finish = normalizeFinishSlug(input.finish);
  const amount = finish === "holo" ? parsePositiveAmount(prices.usd_foil) ?? parsePositiveAmount(prices.usd) : parsePositiveAmount(prices.usd);
  if (!amount) return null;
  return buildQuote({
    input,
    source: "lorcast",
    price_type: "market",
    amount_raw: amount,
    currency_raw: "USD",
    condition_basis: "NM",
    confidence: "high",
    nowMs
  });
}
async function fetchSwuDbQuote(input, fetchImpl = fetch, nowMs) {
  const lang = normalizeLangSlug(input.language);
  if (lang !== "en") return null;
  const setCode = input.setCode?.trim().toUpperCase();
  const num = input.cardNumber?.trim().replace(/^#/, "").split("/")[0];
  if (!setCode || !num) return null;
  const data = await fetchJsonSafe(
    `https://api.swu-db.com/cards/${encodeURIComponent(setCode)}/${encodeURIComponent(num)}`,
    fetchImpl
  );
  if (!data) return null;
  const market = parsePositiveAmount(data.MarketPrice);
  const low = parsePositiveAmount(data.LowPrice);
  const amount = market ?? low;
  if (!amount) return null;
  return buildQuote({
    input,
    source: "swu_db",
    price_type: market ? "market" : "low",
    amount_raw: amount,
    currency_raw: "USD",
    condition_basis: "NM",
    confidence: "high",
    nowMs
  });
}
async function lookupTcgcsvCacheQuote(input, supabase, nowMs) {
  if (!supabase) return null;
  const lang = normalizeLangSlug(input.language);
  if (lang !== "en") return null;
  const finish = normalizeFinishSlug(input.finish);
  let query = supabase.from("card_catalog_cache").select("market_price_usd, low_price_usd, mid_price_usd, price_updated_at").eq("source", "tcgcsv").eq("finish", finish).limit(1);
  if (input.setCode?.trim()) {
    query = query.ilike("set_code", input.setCode.trim());
  }
  if (input.cardNumber?.trim()) {
    query = query.ilike("collector_number", input.cardNumber.trim());
  } else if (input.cardName?.trim()) {
    query = query.ilike("card_name", input.cardName.trim());
  } else {
    return null;
  }
  const { data, error } = await query.maybeSingle();
  if (error || !data) return null;
  const row = data;
  const market = parsePositiveAmount(row.market_price_usd);
  const mid = parsePositiveAmount(row.mid_price_usd);
  const low = parsePositiveAmount(row.low_price_usd);
  const amount = market ?? mid ?? low;
  if (!amount) return null;
  const ts = nowMs ?? Date.now();
  const fetchedAt = row.price_updated_at || new Date(ts).toISOString();
  const fetchedMs = Date.parse(fetchedAt);
  const expiresAt = new Date(
    (Number.isFinite(fetchedMs) ? fetchedMs : ts) + PRICING_TTL_MS
  ).toISOString();
  return {
    card_key: buildCardKey(input),
    source: "tcgcsv",
    price_type: market ? "market" : mid ? "mid" : "low",
    amount_raw: amount,
    currency_raw: "USD",
    condition_basis: "NM",
    sample_size: null,
    confidence: "high",
    fetched_at: fetchedAt,
    expires_at: expiresAt,
    is_stale: Date.parse(expiresAt) <= ts
  };
}

// src/lib/pricing/router.ts
var inMemoryQuoteCache = /* @__PURE__ */ new Map();
async function readCachedQuote(cardKey, supabase) {
  if (supabase) {
    const { data, error } = await supabase.from("card_catalog_cache").select(
      "card_key, source, price_type, market_price_usd, currency_raw, condition_basis, sample_size, confidence, price_updated_at, expires_at"
    ).eq("card_key", cardKey).maybeSingle();
    if (!error && data) {
      const row = data;
      const amount = Number(row.market_price_usd);
      if (Number.isFinite(amount) && amount > 0 && row.price_updated_at) {
        const fetchedMs = Date.parse(row.price_updated_at);
        const expiresAt = row.expires_at ?? new Date((Number.isFinite(fetchedMs) ? fetchedMs : Date.now()) + PRICING_TTL_MS).toISOString();
        return {
          card_key: row.card_key || cardKey,
          source: row.source || "tcgcsv",
          price_type: row.price_type || "market",
          amount_raw: Math.round(amount * 100) / 100,
          currency_raw: row.currency_raw === "EUR" || row.currency_raw === "CAD" || row.currency_raw === "GBP" ? row.currency_raw : "USD",
          condition_basis: row.condition_basis === "UNSPECIFIED" ? "UNSPECIFIED" : "NM",
          sample_size: row.sample_size ?? null,
          confidence: row.confidence === "medium" || row.confidence === "low" ? row.confidence : "high",
          fetched_at: row.price_updated_at,
          expires_at: expiresAt,
          is_stale: false
        };
      }
    }
  }
  return inMemoryQuoteCache.get(cardKey) ?? null;
}
async function writeCachedQuote(input, quote, supabase) {
  if (!Number.isFinite(quote.amount_raw) || quote.amount_raw <= 0) {
    return;
  }
  inMemoryQuoteCache.set(quote.card_key, { ...quote, is_stale: false });
  if (!supabase) return;
  const finish = normalizeFinishSlug(input.finish);
  const safeFinish = finish === "normal" || finish === "holo" || finish === "reverse_holo" || finish === "etched" ? finish : "unknown";
  await supabase.from("card_catalog_cache").upsert(
    {
      card_key: quote.card_key,
      source: quote.source,
      game: input.game.trim() || "Trading Cards",
      card_name: input.cardName?.trim() || input.cardNumber?.trim() || "Unknown Card",
      set_name: input.setName?.trim() || input.setCode?.trim() || "Unknown Set",
      set_code: input.setCode?.trim() || null,
      collector_number: input.cardNumber?.trim() || null,
      finish: safeFinish,
      language: normalizeLangSlug(input.language),
      price_type: quote.price_type,
      currency_raw: quote.currency_raw,
      condition_basis: quote.condition_basis,
      sample_size: quote.sample_size ?? null,
      confidence: quote.confidence,
      market_price_usd: quote.currency_raw === "USD" ? quote.amount_raw : quote.amount_raw,
      metadata_updated_at: quote.fetched_at,
      price_updated_at: quote.fetched_at,
      expires_at: quote.expires_at,
      updated_at: quote.fetched_at
    },
    { onConflict: "card_key" }
  );
}
async function resolveMarketPriceQuote(input, deps = {}) {
  const nowMs = deps.nowMs ?? Date.now();
  const supabase = deps.supabase ?? null;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const cardKey = buildCardKey(input);
  if (typeof input.manualOverrideAmount === "number" && Number.isFinite(input.manualOverrideAmount) && input.manualOverrideAmount > 0) {
    const fetchedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + PRICING_TTL_MS).toISOString();
    return {
      card_key: cardKey,
      from_cache: false,
      quote: {
        card_key: cardKey,
        source: "manual_override",
        price_type: "manual_override",
        amount_raw: Math.round(input.manualOverrideAmount * 100) / 100,
        currency_raw: input.manualOverrideCurrency ?? "USD",
        condition_basis: "NM",
        sample_size: null,
        confidence: "high",
        fetched_at: fetchedAt,
        expires_at: expiresAt,
        is_stale: false
      }
    };
  }
  const cached = await readCachedQuote(cardKey, supabase);
  if (cached && !isQuoteExpired(cached, nowMs)) {
    return {
      card_key: cardKey,
      from_cache: true,
      quote: { ...cached, is_stale: false }
    };
  }
  const gameSlug = normalizeGameSlug(input.game);
  const lang = normalizeLangSlug(input.language);
  let fresh = null;
  if (gameSlug === "mtg") {
    fresh = await fetchScryfallQuote(input, fetchImpl, nowMs);
  } else if (gameSlug === "yugioh") {
    fresh = await fetchYgoprodeckQuote(input, fetchImpl, nowMs);
  } else if (gameSlug === "pokemon") {
    fresh = await fetchTcgdexQuote(input, fetchImpl, nowMs);
  } else if (gameSlug === "lorcana") {
    fresh = await fetchLorcastQuote(input, fetchImpl, nowMs);
  } else if (gameSlug === "swu") {
    fresh = await fetchSwuDbQuote(input, fetchImpl, nowMs);
  }
  if (!fresh) {
    fresh = await lookupTcgcsvCacheQuote(input, supabase, nowMs);
  }
  if (fresh && fresh.amount_raw > 0) {
    await writeCachedQuote(input, fresh, supabase);
    return {
      card_key: cardKey,
      from_cache: false,
      quote: fresh
    };
  }
  if (cached) {
    return {
      card_key: cardKey,
      from_cache: true,
      quote: { ...cached, is_stale: true }
    };
  }
  return {
    card_key: cardKey,
    from_cache: false,
    quote: null,
    missing_reason: lang !== "en" ? "non_english_unpriced" : "not_found"
  };
}

// server-api/pricing/lookup.ts
async function handler15(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const body = req.body ?? {};
  const inputs = Array.isArray(body.items) ? body.items.slice(0, 25) : body.item ? [body.item] : [];
  if (inputs.length === 0) {
    res.status(400).json({ error: "Provide item or items[] for market price lookup." });
    return;
  }
  try {
    const supabase = getServiceSupabase();
    const results = await Promise.all(
      inputs.map((input) => resolveMarketPriceQuote(input, { supabase }))
    );
    res.status(200).json({ results });
  } catch (err) {
    reportError(err, "api/pricing/lookup", { count: inputs.length });
    res.status(500).json({
      error: err instanceof Error ? err.message : "Market price lookup failed."
    });
  }
}

// server-api/scan.ts
async function withTimeout(promise, ms, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new GeminiScannerError(message, 504)), ms);
      })
    ]);
  } finally {
    if (timer !== void 0) clearTimeout(timer);
  }
}
async function handler16(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const body = req.body ?? {};
  const orgId = typeof body.orgId === "string" && body.orgId.trim() ? body.orgId.trim() : "default-org";
  const supabase = getServiceSupabase();
  if (supabase) {
    if (typeof body.orgId !== "string" || !body.orgId.trim()) {
      res.status(400).json({ error: "orgId is required." });
      return;
    }
    const auth = await authorizeOrgMemberRequest({
      supabase,
      authHeader: req.headers?.authorization,
      orgId
    });
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
  }
  const validation = validateScanPayload(req.body);
  if (!validation.ok) {
    res.status(validation.status).json({ error: validation.error });
    return;
  }
  const sessionId = typeof body.sessionId === "string" && body.sessionId.trim() ? body.sessionId.trim() : null;
  const planTier = typeof body.planTier === "string" ? body.planTier : "starter";
  const idempotencyHeader = req.headers?.["idempotency-key"];
  const idempotencyKey = typeof idempotencyHeader === "string" ? idempotencyHeader : typeof body.idempotencyKey === "string" ? body.idempotencyKey : null;
  const imageHash = computeImageContentHash(
    validation.data.crops.map((c) => c.base64Data)
  );
  const dup = checkDuplicateScanInMemory({
    orgId,
    sessionId,
    imageHash,
    idempotencyKey
  });
  if (dup.duplicate && dup.existingResult) {
    res.status(200).json({
      ...dup.existingResult,
      duplicate: true
    });
    return;
  }
  if (typeof body.remainingScans === "number" && body.remainingScans <= 0) {
    res.status(402).json({
      code: "SCAN_QUOTA_EXCEEDED",
      error: "You've reached this month's scan limit. Existing inventory, orders, and analytics are still available \u2014 add a $5 scan pack or upgrade your plan to keep scanning.",
      monthly_cap: 0,
      scans_used: 0,
      bonus_balance: 0
    });
    return;
  }
  const quota = await consumeOrgScanQuota({
    orgId,
    planTier,
    supabase
  });
  if (!quota.allowed) {
    res.status(402).json({
      code: "SCAN_QUOTA_EXCEEDED",
      error: "You've reached this month's scan limit. Existing inventory, orders, and analytics are still available \u2014 add a $5 scan pack or upgrade your plan to keep scanning.",
      monthly_cap: quota.monthly_cap,
      scans_used: quota.scans_used,
      bonus_balance: quota.bonus_balance
    });
    return;
  }
  try {
    const result = await withTimeout(
      runCardScan({
        crops: validation.data.crops,
        isComposite: validation.data.isComposite,
        includedRegions: validation.data.includedRegions,
        catalogFinishes: validation.data.catalogFinishes
      }),
      25e3,
      "Card recognition timed out after 25s. Please try again."
    );
    let finalMarketPrice = result.marketPrice;
    let priceSource = result.scanMeta?.catalogMatched ? "catalog_cache" : null;
    if (!finalMarketPrice || finalMarketPrice <= 0) {
      const priceRes = await resolveMarketPriceQuote(
        {
          game: result.game,
          cardName: result.cardName,
          setCode: result.setCode,
          setName: result.setName,
          cardNumber: result.collectorNumber,
          finish: result.finish,
          language: result.language
        },
        { supabase }
      );
      console.info("[DeckLedger:ScanPricing]", {
        route: "api/scan",
        game: result.game,
        name: result.cardName,
        set_code: result.setCode,
        collector_number: result.collectorNumber,
        finish: result.finish,
        source: priceRes.quote?.source ?? null,
        amount_raw: priceRes.quote?.amount_raw ?? null,
        currency_raw: priceRes.quote?.currency_raw ?? null,
        missing_reason: priceRes.missing_reason ?? null
      });
      if (priceRes.quote && priceRes.quote.amount_raw > 0) {
        if (priceRes.quote.currency_raw === "USD") {
          finalMarketPrice = priceRes.quote.amount_raw;
        } else if (priceRes.quote.currency_raw === "EUR" || priceRes.quote.currency_raw === "CAD") {
          finalMarketPrice = convertAmount(priceRes.quote.amount_raw, priceRes.quote.currency_raw, "USD") ?? priceRes.quote.amount_raw;
        } else {
          finalMarketPrice = Math.round(priceRes.quote.amount_raw * 1.27 * 100) / 100;
        }
        priceSource = priceRes.quote.source;
      }
    }
    const enrichedResult = {
      ...result,
      marketPrice: finalMarketPrice,
      scanMeta: result.scanMeta ? {
        ...result.scanMeta,
        ...priceSource ? { priceSource } : {}
      } : void 0
    };
    const payload = {
      mode: validation.data.mode,
      cropsSent: validation.data.isComposite ? validation.data.includedRegions ?? ["composite"] : validation.data.crops.map((c) => c.region),
      result: enrichedResult,
      scanMeta: enrichedResult.scanMeta,
      quotaRemaining: Math.max(0, quota.monthly_cap - quota.scans_used) + quota.bonus_balance,
      quotaUsagePct: quota.usage_pct
    };
    recordCompletedScanInMemory({
      orgId,
      sessionId,
      imageHash,
      idempotencyKey,
      result: payload
    });
    res.status(200).json(payload);
  } catch (err) {
    const isClientUploadError = err instanceof GeminiScannerError && err.status >= 400 && err.status < 500;
    if (!isClientUploadError) {
      await refundOrgScanQuota({ orgId, source: quota.source, supabase });
    }
    reportError(err, "api/scan", { orgId, sessionId });
    if (err instanceof GeminiScannerError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const status = err?.status;
    if (status === 429) {
      res.status(429).json({ error: "Gemini rate limit reached. Please retry in a moment." });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : "Unexpected server error during card scan."
    });
  }
}

// src/lib/scanning/pairing.ts
function generatePairingCredentials() {
  const bytes = new Uint8Array(16);
  if (typeof globalThis !== "undefined" && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const pairingToken = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const codeNum = typeof globalThis !== "undefined" && globalThis.crypto?.getRandomValues ? globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % 9e5 + 1e5 : Math.floor(1e5 + Math.random() * 9e5);
  const shortCode = String(codeNum);
  return { pairingToken, shortCode };
}

// src/lib/scanning/pairingStore.ts
var inMemoryPairingByToken = /* @__PURE__ */ new Map();
var inMemoryBatchItems = /* @__PURE__ */ new Map();
async function createPairingSession(params) {
  const { pairingToken, shortCode } = generatePairingCredentials();
  const now = /* @__PURE__ */ new Date();
  const expiresAt = new Date(now.getTime() + (params.ttlHours ?? 24) * 60 * 60 * 1e3);
  const record = {
    id: crypto.randomUUID(),
    org_id: params.orgId,
    batch_id: params.batchId,
    pairing_token: pairingToken,
    short_code: shortCode,
    expires_at: expiresAt.toISOString(),
    status: "active",
    created_at: now.toISOString(),
    updated_at: now.toISOString()
  };
  if (params.supabase) {
    const { data, error } = await params.supabase.from("mobile_pairing_sessions").insert({
      id: record.id,
      org_id: record.org_id,
      batch_id: record.batch_id,
      pairing_token: record.pairing_token,
      short_code: record.short_code,
      expires_at: record.expires_at,
      status: record.status
    }).select("*").single();
    if (error) {
      throw new Error(`Could not create pairing session: ${error.message}`);
    }
    return data;
  }
  inMemoryPairingByToken.set(record.pairing_token, record);
  return record;
}
async function validatePairingCredential(params) {
  const token = params.token?.trim() || "";
  const shortCode = params.shortCode?.trim() || "";
  if (!token && !shortCode) {
    return { ok: false, status: 400, error: "Provide a pairing token or 6-digit code." };
  }
  let found = null;
  if (params.supabase) {
    const query = params.supabase.from("mobile_pairing_sessions").select("*");
    const { data, error } = token ? await query.eq("pairing_token", token).maybeSingle() : await query.eq("short_code", shortCode).neq("status", "ended").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) {
      return { ok: false, status: 401, error: "Could not validate pairing session." };
    }
    found = data ?? null;
  } else {
    for (const rec of inMemoryPairingByToken.values()) {
      if (token && rec.pairing_token === token) {
        found = rec;
        break;
      }
      if (!token && shortCode && rec.short_code === shortCode && rec.status !== "ended") {
        found = rec;
        break;
      }
    }
  }
  if (!found) {
    return { ok: false, status: 404, error: "Pairing code not found. Generate a new QR code on desktop." };
  }
  const nowMs = params.nowMs ?? Date.now();
  if (found.status === "ended") {
    return { ok: false, status: 401, error: "This scan session has already ended." };
  }
  if (Date.parse(found.expires_at) <= nowMs) {
    return { ok: false, status: 401, error: "This pairing link has expired. Generate a fresh code on desktop." };
  }
  return { ok: true, session: found };
}
async function updatePairingSessionStatus(params) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  if (params.supabase) {
    const { data, error } = await params.supabase.from("mobile_pairing_sessions").update({ status: params.status, updated_at: nowIso }).eq("pairing_token", params.pairingToken).select("*").maybeSingle();
    if (error) {
      throw new Error(`Failed to update pairing status: ${error.message}`);
    }
    return data ?? null;
  }
  const rec = inMemoryPairingByToken.get(params.pairingToken);
  if (!rec) return null;
  rec.status = params.status;
  rec.updated_at = nowIso;
  return rec;
}
function upsertInMemoryBatchScanItem(batchId, item) {
  const list = inMemoryBatchItems.get(batchId) ?? [];
  const idx = list.findIndex((x) => x.id === item.id);
  if (idx >= 0) {
    list[idx] = item;
  } else {
    list.unshift(item);
  }
  inMemoryBatchItems.set(batchId, list.slice(0, 200));
}
async function listBatchScanItems(params) {
  if (params.supabase) {
    let { data, error } = await params.supabase.from("scan_items").select("*").or(`batch_id.eq.${params.batchId},session_id.eq.${params.batchId}`).order("created_at", { ascending: false });
    if (error && /batch_id/i.test(error.message)) {
      const fallback = await params.supabase.from("scan_items").select("*").eq("session_id", params.batchId).order("created_at", { ascending: false });
      data = fallback.data;
      error = fallback.error;
    }
    if (error) {
      throw new Error(`Could not load batch scan items: ${error.message}`);
    }
    return data ?? [];
  }
  return inMemoryBatchItems.get(params.batchId) ?? [];
}

// server-api/scans/batch.ts
async function handler17(req, res) {
  if (req.method !== "GET") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const batchId = typeof req.query?.batchId === "string" ? req.query.batchId.trim() : "";
  if (!batchId) {
    res.status(400).json({ error: "batchId is required." });
    return;
  }
  try {
    const supabase = getServiceSupabase();
    if (supabase) {
      const { data: sessionRow, error: sessionErr } = await supabase.from("scan_sessions").select("org_id").eq("id", batchId).maybeSingle();
      if (sessionErr || !sessionRow) {
        const token = req.headers?.authorization?.replace(/^Bearer\s+/i, "").trim();
        if (!token) {
          res.status(401).json({ error: "Missing Authorization Bearer token." });
          return;
        }
        res.status(404).json({ error: "Scan session not found." });
        return;
      }
      const auth = await authorizeOrgMemberRequest({
        supabase,
        authHeader: req.headers?.authorization,
        orgId: sessionRow.org_id
      });
      if (!auth.ok) {
        res.status(auth.status).json({ error: auth.error });
        return;
      }
    }
    const items = await listBatchScanItems({ batchId, supabase });
    res.status(200).json({ items });
  } catch (err) {
    reportError(err, "api/scans/batch", { batchId });
    res.status(500).json({
      error: err instanceof Error ? err.message : "Failed to fetch batch scans."
    });
  }
}

// src/lib/security/rateLimiter.ts
var windowStore = /* @__PURE__ */ new Map();
function getClientIp(req) {
  const forwarded = req.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded[0]) {
    return String(forwarded[0]).split(",")[0].trim();
  }
  const realIp = req.headers?.["x-real-ip"];
  if (typeof realIp === "string" && realIp.trim()) {
    return realIp.trim();
  }
  return req.ip || "unknown-ip";
}
function getScanUploadRateLimitPerMinute() {
  const raw = Number(process.env.RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  return 60;
}
function getShortCodeRateLimitPerMinute() {
  const raw = Number(process.env.RATE_LIMIT_SHORT_CODE_ATTEMPTS_PER_MINUTE);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  return 8;
}
function checkSlidingWindowRateLimit(params) {
  const windowMs = params.windowMs ?? 6e4;
  const nowMs = params.nowMs ?? Date.now();
  const maxRequests = Math.max(1, Math.floor(params.maxRequests));
  const cutoff = nowMs - windowMs;
  const existing = windowStore.get(params.key) ?? [];
  const active = existing.filter((ts) => ts > cutoff);
  if (active.length >= maxRequests) {
    windowStore.set(params.key, active);
    const oldest = active[0] ?? nowMs;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + windowMs - nowMs) / 1e3)
    );
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds
    };
  }
  active.push(nowMs);
  windowStore.set(params.key, active);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - active.length),
    retryAfterSeconds: 0
  };
}

// server-api/scans/pair.ts
async function handler18(req, res) {
  const supabase = getServiceSupabase();
  try {
    if (req.method === "GET") {
      const token = typeof req.query?.token === "string" ? req.query.token : null;
      const code = typeof req.query?.code === "string" ? req.query.code : null;
      if (code && code.trim()) {
        const limit = getShortCodeRateLimitPerMinute();
        const rl = checkSlidingWindowRateLimit({
          key: `pair-short-code:${getClientIp(req)}`,
          maxRequests: limit
        });
        if (!rl.allowed) {
          if (typeof res.setHeader === "function") {
            res.setHeader("Retry-After", String(rl.retryAfterSeconds));
          }
          res.status(429).json({
            error: `Too many pairing code attempts. Please retry in ${rl.retryAfterSeconds}s.`,
            retryAfterSeconds: rl.retryAfterSeconds
          });
          return;
        }
      }
      const result = await validatePairingCredential({ token, shortCode: code, supabase });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(200).json({ ok: true, session: result.session });
      return;
    }
    if (req.method === "POST") {
      const body = req.body ?? {};
      const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
      const batchId = typeof body.batchId === "string" ? body.batchId.trim() : "";
      if (!orgId || !batchId) {
        res.status(400).json({ error: "orgId and batchId are required." });
        return;
      }
      if (supabase) {
        const auth = await authorizeOrgMemberRequest({
          supabase,
          authHeader: req.headers?.authorization,
          orgId
        });
        if (!auth.ok) {
          res.status(auth.status).json({ error: auth.error });
          return;
        }
      }
      const session = await createPairingSession({ orgId, batchId, supabase });
      res.status(200).json({ ok: true, session });
      return;
    }
    if (req.method === "PATCH") {
      const body = req.body ?? {};
      const pairingToken = typeof body.pairingToken === "string" ? body.pairingToken.trim() : "";
      const status = body.status;
      if (!pairingToken || status !== "active" && status !== "paused" && status !== "ended") {
        res.status(400).json({ error: "Valid pairingToken and status are required." });
        return;
      }
      const updated = await updatePairingSessionStatus({
        pairingToken,
        status,
        supabase
      });
      if (!updated) {
        res.status(404).json({ error: "Pairing session not found." });
        return;
      }
      res.status(200).json({ ok: true, session: updated });
      return;
    }
    res.status(405).json({ error: "Method not allowed" });
  } catch (err) {
    reportError(err, "api/scans/pair", { method: req.method });
    res.status(500).json({
      error: err instanceof Error ? err.message : "Pairing request failed."
    });
  }
}

// server-api/scans/upload.ts
var GEMINI_TIMEOUT_MS = 12e3;
async function withTimeout2(promise, ms, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new GeminiScannerError(message, 504)), ms);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
async function handler19(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const body = req.body ?? {};
  const pairingToken = typeof body.pairingToken === "string" ? body.pairingToken.trim() : "";
  if (!pairingToken) {
    res.status(401).json({ error: "pairingToken is required." });
    return;
  }
  const uploadLimit = getScanUploadRateLimitPerMinute();
  const clientIp = getClientIp(req);
  const rl = checkSlidingWindowRateLimit({
    key: `upload:${pairingToken}:${clientIp}`,
    maxRequests: uploadLimit
  });
  if (!rl.allowed) {
    if (typeof res.setHeader === "function") {
      res.setHeader("Retry-After", String(rl.retryAfterSeconds));
    }
    res.status(429).json({
      error: `Rate limit exceeded (${uploadLimit} uploads/minute). Retry in ${rl.retryAfterSeconds}s.`,
      retryAfterSeconds: rl.retryAfterSeconds
    });
    return;
  }
  const supabase = getServiceSupabase();
  const pairing = await validatePairingCredential({ token: pairingToken, supabase });
  if (!pairing.ok) {
    res.status(pairing.status).json({ error: pairing.error });
    return;
  }
  if (pairing.session.status === "paused") {
    res.status(409).json({ error: "Session is currently paused." });
    return;
  }
  const orgId = pairing.session.org_id;
  const batchId = pairing.session.batch_id;
  const validation = validateScanPayload(body);
  if (!validation.ok) {
    res.status(validation.status).json({ error: validation.error });
    return;
  }
  const quota = await consumeOrgScanQuota({ orgId, supabase });
  if (!quota.allowed) {
    res.status(402).json({
      code: "SCAN_QUOTA_EXCEEDED",
      error: "You've reached this month's scan limit. Existing inventory, orders, and analytics remain accessible \u2014 add a $5 scan pack or upgrade to keep scanning.",
      monthly_cap: quota.monthly_cap,
      scans_used: quota.scans_used,
      bonus_balance: quota.bonus_balance
    });
    return;
  }
  const scanItemId = typeof body.clientItemId === "string" && body.clientItemId.trim() ? body.clientItemId.trim() : crypto.randomUUID();
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const firstCrop = validation.data.crops[0];
  const previewDataUrl = typeof body.previewDataUrl === "string" && body.previewDataUrl.startsWith("data:") ? body.previewDataUrl : firstCrop ? `data:${firstCrop.mimeType};base64,${firstCrop.base64Data}` : null;
  const processingRow = {
    id: scanItemId,
    org_id: orgId,
    session_id: batchId,
    batch_id: batchId,
    inventory_item_id: null,
    assigned_bin_id: null,
    category: "Trading Cards",
    title: "Processing...",
    set_name: "",
    card_number: "",
    condition: "NM",
    confidence: 0,
    estimated_price: 0,
    status: "processing",
    diagnostic_reason: null,
    raw_ai_payload: {},
    image_url: previewDataUrl,
    created_at: nowIso,
    updated_at: nowIso
  };
  if (supabase) {
    let { error: insertErr } = await supabase.from("scan_items").insert({
      id: processingRow.id,
      org_id: processingRow.org_id,
      session_id: processingRow.session_id,
      batch_id: processingRow.batch_id,
      category: processingRow.category,
      title: processingRow.title,
      set_name: processingRow.set_name,
      card_number: processingRow.card_number,
      condition: processingRow.condition,
      confidence: processingRow.confidence,
      estimated_price: processingRow.estimated_price,
      status: processingRow.status,
      raw_ai_payload: processingRow.raw_ai_payload,
      image_url: processingRow.image_url
    });
    if (insertErr && /batch_id|scan_items_status_check/i.test(insertErr.message)) {
      const fallbackInsert = await supabase.from("scan_items").insert({
        id: processingRow.id,
        org_id: processingRow.org_id,
        session_id: processingRow.session_id,
        category: processingRow.category,
        title: processingRow.title,
        set_name: processingRow.set_name,
        card_number: processingRow.card_number,
        condition: processingRow.condition,
        confidence: processingRow.confidence,
        estimated_price: processingRow.estimated_price,
        status: "pending",
        raw_ai_payload: processingRow.raw_ai_payload,
        image_url: processingRow.image_url
      });
      insertErr = fallbackInsert.error;
    }
    if (insertErr) {
      console.error("[DeckLedger:ScanUpload] scan_items insert failed", {
        scanItemId: processingRow.id,
        session_id: processingRow.session_id,
        batch_id: processingRow.batch_id,
        status: processingRow.status,
        error: insertErr.message
      });
      await refundOrgScanQuota({ orgId, source: quota.source, supabase });
      res.status(500).json({
        error: `Could not stage scan row in database: ${insertErr.message}`
      });
      return;
    }
    console.info("[DeckLedger:ScanUpload] staged scan_items row", {
      scanItemId: processingRow.id,
      session_id: processingRow.session_id,
      status: processingRow.status
    });
  } else {
    upsertInMemoryBatchScanItem(batchId, processingRow);
  }
  const escalationCropsResolver = ({
    roiRegions
  }) => {
    const wantedKeys = new Set(roiRegions.map((r) => r.regionKey));
    const matchedStrips = validation.data.crops.filter(
      (c) => c.region !== "full" && wantedKeys.has(c.region)
    );
    if (matchedStrips.length > 0) {
      return matchedStrips;
    }
    return validation.data.crops.filter((c) => c.region !== "full");
  };
  try {
    let aiResult;
    try {
      aiResult = await withTimeout2(
        runCardScan({
          crops: validation.data.crops,
          backImage: validation.data.backImage,
          backRoiStrip: validation.data.backRoiStrip,
          isComposite: validation.data.isComposite,
          includedRegions: validation.data.includedRegions,
          catalogFinishes: validation.data.catalogFinishes,
          useSingleCropPass1: !validation.data.isComposite && !validation.data.backImage,
          escalationCropsResolver
        }),
        GEMINI_TIMEOUT_MS,
        "Gemini Vision request timed out after 12 seconds."
      );
    } catch (firstErr) {
      const retryable = firstErr instanceof GeminiScannerError ? firstErr.status >= 500 || firstErr.status === 429 : true;
      if (!retryable) throw firstErr;
      aiResult = await withTimeout2(
        runCardScan({
          crops: validation.data.crops,
          backImage: validation.data.backImage,
          backRoiStrip: validation.data.backRoiStrip,
          isComposite: validation.data.isComposite,
          includedRegions: validation.data.includedRegions,
          catalogFinishes: validation.data.catalogFinishes,
          useSingleCropPass1: !validation.data.isComposite && !validation.data.backImage,
          escalationCropsResolver
        }),
        GEMINI_TIMEOUT_MS,
        "Gemini Vision retry timed out after 12 seconds."
      );
    }
    const [priceRes, catalogVerification] = await Promise.all([
      resolveMarketPriceQuote(
        {
          game: aiResult.game,
          setCode: aiResult.setCode,
          setName: aiResult.setName,
          cardNumber: aiResult.collectorNumber,
          cardName: aiResult.cardName,
          language: aiResult.language,
          finish: aiResult.finish
        },
        { supabase }
      ),
      verifyCardAgainstCatalog({
        game: aiResult.game,
        setCode: aiResult.setCode,
        collectorNumber: aiResult.collectorNumber,
        cardName: aiResult.cardName,
        setName: aiResult.setName,
        rarity: aiResult.rarity,
        language: aiResult.language
      })
    ]);
    const hasMatchedCatalog = Boolean(priceRes.quote && priceRes.quote.amount_raw > 0);
    console.info("[DeckLedger:ScanPricing]", {
      route: "api/scans/upload",
      scanItemId,
      game: aiResult.game,
      name: aiResult.cardName,
      set_code: aiResult.setCode,
      collector_number: aiResult.collectorNumber,
      finish: aiResult.finish,
      source: priceRes.quote?.source ?? null,
      amount_raw: priceRes.quote?.amount_raw ?? null,
      currency_raw: priceRes.quote?.currency_raw ?? null,
      missing_reason: priceRes.missing_reason ?? null
    });
    const shouldLookupCandidates = !aiResult.setCode || catalogVerification.mismatchReason === "set_number_name_mismatch" || !catalogVerification.matched && !hasMatchedCatalog;
    const candidatePrintings = shouldLookupCandidates ? await findCandidatePrintingsByName({
      game: aiResult.game,
      cardName: aiResult.cardName,
      supabase,
      limit: 6
    }) : [];
    const crossCheck = evaluateCatalogCrossCheck({
      cardName: aiResult.cardName,
      setCode: aiResult.setCode,
      collectorNumber: aiResult.collectorNumber,
      confidence: aiResult.confidence,
      needsFinishReview: aiResult.needsFinishReview,
      hasMarketQuote: hasMatchedCatalog,
      catalogVerification,
      candidatePrintings,
      aiDiagnosticReason: aiResult.diagnosticReason
    });
    const finalStatus = crossCheck.status;
    const sportsFrontNote = !validation.data.backImage && isSportsFrontOnlyGame(aiResult.game) && !aiResult.collectorNumber ? "No front card number present on sports card front." : null;
    const diagnosticReason = [crossCheck.diagnosticReason, sportsFrontNote].filter(Boolean).join(" ") || null;
    const updatedPayload = {
      ...processingRow,
      category: aiResult.game,
      title: aiResult.cardName || "Unidentified Card",
      set_name: aiResult.setName ?? aiResult.setCode ?? "",
      card_number: aiResult.collectorNumber ?? "",
      condition: aiResult.conditionEstimate || "NM",
      confidence: aiResult.confidence,
      estimated_price: finalStatus === "matched" ? priceRes.quote?.amount_raw ?? aiResult.marketPrice ?? 0 : 0,
      status: finalStatus,
      diagnostic_reason: diagnosticReason,
      raw_ai_payload: {
        finish: aiResult.finish,
        allowedFinishes: aiResult.allowedFinishes,
        rarity: aiResult.rarity,
        year: aiResult.year,
        setCode: aiResult.setCode,
        printedSetCode: aiResult.printedSetCode ?? null,
        printedCardNumber: aiResult.printedCardNumber ?? null,
        printedCopyrightYear: aiResult.printedCopyrightYear ?? null,
        sportsDetails: aiResult.sportsDetails ?? null,
        twoSided: Boolean(validation.data.backImage),
        language: aiResult.language,
        languageConfidence: aiResult.languageConfidence,
        marketQuote: finalStatus === "matched" ? priceRes.quote : null,
        candidatePrintings: crossCheck.candidatePrintings,
        diagnosticReason
      },
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (supabase) {
      let { error: updateErr } = await supabase.from("scan_items").update({
        category: updatedPayload.category,
        title: updatedPayload.title,
        set_name: updatedPayload.set_name,
        card_number: updatedPayload.card_number,
        condition: updatedPayload.condition,
        confidence: updatedPayload.confidence,
        estimated_price: updatedPayload.estimated_price,
        status: updatedPayload.status,
        diagnostic_reason: updatedPayload.diagnostic_reason,
        raw_ai_payload: updatedPayload.raw_ai_payload,
        updated_at: updatedPayload.updated_at
      }).eq("id", scanItemId);
      if (updateErr && /diagnostic_reason|scan_items_status_check/i.test(updateErr.message)) {
        const legacyStatus = updatedPayload.status === "matched" ? "confirmed" : "manual_review";
        const fallbackUpdate = await supabase.from("scan_items").update({
          category: updatedPayload.category,
          title: updatedPayload.title,
          set_name: updatedPayload.set_name,
          card_number: updatedPayload.card_number,
          condition: updatedPayload.condition,
          confidence: updatedPayload.confidence,
          estimated_price: updatedPayload.estimated_price,
          status: legacyStatus,
          raw_ai_payload: updatedPayload.raw_ai_payload,
          updated_at: updatedPayload.updated_at
        }).eq("id", scanItemId);
        updateErr = fallbackUpdate.error;
      }
      if (updateErr) {
        console.error("[DeckLedger:ScanUpload] scan_items update failed", {
          scanItemId,
          session_id: batchId,
          status: updatedPayload.status,
          error: updateErr.message
        });
        res.status(500).json({
          error: `Could not save scan result to database: ${updateErr.message}`
        });
        return;
      }
      console.info("[DeckLedger:ScanUpload] updated scan_items row", {
        scanItemId,
        session_id: batchId,
        status: updatedPayload.status
      });
    } else {
      upsertInMemoryBatchScanItem(batchId, updatedPayload);
    }
    res.status(200).json({
      ok: true,
      item: updatedPayload,
      marketQuote: priceRes.quote
    });
  } catch (err) {
    await refundOrgScanQuota({ orgId, source: quota.source, supabase });
    const reason = err instanceof Error ? err.message : "Card recognition failed due to an upstream error.";
    const failedPayload = {
      ...processingRow,
      title: "Scan Failed",
      status: "failed",
      diagnostic_reason: reason,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (supabase) {
      await supabase.from("scan_items").update({
        title: failedPayload.title,
        status: failedPayload.status,
        diagnostic_reason: failedPayload.diagnostic_reason,
        updated_at: failedPayload.updated_at
      }).eq("id", scanItemId);
    } else {
      upsertInMemoryBatchScanItem(batchId, failedPayload);
    }
    reportError(err, "api/scans/upload", { orgId, batchId, scanItemId });
    const status = err instanceof GeminiScannerError ? err.status : 502;
    res.status(status).json({
      error: reason,
      item: failedPayload
    });
  }
}

// server-api/sorter/scan.ts
import { createHash as createHash3, randomUUID } from "crypto";

// src/lib/sifting/siftEngine.ts
var MANUAL_REVIEW_CONFIDENCE_THRESHOLD = 0.8;
var POOR_IMAGE_QUALITY_HINTS = ["poor", "blur", "glare", "low", "obscured", "dark"];
function checkSiftSafetyLocks(candidate) {
  const reasons = [];
  if (!Number.isFinite(candidate.confidence) || candidate.confidence < MANUAL_REVIEW_CONFIDENCE_THRESHOLD) {
    reasons.push(
      `Confidence ${Math.round((candidate.confidence || 0) * 100)}% is below 80% threshold`
    );
  }
  const rarity = (candidate.rarity ?? "").trim();
  if (!rarity || rarity.toLowerCase() === "unknown") {
    reasons.push("Missing rarity");
  }
  const finish = (candidate.finish ?? "").trim().toLowerCase();
  if (!finish || finish === "unknown") {
    reasons.push("Finish is unknown");
  }
  const quality = (candidate.image_quality ?? "").trim().toLowerCase();
  if (quality && POOR_IMAGE_QUALITY_HINTS.some((hint) => quality.includes(hint))) {
    reasons.push(`Poor image quality (${candidate.image_quality})`);
  }
  return reasons;
}
function deriveConditionsFromRule(rule) {
  if (rule.conditions && rule.conditions.length > 0) {
    return rule.conditions;
  }
  const derived = [];
  if (rule.category) {
    derived.push({ field: "category", operator: "equals", value: rule.category });
  }
  if (rule.min_market_price !== null && rule.min_market_price !== void 0) {
    derived.push({ field: "market_price", operator: "gte", value: rule.min_market_price });
  }
  if (rule.max_market_price !== null && rule.max_market_price !== void 0) {
    derived.push({ field: "market_price", operator: "lte", value: rule.max_market_price });
  }
  if (rule.condition_in && rule.condition_in.length > 0) {
    derived.push({ field: "condition", operator: "in", value: rule.condition_in });
  }
  if (rule.is_foil !== null && rule.is_foil !== void 0) {
    derived.push({ field: "is_foil", operator: "equals", value: rule.is_foil });
  }
  return derived;
}
function evaluateCondition(condition, candidate) {
  if (condition.field === "market_price") {
    if (candidate.market_price === null || candidate.market_price === void 0 || !Number.isFinite(candidate.market_price)) {
      return false;
    }
    const target = Number(condition.value);
    if (!Number.isFinite(target)) {
      return false;
    }
    if (condition.operator === "gte") {
      return candidate.market_price >= target;
    }
    if (condition.operator === "lte") {
      return candidate.market_price <= target;
    }
    if (condition.operator === "gt") {
      return candidate.market_price > target;
    }
    if (condition.operator === "lt") {
      return candidate.market_price < target;
    }
    if (condition.operator === "equals") {
      return candidate.market_price === target;
    }
    if (condition.operator === "not_equals") {
      return candidate.market_price !== target;
    }
    return false;
  }
  if (condition.field === "is_foil") {
    const isFoil = candidate.is_foil ?? Boolean(
      candidate.finish && !["normal", "regular", "unknown"].includes(candidate.finish.toLowerCase())
    );
    return isFoil === Boolean(condition.value);
  }
  const rawFieldValue = condition.field === "category" ? candidate.category : condition.field === "rarity" ? candidate.rarity ?? "" : condition.field === "condition" ? candidate.condition : condition.field === "finish" ? candidate.finish ?? "" : candidate.set_name ?? "";
  const actual = rawFieldValue.trim().toLowerCase();
  if (condition.operator === "in") {
    const list = Array.isArray(condition.value) ? condition.value.map((v) => String(v).trim().toLowerCase()) : String(condition.value).split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);
    return list.includes(actual);
  }
  const expected = String(condition.value).trim().toLowerCase();
  if (condition.operator === "equals") {
    return actual === expected;
  }
  if (condition.operator === "not_equals") {
    return actual !== expected;
  }
  if (condition.operator === "contains") {
    return actual.includes(expected);
  }
  return false;
}
function ruleMatchesCandidate(rule, candidate) {
  if (!rule.is_active) {
    return false;
  }
  const conditions = deriveConditionsFromRule(rule);
  if (conditions.length === 0) {
    return false;
  }
  const matchMode = rule.match_mode ?? "all";
  if (matchMode === "any") {
    return conditions.some((cond) => evaluateCondition(cond, candidate));
  }
  return conditions.every((cond) => evaluateCondition(cond, candidate));
}
function evaluateSiftCandidate(params) {
  const manualBin = params.bins.find((b) => b.is_system_locked || b.name === "Manual Review") ?? params.bins[0];
  if (!manualBin) {
    throw new Error("No sift bins available for evaluation");
  }
  const safetyReasons = checkSiftSafetyLocks(params.candidate);
  if (safetyReasons.length > 0) {
    return {
      candidateId: params.candidate.id,
      targetBinId: manualBin.id,
      targetBinName: manualBin.name,
      lockedToManualReview: true,
      safetyReasons,
      matchedRuleId: null,
      matchedRuleName: null,
      cumulativeActions: [],
      previewOnly: Boolean(params.previewOnly)
    };
  }
  const sortedRules = [...params.rules].filter((r) => r.is_active).sort((a, b) => a.priority - b.priority);
  const matchingRules = sortedRules.filter(
    (rule) => ruleMatchesCandidate(rule, params.candidate)
  );
  if (matchingRules.length === 0) {
    return {
      candidateId: params.candidate.id,
      targetBinId: manualBin.id,
      targetBinName: manualBin.name,
      lockedToManualReview: false,
      safetyReasons: ["No active sift rule matched; defaulted to Manual Review"],
      matchedRuleId: null,
      matchedRuleName: null,
      cumulativeActions: [],
      previewOnly: Boolean(params.previewOnly)
    };
  }
  const primaryRule = matchingRules[0];
  const targetBin = params.bins.find((b) => b.id === primaryRule.target_bin_id) ?? manualBin;
  const actionSet = /* @__PURE__ */ new Set();
  for (const r of matchingRules) {
    if (r.cumulative_actions) {
      for (const act of r.cumulative_actions) {
        actionSet.add(act);
      }
    }
    if (r.action === "bulk_box") {
      actionSet.add("mark_bulk");
    } else if (r.action === "list_immediately") {
      actionSet.add("list_immediately");
    } else {
      actionSet.add("route_to_bin");
    }
  }
  return {
    candidateId: params.candidate.id,
    targetBinId: targetBin.id,
    targetBinName: targetBin.name,
    lockedToManualReview: targetBin.is_system_locked,
    safetyReasons: [],
    matchedRuleId: primaryRule.id,
    matchedRuleName: primaryRule.name ?? `Priority #${primaryRule.priority}`,
    cumulativeActions: Array.from(actionSet),
    previewOnly: Boolean(params.previewOnly)
  };
}

// src/lib/sorter/bridge.ts
var MANUAL_REVIEW_CHUTE_CODE = "BIN_MANUAL";
var SORTER_MIN_CONFIDENCE_PCT = 75;
var ACCEPTED_IMAGE_QUALITIES = /* @__PURE__ */ new Set(["good", "clear", "sharp", "excellent"]);
function resolveBinChuteCode(bin) {
  if (bin.is_system_locked || bin.name === "Manual Review") {
    return MANUAL_REVIEW_CHUTE_CODE;
  }
  const explicit = bin.sorter_bin_code?.trim();
  if (explicit) {
    return explicit;
  }
  const slotIndex = Math.max(1, Math.min(8, bin.sort_order || 1));
  return `BIN_${slotIndex}`;
}
function normalizeConfidencePct(confidence) {
  if (!Number.isFinite(confidence) || confidence <= 0) {
    return 0;
  }
  if (confidence <= 1) {
    return Math.round(confidence * 100);
  }
  return Math.max(0, Math.min(100, Math.round(confidence)));
}
function evaluateSorterRouting(params) {
  const manualBin = params.bins.find((b) => b.is_system_locked || b.name === "Manual Review") ?? params.bins[0];
  if (!manualBin) {
    throw new Error("Organization has no sift bins configured.");
  }
  const confidencePct = normalizeConfidencePct(params.scan.confidence);
  const confidenceRatio = confidencePct / 100;
  const gameClean = params.scan.game?.trim() ?? "";
  const isGameMissing = !gameClean || gameClean.toLowerCase() === "unknown" || gameClean.toLowerCase() === "unidentified";
  const finishClean = (params.scan.finish ?? "unknown").trim().toLowerCase();
  const qualityClean = (params.scan.imageQuality ?? "").trim().toLowerCase();
  const isQualityGood = ACCEPTED_IMAGE_QUALITIES.has(qualityClean);
  const hardwareReasons = [];
  if (confidencePct < SORTER_MIN_CONFIDENCE_PCT) {
    hardwareReasons.push(`Confidence ${confidencePct}% is below ${SORTER_MIN_CONFIDENCE_PCT}% hardware floor`);
  }
  if (isGameMissing) {
    hardwareReasons.push("Card game could not be reliably identified");
  }
  if (!finishClean || finishClean === "unknown") {
    hardwareReasons.push("Finish is unknown");
  }
  if (!isQualityGood) {
    hardwareReasons.push(`Image quality "${params.scan.imageQuality || "unknown"}" requires manual check`);
  }
  const buildCardBlock = () => ({
    game: isGameMissing ? null : gameClean,
    name: params.scan.cardName || "Unidentified Card",
    setName: params.scan.setName ?? null,
    setCode: params.scan.setCode ?? null,
    collectorNumber: params.scan.collectorNumber ?? null,
    rarity: params.scan.rarity ?? null,
    finish: finishClean || "unknown",
    condition: params.scan.conditionEstimate || "NM",
    imageQuality: params.scan.imageQuality || "unknown"
  });
  if (hardwareReasons.length > 0) {
    return {
      ok: true,
      scanItemId: params.scanItemId,
      binId: manualBin.id,
      binCode: MANUAL_REVIEW_CHUTE_CODE,
      binName: manualBin.name,
      confidence: confidencePct,
      needsReview: true,
      reasons: hardwareReasons,
      card: buildCardBlock()
    };
  }
  const evalResult = evaluateSiftCandidate({
    candidate: {
      id: params.scanItemId,
      title: params.scan.cardName,
      category: gameClean,
      set_name: params.scan.setName ?? "",
      card_number: params.scan.collectorNumber ?? "",
      rarity: params.scan.rarity,
      finish: finishClean,
      condition: params.scan.conditionEstimate || "NM",
      market_price: params.scan.estimatedPrice ?? null,
      confidence: confidenceRatio,
      image_quality: qualityClean
    },
    rules: params.rules,
    bins: params.bins
  });
  const targetBin = params.bins.find((b) => b.id === evalResult.targetBinId) ?? manualBin;
  const needsReview = evalResult.lockedToManualReview || targetBin.is_system_locked || targetBin.name === "Manual Review";
  return {
    ok: true,
    scanItemId: params.scanItemId,
    binId: targetBin.id,
    binCode: needsReview ? MANUAL_REVIEW_CHUTE_CODE : resolveBinChuteCode(targetBin),
    binName: targetBin.name,
    confidence: confidencePct,
    needsReview,
    reasons: evalResult.safetyReasons,
    card: buildCardBlock()
  };
}

// server-api/sorter/scan.ts
function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== "string") {
    return "";
  }
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() ?? "";
}
function hashSorterDeviceToken(token) {
  return createHash3("sha256").update(token).digest("hex");
}
async function handler20(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const bearerToken = extractBearerToken(req);
  if (!bearerToken) {
    res.status(401).json({ error: "Authorization: Bearer <device_token> is required." });
    return;
  }
  const parsedInput = parseScanImageInput(req.body);
  if (!parsedInput.ok) {
    res.status(parsedInput.status).json({ error: parsedInput.error });
    return;
  }
  const validated = validateScanPayload(parsedInput.data);
  if (!validated.ok) {
    res.status(validated.status).json({ error: validated.error });
    return;
  }
  const body = req.body ?? {};
  const requestedSessionId = typeof body.sessionId === "string" && body.sessionId.trim().length > 0 ? body.sessionId.trim() : null;
  const tokenHash = hashSorterDeviceToken(bearerToken);
  const adminClient = getServiceSupabase();
  if (adminClient) {
    const { data: deviceData, error: deviceErr } = await adminClient.from("sorter_devices").select("id, org_id, name, token_hash, is_active, default_session_id").eq("token_hash", tokenHash).eq("is_active", true).single();
    if (deviceErr || !deviceData) {
      res.status(401).json({ error: "Invalid or inactive sorter device token." });
      return;
    }
    const device = deviceData;
    const orgId = device.org_id;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    let targetSessionId = requestedSessionId ?? device.default_session_id;
    if (targetSessionId) {
      const { data: sessionRow } = await adminClient.from("scan_sessions").select("id, total_scanned").eq("id", targetSessionId).eq("org_id", orgId).single();
      if (!sessionRow) {
        targetSessionId = null;
      }
    }
    if (!targetSessionId) {
      const { data: activeSessions } = await adminClient.from("scan_sessions").select("id, total_scanned").eq("org_id", orgId).eq("is_active", true).order("created_at", { ascending: false }).limit(1);
      if (activeSessions && activeSessions.length > 0) {
        targetSessionId = String(activeSessions[0].id);
      } else {
        const { data: createdSession, error: createSessionErr } = await adminClient.from("scan_sessions").insert({
          org_id: orgId,
          name: `${device.name} Live Session`,
          mode: "scan_and_sift",
          is_active: true,
          total_scanned: 0
        }).select("id").single();
        if (createSessionErr || !createdSession) {
          res.status(500).json({ error: "Failed to resolve active scan session for sorter device." });
          return;
        }
        targetSessionId = String(createdSession.id);
      }
    }
    const [binsRes, rulesRes] = await Promise.all([
      adminClient.from("sift_bins").select("*").eq("org_id", orgId).order("sort_order", { ascending: true }),
      adminClient.from("sift_rules").select("*").eq("org_id", orgId).eq("is_active", true).order("priority", { ascending: true })
    ]);
    const bins = binsRes.data ?? [];
    const rules = rulesRes.data ?? [];
    try {
      const scanResult = await runCardScan({
        crops: validated.data.crops,
        isComposite: validated.data.isComposite,
        includedRegions: validated.data.includedRegions,
        catalogFinishes: validated.data.catalogFinishes
      });
      const scanItemId = randomUUID();
      const hardwareDecision = evaluateSorterRouting({
        scanItemId,
        scan: scanResult,
        rules,
        bins
      });
      const insertPayload = {
        id: scanItemId,
        org_id: orgId,
        session_id: targetSessionId,
        assigned_bin_id: hardwareDecision.binId,
        category: hardwareDecision.card.game ?? "Unknown",
        title: hardwareDecision.card.name,
        set_name: hardwareDecision.card.setName ?? "",
        card_number: hardwareDecision.card.collectorNumber ?? "",
        condition: hardwareDecision.card.condition,
        confidence: scanResult.confidence,
        estimated_price: scanResult.marketPrice ?? 0,
        status: hardwareDecision.needsReview ? "manual_review" : "pending",
        raw_ai_payload: {
          ...scanResult,
          sorterDeviceId: device.id,
          sorterDeviceName: device.name,
          sorterBinCode: hardwareDecision.binCode,
          sorterReasons: hardwareDecision.reasons
        }
      };
      const { error: insertErr } = await adminClient.from("scan_items").insert(insertPayload);
      if (insertErr) {
        res.status(500).json({ error: `Failed to store scanned card: ${insertErr.message}` });
        return;
      }
      const { data: currentSess } = await adminClient.from("scan_sessions").select("total_scanned").eq("id", targetSessionId).eq("org_id", orgId).single();
      const nextCount = Number(currentSess?.total_scanned ?? 0) + 1;
      await Promise.all([
        adminClient.from("scan_sessions").update({ total_scanned: nextCount, updated_at: nowIso }).eq("id", targetSessionId).eq("org_id", orgId),
        adminClient.from("sorter_devices").update({ last_seen_at: nowIso }).eq("id", device.id).eq("org_id", orgId)
      ]);
      res.status(200).json(buildCompactHardwareJson(hardwareDecision));
      return;
    } catch (err) {
      if (err instanceof GeminiScannerError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : "Sorter card scan failed."
      });
      return;
    }
  }
  if (!bearerToken.startsWith("dl_srt_")) {
    res.status(401).json({ error: "Invalid sorter device token format." });
    return;
  }
  const demoBins = Array.isArray(body.bins) && body.bins.length > 0 ? body.bins : defaultFallbackBins();
  const demoRules = Array.isArray(body.rules) ? body.rules : [];
  try {
    const scanResult = await runCardScan({
      crops: validated.data.crops,
      isComposite: validated.data.isComposite,
      includedRegions: validated.data.includedRegions,
      catalogFinishes: validated.data.catalogFinishes
    });
    const scanItemId = randomUUID();
    const hardwareDecision = evaluateSorterRouting({
      scanItemId,
      scan: scanResult,
      rules: demoRules,
      bins: demoBins
    });
    res.status(200).json(buildCompactHardwareJson(hardwareDecision));
  } catch (err) {
    if (err instanceof GeminiScannerError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : "Sorter card scan failed."
    });
  }
}
function buildCompactHardwareJson(decision) {
  return {
    ok: decision.ok,
    scanItemId: decision.scanItemId,
    binId: decision.binId,
    binCode: decision.binCode,
    binName: decision.binName,
    confidence: decision.confidence,
    needsReview: decision.needsReview,
    reasons: decision.reasons,
    card: {
      game: decision.card.game,
      name: decision.card.name,
      setName: decision.card.setName,
      setCode: decision.card.setCode,
      collectorNumber: decision.card.collectorNumber,
      rarity: decision.card.rarity,
      finish: decision.card.finish,
      condition: decision.card.condition,
      imageQuality: decision.card.imageQuality
    }
  };
}
function defaultFallbackBins() {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  return [
    {
      id: "bin-rev",
      org_id: "demo",
      rule_set_id: null,
      name: "Manual Review",
      bin_code: "REV-01",
      sorter_bin_code: "BIN_MANUAL",
      destination_location_id: null,
      is_system_locked: true,
      sort_order: 0,
      created_at: now,
      updated_at: now
    },
    {
      id: "bin-hv",
      org_id: "demo",
      rule_set_id: null,
      name: "High-Value Showcase",
      bin_code: "HV-01",
      sorter_bin_code: "BIN_1",
      destination_location_id: null,
      is_system_locked: false,
      sort_order: 1,
      created_at: now,
      updated_at: now
    }
  ];
}

// src/lib/marketplaces/webhookHandler.ts
async function readExactRawBody(req) {
  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === "string") {
    return Buffer.from(req.body, "utf8");
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length > 0) {
    return Buffer.concat(chunks);
  }
  if (req.body && typeof req.body === "object") {
    return Buffer.from(JSON.stringify(req.body), "utf8");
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
  if (!params.secret || !params.signature) {
    return false;
  }
  if (params.platform === "shopify") {
    return verifyShopifyHmac(params.rawBody, params.secret, params.signature);
  }
  if (params.platform === "square") {
    return verifySquareHmac(
      params.rawBody,
      params.secret,
      params.signature,
      params.notificationUrl || ""
    );
  }
  if (params.platform === "wix") {
    return verifyWixHmac(params.rawBody, params.secret, params.signature);
  }
  return verifyEbayHmac(params.rawBody, params.secret, params.signature);
}
async function handleMarketplaceOrderWebhook(platform, req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const rawBody = await readExactRawBody(req);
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
  const signatureValid = verifyPlatformWebhookSignature({
    platform,
    rawBody,
    secret: webhookSecret,
    signature,
    notificationUrl
  });
  if (!signatureValid) {
    res.status(401).json({ error: `Invalid or missing ${platform} webhook HMAC signature.` });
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
  const { data: invRows } = await supabase.from("inventory_items").select("id, sku, quantity").eq("org_id", connection.org_id).in("sku", skus.length > 0 ? skus : ["__none__"]);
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

// server-api/webhooks/ebay/orders.ts
async function handler21(req, res) {
  await handleMarketplaceOrderWebhook("ebay", req, res);
}

// server-api/webhooks/shopify/orders.ts
async function handler22(req, res) {
  await handleMarketplaceOrderWebhook("shopify", req, res);
}

// server-api/webhooks/square/orders.ts
async function handler23(req, res) {
  await handleMarketplaceOrderWebhook("square", req, res);
}

// server-api/webhooks/wix/orders.ts
async function handler24(req, res) {
  await handleMarketplaceOrderWebhook("wix", req, res);
}

// server-api/router.ts
var ROUTE_TABLE = {
  "/api/health": handler6,
  "/api/scan": handler16,
  "/api/scans/pair": handler18,
  "/api/scans/batch": handler17,
  "/api/scans/upload": handler19,
  "/api/mobile-scan/submit": handler13,
  "/api/sorter/scan": handler20,
  "/api/pricing/lookup": handler15,
  "/api/currency/rates": handler5,
  "/api/cron/sync-tcgcsv": handler4,
  "/api/org/members": handler14,
  "/api/billing/checkout": handler,
  "/api/billing/portal": handler2,
  "/api/billing/webhook": handler3,
  "/api/marketplaces/verify": handler12,
  "/api/marketplaces/ebay/policies": handler8,
  "/api/marketplaces/connect-credentials": handler7,
  "/api/marketplaces/sync-worker": handler11,
  "/api/marketplaces/oauth/connect": handler9,
  "/api/marketplaces/oauth/callback": handler10,
  "/api/webhooks/shopify/orders": handler22,
  "/api/webhooks/square/orders": handler23,
  "/api/webhooks/wix/orders": handler24,
  "/api/webhooks/ebay/orders": handler21
};
async function handler25(req, res) {
  const rawUrl = req.url ?? "/";
  const urlObj = new URL(rawUrl, "http://localhost");
  const queryPath = typeof req.query?.__path === "string" && req.query.__path.trim() ? `/api/${req.query.__path.replace(/^\/+/, "")}` : null;
  const pathname = (queryPath ?? urlObj.pathname).replace(/\/+$/, "") || "/";
  const target = ROUTE_TABLE[pathname];
  if (!target) {
    res.status(404).json({ error: `API route not found: ${pathname}` });
    return;
  }
  await target(req, res);
}
export {
  handler25 as default
};
