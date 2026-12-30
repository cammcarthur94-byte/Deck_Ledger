// server-api/schedules/sync-tcgcsv-standard.ts
import { handleSchedule as handleSchedule2 } from "@vercel/schedules";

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
    game: "Gundam Card Game",
    matchNames: ["gundam", "gundam card game"],
    enabledByDefault: true
  },
  {
    categoryId: 74,
    game: "Grand Archive",
    matchNames: ["grand archive", "grand archive tcg"],
    enabledByDefault: true
  },
  {
    categoryId: 24,
    game: "Final Fantasy TCG",
    matchNames: ["final fantasy tcg", "final fantasy", "fftcg"],
    enabledByDefault: true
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
  const lacksNumberAndRarity = !collectorNumber && !rarity;
  const isSealed = lacksNumberAndRarity && (titleLooksSealed || hasNonCardOnlyKey);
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
  return year >= 1990 && year <= 2035 ? year : null;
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
    const validFinishesSet = /* @__PURE__ */ new Set();
    for (const p of productPrices) {
      const subType = cleanStringValue(p.subTypeName);
      if (subType) {
        validFinishesSet.add(subType);
      }
    }
    const validFinishes = Array.from(validFinishesSet);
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
        valid_finishes: validFinishes,
        is_sealed: ext.isSealed,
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
        valid_finishes: validFinishes,
        is_sealed: ext.isSealed,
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
var DEFAULT_UPSERT_BATCH_SIZE = 1e3;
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
        },
        signal: AbortSignal.timeout(15e3)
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
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => fetch(input, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(25e3)
      })
    }
  });
  return async (rows) => {
    if (rows.length === 0) {
      return;
    }
    let lastMsg = "";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { error } = await client.from("card_catalog_cache").upsert(rows, { onConflict: "source,tcgplayer_product_id,finish" });
      if (!error) {
        return;
      }
      lastMsg = error.message;
      await sleep(300 * (attempt + 1));
    }
    throw new Error(`Supabase card_catalog_cache upsert failed: ${lastMsg}`);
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

// src/lib/currency.ts
var DEFAULT_FX_RATES = {
  USD: 1,
  CAD: 1.38,
  EUR: 0.92
};
var dailyDefaultFxRates = { ...DEFAULT_FX_RATES };
var DEFAULT_FX_BUFFER_PCT = 2;
function normalizeCurrency(value, fallback = "CAD") {
  const upper = (value ?? "").trim().toUpperCase();
  if (upper === "CAD" || upper === "USD" || upper === "EUR") {
    return upper;
  }
  return fallback;
}
function normalizeFxRates(rates) {
  const cad = Number(rates?.CAD);
  const eur = Number(rates?.EUR);
  return {
    USD: 1,
    CAD: Number.isFinite(cad) && cad > 0 ? cad : dailyDefaultFxRates.CAD,
    EUR: Number.isFinite(eur) && eur > 0 ? eur : dailyDefaultFxRates.EUR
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
function getOrgCurrencyContext(org) {
  const baseCurrency = normalizeCurrency(org?.base_currency ?? org?.currency, "CAD");
  const rawBuffer = Number(org?.fx_buffer_pct);
  const fxBufferPct = Number.isFinite(rawBuffer) && rawBuffer >= 0 ? rawBuffer : DEFAULT_FX_BUFFER_PCT;
  const hasExplicitNonDefaultRate = Boolean(
    org?.fx_rates_json && (Number.isFinite(Number(org.fx_rates_json.CAD)) && Number(org.fx_rates_json.CAD) !== DEFAULT_FX_RATES.CAD || Number.isFinite(Number(org.fx_rates_json.EUR)) && Number(org.fx_rates_json.EUR) !== DEFAULT_FX_RATES.EUR)
  );
  const hasManualOverride = Boolean(
    org?.fx_updated_at && org?.fx_rates_json || hasExplicitNonDefaultRate
  );
  const fxRates = hasManualOverride ? normalizeFxRates(org?.fx_rates_json) : { ...dailyDefaultFxRates };
  return { baseCurrency, fxBufferPct, fxRates };
}

// src/lib/marketplaces/serverClient.ts
import { createClient as createClient3 } from "@supabase/supabase-js";
function getServiceSupabase() {
  const url = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return null;
  }
  return createClient3(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

// src/lib/repricingEngine.ts
var MS_PER_DAY = 864e5;
function roundRepriceAmount(price, mode = "nickel") {
  const safe = Math.max(0.01, price);
  if (mode === "exact") {
    return Number((Math.round(safe * 100) / 100).toFixed(2));
  }
  if (mode === "charm") {
    const roundedCents = Math.round(safe * 100) / 100;
    const whole = Math.floor(roundedCents);
    const cents = roundedCents - whole;
    if (whole >= 1 && cents <= 0.55) {
      return Number((whole + 0.49).toFixed(2));
    }
    return Number((whole + 0.99).toFixed(2));
  }
  return Number(Math.max(0.05, Math.round(safe * 20) / 20).toFixed(2));
}
function isItemEligibleForRepricing(item, scope = {}) {
  if (item.deleted_at) return false;
  if (item.manual_price_override) return false;
  if (item.exclude_from_listing) return false;
  const statusStr = String(item.status);
  if (statusStr === "sold" || statusStr === "sold_out" || statusStr === "archived") {
    return false;
  }
  const excludeBulk = scope.exclude_bulk !== false;
  if (excludeBulk && item.is_bulk) return false;
  return true;
}
function itemMatchesScope(item, scope, currentMarket) {
  if (!isItemEligibleForRepricing(item, scope)) {
    return false;
  }
  if (scope.games && scope.games.length > 0) {
    const itemGame = (item.category ?? "").trim().toLowerCase();
    if (!scope.games.some((g) => g.trim().toLowerCase() === itemGame)) {
      return false;
    }
  }
  if (scope.set_names && scope.set_names.length > 0) {
    const itemSet = (item.set_name ?? "").trim().toLowerCase();
    if (!scope.set_names.some((s) => itemSet.includes(s.trim().toLowerCase()))) {
      return false;
    }
  }
  if (scope.rarities && scope.rarities.length > 0) {
    const itemRarity = (item.rarity ?? "").trim().toLowerCase();
    if (!scope.rarities.some((r) => r.trim().toLowerCase() === itemRarity)) {
      return false;
    }
  }
  if (scope.conditions && scope.conditions.length > 0) {
    const itemCond = (item.condition ?? "").trim().toUpperCase();
    if (!scope.conditions.some((c) => c.trim().toUpperCase() === itemCond)) {
      return false;
    }
  }
  if (typeof scope.min_market_price === "number" && Number.isFinite(scope.min_market_price) && (currentMarket === null || currentMarket < scope.min_market_price)) {
    return false;
  }
  if (typeof scope.max_market_price === "number" && Number.isFinite(scope.max_market_price) && (currentMarket === null || currentMarket > scope.max_market_price)) {
    return false;
  }
  return true;
}
function computeDaysUnsold(item, now) {
  const anchorIso = item.listed_at ?? item.created_at;
  const anchorMs = new Date(anchorIso).getTime();
  if (!Number.isFinite(anchorMs)) return 0;
  return Math.max(0, Math.floor((now.getTime() - anchorMs) / MS_PER_DAY));
}
function evaluateRuleTrigger(params) {
  const { rule, item, currentMarket, previousMarket, initialListPrice, now } = params;
  if (rule.trigger_type === "aging_unsold") {
    const cfg = rule.trigger_config;
    const tiers = Array.isArray(cfg?.tiers) ? cfg.tiers : [];
    if (tiers.length === 0) return null;
    const daysUnsold = computeDaysUnsold(item, now);
    const matchingTiers = tiers.filter((t) => typeof t.days === "number" && t.days <= daysUnsold).sort((a, b) => b.days - a.days);
    const winningTier = matchingTiers[0];
    if (!winningTier) return null;
    const baseMode = cfg.base ?? "market_price";
    const fixedBase = baseMode === "initial_list_price" ? initialListPrice ?? (item.list_price > 0 ? item.list_price : null) : currentMarket;
    if (fixedBase === null || !Number.isFinite(fixedBase) || fixedBase <= 0) {
      return null;
    }
    const rawProposed = winningTier.adjustment_type === "flat_vs_market" ? fixedBase + winningTier.value : fixedBase * (1 + winningTier.value / 100);
    const adjLabel = winningTier.adjustment_type === "flat_vs_market" ? `${winningTier.value >= 0 ? "+" : ""}$${winningTier.value.toFixed(2)}` : `${winningTier.value >= 0 ? "+" : ""}${winningTier.value}%`;
    return {
      rawProposed,
      reason: `Aging ${daysUnsold}d (matched ${winningTier.days}d+ tier: ${adjLabel} vs ${baseMode === "initial_list_price" ? "initial price" : "market"})`
    };
  }
  if (rule.trigger_type === "market_delta_pct") {
    const cfg = rule.trigger_config;
    if (currentMarket === null || previousMarket === null || currentMarket <= 0 || previousMarket <= 0) {
      return null;
    }
    const deltaPct = (currentMarket - previousMarket) / previousMarket * 100;
    const threshold = Math.abs(cfg.threshold_pct ?? 10);
    const directionMatch = cfg.direction === "down" ? deltaPct <= -threshold : cfg.direction === "up" ? deltaPct >= threshold : Math.abs(deltaPct) >= threshold;
    if (!directionMatch) return null;
    const rawProposed = cfg.action === "pct_vs_market" ? currentMarket * (1 + (cfg.value ?? 0) / 100) : currentMarket;
    const dirWord = deltaPct < 0 ? "dropped" : "rose";
    return {
      rawProposed,
      reason: `Market ${dirWord} ${Math.abs(deltaPct).toFixed(1)}% ($${previousMarket.toFixed(2)} \u2192 $${currentMarket.toFixed(2)})`
    };
  }
  if (rule.trigger_type === "market_drift") {
    const cfg = rule.trigger_config;
    if (currentMarket === null || currentMarket <= 0 || item.list_price <= 0) {
      return null;
    }
    const driftPct = Math.abs(currentMarket - item.list_price) / currentMarket * 100;
    const threshold = Math.abs(cfg.threshold_pct ?? 10);
    if (driftPct < threshold) return null;
    const rawProposed = cfg.action === "pct_vs_market" ? currentMarket * (1 + (cfg.value ?? 0) / 100) : currentMarket;
    return {
      rawProposed,
      reason: `List price drifted ${driftPct.toFixed(1)}% from market ($${currentMarket.toFixed(2)})`
    };
  }
  return null;
}
function evaluateRepricingRules(ctx) {
  const now = ctx.now ?? /* @__PURE__ */ new Date();
  const sortedRules = [...ctx.rules].filter((r) => r.is_active).sort((a, b) => {
    const prioDiff = (a.priority ?? 100) - (b.priority ?? 100);
    if (prioDiff !== 0) return prioDiff;
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  });
  const candidates = [];
  let skippedIneligible = 0;
  let skippedCooldown = 0;
  let skippedNoMatch = 0;
  let skippedMinDelta = 0;
  for (const item of ctx.items) {
    if (!isItemEligibleForRepricing(item, { exclude_bulk: false })) {
      skippedIneligible += 1;
      continue;
    }
    const overrideOrUsdMarket = ctx.currentMarketByItemId?.[item.id] ?? item.market_price_usd;
    let currentMarket = null;
    if (typeof overrideOrUsdMarket === "number" && Number.isFinite(overrideOrUsdMarket) && overrideOrUsdMarket > 0) {
      if (ctx.currencyCtx && ctx.currencyCtx.baseCurrency !== "USD") {
        currentMarket = convertAmount(
          overrideOrUsdMarket,
          "USD",
          ctx.currencyCtx.baseCurrency,
          ctx.currencyCtx.fxRates ?? DEFAULT_FX_RATES
        ) ?? overrideOrUsdMarket;
      } else {
        currentMarket = overrideOrUsdMarket;
      }
    } else if (typeof item.market_price === "number" && Number.isFinite(item.market_price) && item.market_price > 0) {
      currentMarket = item.market_price;
    }
    const prevMarketRaw = ctx.previousMarketByItemId?.[item.id];
    let previousMarket = typeof prevMarketRaw === "number" && Number.isFinite(prevMarketRaw) && prevMarketRaw > 0 ? prevMarketRaw : null;
    if (previousMarket !== null && ctx.currencyCtx && ctx.currencyCtx.baseCurrency !== "USD") {
      previousMarket = convertAmount(
        previousMarket,
        "USD",
        ctx.currencyCtx.baseCurrency,
        ctx.currencyCtx.fxRates ?? DEFAULT_FX_RATES
      ) ?? previousMarket;
    }
    const initialRaw = ctx.initialListPriceByItemId?.[item.id];
    const initialListPrice = typeof initialRaw === "number" && Number.isFinite(initialRaw) && initialRaw > 0 ? initialRaw : null;
    let matchedAnyRule = false;
    let blockedByCooldown = false;
    let blockedByMinDelta = false;
    for (const rule of sortedRules) {
      if (!itemMatchesScope(item, rule.scope ?? {}, currentMarket)) {
        continue;
      }
      const guardrails = rule.guardrails ?? {};
      const cooldownDays = typeof guardrails.cooldown_days === "number" && guardrails.cooldown_days >= 0 ? guardrails.cooldown_days : 7;
      if (cooldownDays > 0 && item.last_repriced_at) {
        const lastMs = new Date(item.last_repriced_at).getTime();
        if (Number.isFinite(lastMs) && now.getTime() - lastMs < cooldownDays * MS_PER_DAY) {
          blockedByCooldown = true;
          continue;
        }
      }
      const triggerOut = evaluateRuleTrigger({
        rule,
        item,
        currentMarket,
        previousMarket,
        initialListPrice,
        now
      });
      if (!triggerOut) {
        continue;
      }
      matchedAnyRule = true;
      let clamped = triggerOut.rawProposed;
      const floor = typeof guardrails.min_price_floor === "number" && guardrails.min_price_floor > 0 ? guardrails.min_price_floor : 0.01;
      const effectiveCost = typeof item.purchase_cost === "number" && item.purchase_cost > 0 ? item.purchase_cost : item.cost_basis > 0 ? item.cost_basis : 0;
      const minMarginPct = typeof guardrails.min_margin_over_cost_pct === "number" && Number.isFinite(guardrails.min_margin_over_cost_pct) ? guardrails.min_margin_over_cost_pct : null;
      const costFloor = effectiveCost > 0 && minMarginPct !== null ? effectiveCost * (1 + minMarginPct / 100) : 0;
      clamped = Math.max(clamped, floor, costFloor);
      const proposedPrice = roundRepriceAmount(clamped, guardrails.rounding_mode ?? "nickel");
      const oldPrice = Number((item.list_price ?? 0).toFixed(2));
      const minDeltaAmount = typeof guardrails.min_delta_amount === "number" ? guardrails.min_delta_amount : 0.1;
      const minDeltaPct = typeof guardrails.min_delta_pct === "number" ? guardrails.min_delta_pct : 2;
      const absDelta = Math.abs(proposedPrice - oldPrice);
      const absDeltaPct = oldPrice > 0 ? absDelta / oldPrice * 100 : 100;
      if (absDelta < 0.01 || absDelta < minDeltaAmount && absDeltaPct < minDeltaPct) {
        blockedByMinDelta = true;
        continue;
      }
      const maxDropPct = typeof guardrails.max_single_drop_pct === "number" && guardrails.max_single_drop_pct > 0 ? guardrails.max_single_drop_pct : 25;
      const dropPct = oldPrice > 0 && proposedPrice < oldPrice ? (oldPrice - proposedPrice) / oldPrice * 100 : 0;
      const circuitBreakerTriggered = dropPct > maxDropPct;
      const effectiveApprovalMode = circuitBreakerTriggered ? "queue" : rule.approval_mode ?? "queue";
      const reason = circuitBreakerTriggered ? `${triggerOut.reason} \xB7 Circuit breaker: ${dropPct.toFixed(1)}% drop exceeds ${maxDropPct}% limit (forced to queue)` : triggerOut.reason;
      candidates.push({
        inventoryItemId: item.id,
        ruleId: rule.id,
        ruleName: rule.name,
        oldPrice,
        proposedPrice,
        marketPriceAtEval: currentMarket,
        reason,
        effectiveApprovalMode,
        circuitBreakerTriggered
      });
      break;
    }
    if (!matchedAnyRule) {
      if (blockedByCooldown) skippedCooldown += 1;
      else skippedNoMatch += 1;
    } else if (candidates.length === 0 || candidates[candidates.length - 1].inventoryItemId !== item.id) {
      if (blockedByMinDelta) skippedMinDelta += 1;
      else skippedNoMatch += 1;
    }
  }
  return {
    candidates,
    skippedIneligible,
    skippedCooldown,
    skippedNoMatch,
    skippedMinDelta
  };
}

// server-api/repricing/evaluate.ts
async function evaluateOrgRepricingRules(params) {
  const { supabase, orgId, dryRun = false } = params;
  const REPRICE_ITEM_COLUMNS = "id, org_id, category, set_name, condition, is_bulk, exclude_from_listing, manual_price_override, cost_basis, purchase_cost, market_price, market_price_usd, list_price, status, created_at, updated_at, last_repriced_at, listed_at, deleted_at";
  const PAGE_SIZE = 1e3;
  const [{ data: rulesData, error: rulesErr }, { data: orgData }] = await Promise.all([
    supabase.from("price_rules").select("*").eq("org_id", orgId).eq("is_active", true).order("priority", { ascending: true }),
    supabase.from("organizations").select("*").eq("id", orgId).maybeSingle()
  ]);
  if (rulesErr) throw rulesErr;
  const items = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data: pageData, error: pageErr } = await supabase.from("inventory_items").select(REPRICE_ITEM_COLUMNS).eq("org_id", orgId).is("deleted_at", null).order("id", { ascending: true }).range(offset, offset + PAGE_SIZE - 1);
    if (pageErr) throw pageErr;
    const rows = pageData ?? [];
    items.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  const rules = rulesData ?? [];
  const currencyCtx = orgData ? getOrgCurrencyContext(orgData) : void 0;
  const evalSummary = evaluateRepricingRules({ items, rules, currencyCtx });
  let queuedCount = 0;
  let autoAppliedCount = 0;
  if (!dryRun && evalSummary.candidates.length > 0) {
    const queueCandidates = evalSummary.candidates.filter(
      (c) => c.effectiveApprovalMode === "queue"
    );
    const autoCandidates = evalSummary.candidates.filter(
      (c) => c.effectiveApprovalMode === "auto"
    );
    if (queueCandidates.length > 0) {
      const candidateItemIds = queueCandidates.map((c) => c.inventoryItemId);
      const { data: existingPendingRows } = await supabase.from("pending_price_changes").select("id, inventory_item_id").eq("org_id", orgId).eq("status", "pending").in("inventory_item_id", candidateItemIds);
      const existingByItemId = /* @__PURE__ */ new Map();
      for (const row of existingPendingRows ?? []) {
        existingByItemId.set(row.inventory_item_id, row.id);
      }
      const toInsert = [];
      const toUpdate = [];
      for (const c of queueCandidates) {
        const existingId = existingByItemId.get(c.inventoryItemId);
        if (existingId) {
          toUpdate.push({ id: existingId, candidate: c });
        } else {
          toInsert.push({
            org_id: orgId,
            inventory_item_id: c.inventoryItemId,
            rule_id: c.ruleId,
            old_price: c.oldPrice,
            proposed_price: c.proposedPrice,
            market_price_at_eval: c.marketPriceAtEval,
            reason: c.reason,
            status: "pending"
          });
        }
      }
      if (toInsert.length > 0) {
        const { error: insErr } = await supabase.from("pending_price_changes").insert(toInsert);
        if (!insErr) queuedCount += toInsert.length;
      }
      if (toUpdate.length > 0) {
        const results = await Promise.all(
          toUpdate.map(
            ({ id, candidate: c }) => supabase.from("pending_price_changes").update({
              rule_id: c.ruleId,
              old_price: c.oldPrice,
              proposed_price: c.proposedPrice,
              market_price_at_eval: c.marketPriceAtEval,
              reason: c.reason
            }).eq("id", id)
          )
        );
        queuedCount += results.filter((r) => !r.error).length;
      }
    }
    for (const c of autoCandidates) {
      const { error: rpcErr } = await supabase.rpc("apply_inventory_price_change", {
        p_org_id: orgId,
        p_inventory_item_id: c.inventoryItemId,
        p_rule_id: c.ruleId,
        p_new_price: c.proposedPrice,
        p_reason: c.reason,
        p_applied_by: "rule_auto"
      });
      if (!rpcErr) {
        autoAppliedCount += 1;
      }
    }
  } else if (dryRun) {
    queuedCount = evalSummary.candidates.filter(
      (c) => c.effectiveApprovalMode === "queue"
    ).length;
    autoAppliedCount = evalSummary.candidates.filter(
      (c) => c.effectiveApprovalMode === "auto"
    ).length;
  }
  return {
    orgId,
    dryRun,
    evaluatedItems: items.length,
    activeRules: rules.length,
    queuedCount,
    autoAppliedCount,
    skippedIneligible: evalSummary.skippedIneligible,
    skippedCooldown: evalSummary.skippedCooldown,
    skippedMinDelta: evalSummary.skippedMinDelta,
    candidates: evalSummary.candidates
  };
}
async function evaluateAllOrgsRepricingRules() {
  if (process.env.VITEST) {
    return { orgsEvaluated: 0, queuedTotal: 0, autoAppliedTotal: 0 };
  }
  const supabase = getServiceSupabase();
  if (!supabase) {
    return { orgsEvaluated: 0, queuedTotal: 0, autoAppliedTotal: 0 };
  }
  const { data: ruleOrgs, error } = await supabase.from("price_rules").select("org_id").eq("is_active", true);
  if (error || !ruleOrgs || ruleOrgs.length === 0) {
    return { orgsEvaluated: 0, queuedTotal: 0, autoAppliedTotal: 0 };
  }
  const distinctOrgIds = Array.from(
    new Set(ruleOrgs.map((r) => r.org_id).filter(Boolean))
  );
  let queuedTotal = 0;
  let autoAppliedTotal = 0;
  for (const orgId of distinctOrgIds) {
    const res = await evaluateOrgRepricingRules({ supabase, orgId, dryRun: false });
    queuedTotal += res.queuedCount;
    autoAppliedTotal += res.autoAppliedCount;
  }
  return {
    orgsEvaluated: distinctOrgIds.length,
    queuedTotal,
    autoAppliedTotal
  };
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
  24,
  62,
  63,
  68,
  71,
  74,
  79,
  80,
  81,
  85,
  86,
  89,
  93
];
var HEAVY_TCGCSV_CATEGORY_IDS = [1, 2];
var HEAVY_CATEGORY_ID_SET = new Set(HEAVY_TCGCSV_CATEGORY_IDS);
var STANDARD_TCGCSV_CATEGORY_IDS = ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS.filter((id) => !HEAVY_CATEGORY_ID_SET.has(id));
var completedExecutionIds = /* @__PURE__ */ new Set();
var activeRunPromise = null;
async function runTcgcsvSchedule(params) {
  const startedAt = Date.now();
  const categoryIds = params.categoryIds ?? ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS;
  const runPostSync = params.runPostSync ?? true;
  const timeBudgetMs = params.timeBudgetMs ?? 22e4;
  const logTag = params.name || "sync-tcgcsv";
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
    const CATEGORY_TIME_BUDGET_MS = timeBudgetMs;
    for (let i = 0; i < categoryIds.length; i += batchSize) {
      if (Date.now() - startedAt >= CATEGORY_TIME_BUDGET_MS) {
        break;
      }
      const batch = categoryIds.slice(i, i + batchSize);
      for (const categoryId of batch) {
        if (Date.now() - startedAt >= CATEGORY_TIME_BUDGET_MS) {
          break;
        }
        const categoryStartMs = Date.now();
        try {
          const catSummary = await runTcgcsvSync({
            categoryIds: [categoryId],
            concurrency: 4,
            batchSize: 1e3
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
          console.info(`[${logTag}] category ${categoryId}`, {
            executionId: params.executionId,
            categoryId,
            groupsFetched: catSummary.groupsFetched,
            rowsUpserted: catSummary.rowsUpserted,
            durationMs: Date.now() - categoryStartMs,
            errorCount: catSummary.errors.length
          });
        } catch (catErr) {
          const msg = catErr instanceof Error ? catErr.message : String(catErr);
          const stage = /card_catalog_cache|supabase|postgres|pgrst/i.test(msg) ? `[${logTag}] db` : `[${logTag}] category ${categoryId}`;
          summary.errors.push(`Category ${categoryId}: ${msg}`);
          console.error(stage, {
            executionId: params.executionId,
            categoryId,
            durationMs: Date.now() - categoryStartMs,
            error: msg
          });
          reportError(catErr, `api/schedules/${logTag}`, {
            executionId: params.executionId,
            name: params.name,
            categoryId
          });
        }
      }
    }
    summary.elapsedMs = Date.now() - startedAt;
    if (runPostSync) {
      try {
        const fxRes = await syncDailyFxRates();
        console.info(`[${logTag}] fx`, {
          executionId: params.executionId,
          source: fxRes.source,
          rates: fxRes.rates,
          rowsUpserted: fxRes.rowsUpserted
        });
      } catch (fxErr) {
        const fxMsg = fxErr instanceof Error ? fxErr.message : String(fxErr);
        summary.errors.push(`FX sync: ${fxMsg}`);
        console.error(`[${logTag}] fx`, {
          executionId: params.executionId,
          error: fxMsg
        });
        reportError(fxErr, `api/schedules/${logTag}:fx`, {
          executionId: params.executionId,
          name: params.name
        });
      }
      try {
        const repriceRes = await evaluateAllOrgsRepricingRules();
        if (repriceRes.orgsEvaluated > 0) {
          console.info(`[${logTag}] repricing`, {
            executionId: params.executionId,
            ...repriceRes
          });
        }
      } catch (repriceErr) {
        const msg = repriceErr instanceof Error ? repriceErr.message : String(repriceErr);
        console.error(`[${logTag}] repricing`, {
          executionId: params.executionId,
          error: msg
        });
      }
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
async function executeScheduledTcgcsvSync(params) {
  return runTcgcsvSchedule({
    ...params,
    categoryIds: ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS,
    runPostSync: true,
    timeBudgetMs: 22e4
  });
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

// server-api/schedules/sync-tcgcsv-standard.ts
async function executeStandardTcgcsvSync(params) {
  return runTcgcsvSchedule({
    ...params,
    categoryIds: STANDARD_TCGCSV_CATEGORY_IDS,
    runPostSync: true,
    timeBudgetMs: 22e4
  });
}
var POST2 = handleSchedule2(async (metadata) => {
  try {
    await executeStandardTcgcsvSync({
      executionId: metadata.executionId,
      name: metadata.name,
      scheduledAt: metadata.scheduledAt
    });
  } catch (err) {
    console.error("[sync-tcgcsv-standard] fatal", {
      executionId: metadata?.executionId,
      name: metadata?.name,
      error: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : void 0
    });
    throw err;
  }
});
export {
  POST2 as POST,
  executeStandardTcgcsvSync
};
