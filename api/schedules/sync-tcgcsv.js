// server-api/schedules/sync-tcgcsv.ts
import { handleSchedule } from "@vercel/schedules";
import { config as loadDotenv } from "dotenv";

// src/lib/catalog/fxSync.ts
import { createClient } from "@supabase/supabase-js";
var TARGET_CURRENCIES = ["CAD", "EUR", "GBP"];
async function fetchFromFrankfurter(fetchImpl) {
  const res = await fetchImpl(
    `https://api.frankfurter.app/latest?from=USD&to=${TARGET_CURRENCIES.join(",")}`,
    { headers: { Accept: "application/json" } }
  );
  if (!res.ok) {
    throw new Error(`Frankfurter HTTP ${res.status}`);
  }
  const json = await res.json();
  const rates = {};
  for (const code of TARGET_CURRENCIES) {
    const val = Number(json.rates?.[code]);
    if (Number.isFinite(val) && val > 0) {
      rates[code] = Number(val.toFixed(6));
    }
  }
  if (!rates.CAD || !rates.EUR) {
    throw new Error("Frankfurter response missing CAD/EUR rates");
  }
  return { source: "frankfurter", rates };
}
async function fetchFromOpenErApi(fetchImpl) {
  const res = await fetchImpl("https://open.er-api.com/v6/latest/USD", {
    headers: { Accept: "application/json" }
  });
  if (!res.ok) {
    throw new Error(`open.er-api HTTP ${res.status}`);
  }
  const json = await res.json();
  const rates = {};
  for (const code of TARGET_CURRENCIES) {
    const val = Number(json.rates?.[code]);
    if (Number.isFinite(val) && val > 0) {
      rates[code] = Number(val.toFixed(6));
    }
  }
  if (!rates.CAD || !rates.EUR) {
    throw new Error("open.er-api response missing CAD/EUR rates");
  }
  return { source: "open.er-api", rates };
}
async function syncDailyFxRates(options) {
  const fetchImpl = options?.fetchImpl ?? fetch;
  let fetched;
  try {
    fetched = await fetchFromFrankfurter(fetchImpl);
  } catch {
    fetched = await fetchFromOpenErApi(fetchImpl);
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const rows = Object.entries(fetched.rates).map(([target, rate]) => ({
    base_currency: "USD",
    target_currency: target,
    rate,
    source: fetched.source,
    updated_at: nowIso
  }));
  if (!options?.dryRun) {
    const supabaseUrl = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim();
    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error(
        "SUPABASE_URL/VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/SUPABASE_SECRET_KEY are required to upsert fx_rates."
      );
    }
    const client = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { error } = await client.from("fx_rates").upsert(rows, { onConflict: "base_currency,target_currency" });
    if (error) {
      throw new Error(`Failed to upsert fx_rates: ${error.message}`);
    }
  }
  return {
    source: fetched.source,
    rates: fetched.rates,
    rowsUpserted: options?.dryRun ? 0 : rows.length
  };
}

// src/lib/catalog/tcgcsvSync.ts
import { createClient as createClient2 } from "@supabase/supabase-js";

// src/lib/scanning/unionarenaReferences.ts
var RARITY_WORD_MAP = [
  [/\bPCSR\b/i, "PcSR"],
  [/\bPCR\b/i, "PcR"],
  [/\bPCC\b/i, "PcC"],
  [/\bACTION\s*POINT\b|\bAP\b/i, "AP"],
  [/\bUNION\s*RARE\b|\bUR\b/i, "UR"],
  [/\bSUPER\s*RARE\b|\bSR\b/i, "SR"],
  [/\bSPECIAL\b|\bSP\b/i, "SP"],
  [/\bUNCOMMON\b|\bU\b/i, "U"],
  [/\bCOMMON\b|\bC\b/i, "C"],
  [/\bRARE\b|\bR\b/i, "R"]
];
function normalizeUnionArenaRarity(rawRarity, productName) {
  const combined = `${rawRarity ?? ""} ${productName ?? ""}`.trim();
  if (!combined) {
    return { baseRarity: null, parallelStars: 0, canonicalRarity: null };
  }
  let parallelStars = 0;
  const starRun = combined.match(/([*★]{1,3})/);
  if (starRun) {
    const count = Math.min(3, starRun[1].length);
    parallelStars = count;
  } else if (/\bparallel\b|\balt(?:ernate)?\s*art\b/i.test(combined)) {
    parallelStars = 1;
  }
  let baseRarity = null;
  const raritySource = (rawRarity ?? "").trim();
  for (const [pattern, canonical] of RARITY_WORD_MAP) {
    if (raritySource && pattern.test(raritySource.replace(/[*★]+/g, " "))) {
      baseRarity = canonical;
      break;
    }
  }
  if (!baseRarity) {
    for (const [pattern, canonical] of RARITY_WORD_MAP) {
      if (pattern.test(combined.replace(/[*★]+/g, " "))) {
        baseRarity = canonical;
        break;
      }
    }
  }
  const starsSuffix = parallelStars > 0 ? "*".repeat(parallelStars) : "";
  const canonicalRarity = baseRarity ? `${baseRarity}${starsSuffix}` : null;
  return {
    baseRarity,
    parallelStars,
    canonicalRarity
  };
}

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
  {
    categoryId: 81,
    game: "Union Arena",
    matchNames: ["union arena", "union arena tcg"],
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
  },
  {
    categoryId: 80,
    game: "Dragon Ball Super",
    matchNames: ["dragon ball super", "dragon ball super: fusion world", "fusion world"],
    enabledByDefault: false
  },
  {
    categoryId: 85,
    game: "Pok\xE9mon Japan",
    matchNames: ["pokemon japan", "pok\xE9mon japan"],
    enabledByDefault: false
  },
  {
    categoryId: 86,
    game: "Gundam",
    matchNames: ["gundam", "gundam card game"],
    enabledByDefault: false
  },
  {
    categoryId: 89,
    game: "Riftbound",
    matchNames: ["riftbound"],
    enabledByDefault: false
  },
  {
    categoryId: 93,
    game: "Naruto",
    matchNames: ["naruto"],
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
    const isUnionArena = game.toLowerCase().includes("union arena") || categoryId === 81;
    const normalizedRarity = isUnionArena ? normalizeUnionArenaRarity(ext.rarity, product.name).canonicalRarity ?? ext.rarity : ext.rarity;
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
        rarity: normalizedRarity,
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
        rarity: normalizedRarity,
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
  const supabaseUrl = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim();
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) are required on the server to write card_catalog_cache (or run with --dry-run)."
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

// server-api/schedules/sync-tcgcsv.ts
if (!process.env.SUPABASE_URL && !process.env.VITE_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY && !process.env.SUPABASE_SECRET_KEY) {
  loadDotenv({ path: ".env.local" });
  loadDotenv();
}
var ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS = [
  1,
  2,
  3,
  62,
  63,
  68,
  71,
  79,
  80,
  81,
  85,
  86,
  89,
  93
];
var completedExecutionIds = /* @__PURE__ */ new Set();
var activeRunPromise = null;
function resetScheduleSyncStateForTest() {
  completedExecutionIds.clear();
  activeRunPromise = null;
}
async function executeScheduledTcgcsvSync(params) {
  const startedAt = Date.now();
  if (completedExecutionIds.has(params.executionId)) {
    console.info("[DeckLedger:ScheduleSync] Skipping duplicate execution", {
      executionId: params.executionId,
      name: params.name
    });
    return { skipped: true, reason: "duplicate_execution_id", durationMs: 0 };
  }
  if (activeRunPromise) {
    console.info("[DeckLedger:ScheduleSync] Skipping overlapping run", {
      executionId: params.executionId,
      name: params.name
    });
    return { skipped: true, reason: "overlap_in_progress", durationMs: 0 };
  }
  const hasSupabaseUrl = Boolean(
    process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim()
  );
  const hasServiceKey = Boolean(
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim()
  );
  console.info("[sync-tcgcsv] env check", {
    executionId: params.executionId,
    name: params.name,
    hasSupabaseUrl,
    hasServiceKey
  });
  if (!hasSupabaseUrl || !hasServiceKey) {
    const envErr = new Error(
      "[sync-tcgcsv] env check failed: missing SUPABASE_URL/VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY/SUPABASE_SECRET_KEY"
    );
    console.error("[sync-tcgcsv] env check", {
      executionId: params.executionId,
      error: envErr.message
    });
    throw envErr;
  }
  const runWork = async () => {
    const batchSize = 3;
    const summary = {
      dryRun: false,
      categoriesSynced: 0,
      groupsFetched: 0,
      emptyGroupsSkipped: 0,
      sealedProductsSkipped: 0,
      productsProcessed: 0,
      rowsPrepared: 0,
      rowsUpserted: 0,
      errors: [],
      elapsedMs: 0,
      categoryReports: []
    };
    for (let i = 0; i < ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS.length; i += batchSize) {
      const batch = ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS.slice(i, i + batchSize);
      for (const categoryId of batch) {
        const categoryStartMs = Date.now();
        try {
          const catSummary = await runTcgcsvSync({
            categoryIds: [categoryId],
            concurrency: 3
          });
          summary.categoriesSynced += catSummary.categoriesSynced;
          summary.groupsFetched += catSummary.groupsFetched;
          summary.emptyGroupsSkipped += catSummary.emptyGroupsSkipped;
          summary.sealedProductsSkipped += catSummary.sealedProductsSkipped;
          summary.productsProcessed += catSummary.productsProcessed;
          summary.rowsPrepared += catSummary.rowsPrepared;
          summary.rowsUpserted += catSummary.rowsUpserted;
          summary.errors.push(...catSummary.errors);
          summary.categoryReports.push(...catSummary.categoryReports);
          console.info(`[sync-tcgcsv] category ${categoryId}`, {
            executionId: params.executionId,
            categoryId,
            groupsFetched: catSummary.groupsFetched,
            rowsUpserted: catSummary.rowsUpserted,
            durationMs: Date.now() - categoryStartMs,
            errorCount: catSummary.errors.length
          });
        } catch (catErr) {
          const msg = catErr instanceof Error ? catErr.message : String(catErr);
          const stage = /card_catalog_cache|supabase|postgres|pgrst/i.test(msg) ? "[sync-tcgcsv] db" : `[sync-tcgcsv] category ${categoryId}`;
          summary.errors.push(`Category ${categoryId}: ${msg}`);
          console.error(stage, {
            executionId: params.executionId,
            categoryId,
            durationMs: Date.now() - categoryStartMs,
            error: msg
          });
          reportError(catErr, "api/schedules/sync-tcgcsv", {
            executionId: params.executionId,
            name: params.name,
            categoryId
          });
        }
      }
    }
    summary.elapsedMs = Date.now() - startedAt;
    try {
      const fxRes = await syncDailyFxRates();
      console.info("[sync-tcgcsv] fx", {
        executionId: params.executionId,
        source: fxRes.source,
        rates: fxRes.rates,
        rowsUpserted: fxRes.rowsUpserted
      });
    } catch (fxErr) {
      const fxMsg = fxErr instanceof Error ? fxErr.message : String(fxErr);
      summary.errors.push(`FX sync: ${fxMsg}`);
      console.error("[sync-tcgcsv] fx", {
        executionId: params.executionId,
        error: fxMsg
      });
      reportError(fxErr, "api/schedules/sync-tcgcsv:fx", {
        executionId: params.executionId,
        name: params.name
      });
    }
    return summary;
  };
  activeRunPromise = runWork();
  try {
    const summary = await activeRunPromise;
    completedExecutionIds.add(params.executionId);
    const durationMs = Date.now() - startedAt;
    console.info("[DeckLedger:ScheduleSync] Completed", {
      executionId: params.executionId,
      name: params.name,
      scheduledAt: params.scheduledAt.toISOString(),
      categoriesSynced: summary.categoriesSynced,
      productsProcessed: summary.productsProcessed,
      rowsUpserted: summary.rowsUpserted,
      durationMs,
      errorCount: summary.errors.length
    });
    return { skipped: false, summary, durationMs };
  } catch (err) {
    reportError(err, "api/schedules/sync-tcgcsv", {
      executionId: params.executionId,
      name: params.name
    });
    throw err;
  } finally {
    activeRunPromise = null;
  }
}
var POST = handleSchedule(async (metadata) => {
  try {
    await executeScheduledTcgcsvSync({
      executionId: metadata.executionId,
      name: metadata.name,
      scheduledAt: metadata.scheduledAt
    });
  } catch (err) {
    console.error("[sync-tcgcsv] fatal", {
      executionId: metadata?.executionId,
      name: metadata?.name,
      error: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : void 0
    });
    throw err;
  }
});
export {
  ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS,
  POST,
  executeScheduledTcgcsvSync,
  resetScheduleSyncStateForTest
};
