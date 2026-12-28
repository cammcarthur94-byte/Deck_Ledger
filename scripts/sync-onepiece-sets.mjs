#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';

const OPTCG_BASE_URL = 'https://optcgapi.com/api';
const ALL_SETS_URL = `${OPTCG_BASE_URL}/allSets/`;
const ALL_DECKS_URL = `${OPTCG_BASE_URL}/allDecks/`;
const ALL_PROMO_CARDS_URL = `${OPTCG_BASE_URL}/allPromoCards/`;
const MIN_REQUEST_INTERVAL_MS = 150;

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'onepiece-references');
const SETS_CSV_PATH = path.join(OUT_DIR, 'sets_index.csv');
const SETS_JSON_PATH = path.join(ROOT, 'src', 'data', 'onepiece-sets-map.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let lastRequestAt = 0;
async function rateLimitedFetch(url) {
  const elapsed = Date.now() - lastRequestAt;
  if (elapsed < MIN_REQUEST_INTERVAL_MS) {
    await sleep(MIN_REQUEST_INTERVAL_MS - elapsed);
  }
  lastRequestAt = Date.now();
  return fetch(url, {
    headers: {
      'User-Agent': 'DeckLedger/1.0',
      Accept: 'application/json',
    },
  });
}

function csvEscape(value) {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function normalizeSetPrefix(rawCode) {
  return String(rawCode ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

async function fetchJsonArray(url, label) {
  console.log(`Fetching One Piece ${label} from ${url}...`);
  const res = await rateLimitedFetch(url);
  if (!res.ok) {
    throw new Error(`OPTCG API ${label} failed with HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!Array.isArray(data)) {
    throw new Error(`Unexpected response from ${url} (expected JSON array)`);
  }
  return data;
}

async function main() {
  await fs.mkdir(OUT_DIR, {recursive: true});
  await fs.mkdir(path.dirname(SETS_JSON_PATH), {recursive: true});

  const [rawSets, rawDecks, rawPromos] = await Promise.all([
    fetchJsonArray(ALL_SETS_URL, 'sets'),
    fetchJsonArray(ALL_DECKS_URL, 'starter decks'),
    fetchJsonArray(ALL_PROMO_CARDS_URL, 'promo cards').catch((err) => {
      console.warn(`Warning: failed to fetch promo cards (${err.message}); continuing with sets & decks.`);
      return [];
    }),
  ]);

  const setsMap = {};

  const addEntry = (rawId, rawName, category) => {
    const rawCode = String(rawId ?? '').trim().toUpperCase();
    const setPrefix = normalizeSetPrefix(rawCode);
    const setName = String(rawName ?? '').trim();
    if (!setPrefix || !setName) return;

    if (!setsMap[setPrefix]) {
      setsMap[setPrefix] = {
        set_prefix: setPrefix,
        raw_set_id: rawCode || setPrefix,
        set_name: setName,
        category,
      };
    }
  };

  for (const s of rawSets) {
    const rawId = s?.set_id ?? s?.id ?? s?.code;
    const rawName = s?.set_name ?? s?.name;
    addEntry(rawId, rawName, 'booster');
    // Handle combined set IDs like "OP14-EB04" so individual card prefixes (OP14, EB04) also resolve
    const parts = String(rawId ?? '')
      .trim()
      .toUpperCase()
      .split('-')
      .map((p) => normalizeSetPrefix(p))
      .filter((p) => /^(OP|EB|PRB|ST)\d+$/.test(p));
    for (const part of parts) {
      addEntry(part, rawName, 'booster');
    }
  }

  for (const d of rawDecks) {
    addEntry(
      d?.structure_deck_id ?? d?.st_id ?? d?.deck_id ?? d?.set_id ?? d?.id,
      d?.structure_deck_name ?? d?.deck_name ?? d?.st_name ?? d?.set_name ?? d?.name,
      'starter_deck',
    );
  }

  // Register promo prefixes discovered from promo cards (e.g. P, OP01, etc.)
  let promoCount = 0;
  for (const p of rawPromos) {
    const cardSetId = String(p?.card_set_id ?? p?.set_id ?? '').trim().toUpperCase();
    const prefix = normalizeSetPrefix(cardSetId.split('-')[0] || p?.set_id || '');
    const setName = String(p?.set_name ?? '').trim();
    if (prefix && setName && !setsMap[prefix]) {
      addEntry(prefix, setName, 'promo');
    }
    if (cardSetId.startsWith('P-')) {
      promoCount += 1;
    }
  }
  if (!setsMap.P) {
    addEntry('P', 'One Piece Promotional Cards', 'promo');
  }

  const sortedEntries = Object.values(setsMap).sort((a, b) =>
    a.set_prefix.localeCompare(b.set_prefix, undefined, {numeric: true}),
  );

  const csvLines = ['set_prefix,raw_set_id,set_name,category'];
  const sortedMap = {};
  for (const entry of sortedEntries) {
    sortedMap[entry.set_prefix] = entry;
    csvLines.push(
      [
        csvEscape(entry.set_prefix),
        csvEscape(entry.raw_set_id),
        csvEscape(entry.set_name),
        csvEscape(entry.category),
      ].join(','),
    );
  }

  await fs.writeFile(SETS_CSV_PATH, `${csvLines.join('\n')}\n`, 'utf8');
  await fs.writeFile(SETS_JSON_PATH, `${JSON.stringify(sortedMap, null, 2)}\n`, 'utf8');

  console.log(
    `Synced ${sortedEntries.length} One Piece sets -> ${path.relative(ROOT, SETS_CSV_PATH)} & ${path.relative(ROOT, SETS_JSON_PATH)}`,
  );
}

main().catch((err) => {
  console.error('sync-onepiece-sets failed:', err);
  process.exitCode = 1;
});
