#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * YGOPRODeck /cardsets.php endpoint.
 * IMPORTANT: Must be called with ZERO query parameters (returns an error if any are sent).
 * Rate limit: max 20 requests/sec (exceeding triggers a 1-hour IP block).
 */
const YGOPRODECK_CARDSETS_URL = 'https://db.ygoprodeck.com/api/v7/cardsets.php';
const MIN_REQUEST_INTERVAL_MS = 100; // <= 10 req/sec, well under 20 req/sec limit

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'yugioh-references');
const SETS_CSV_PATH = path.join(OUT_DIR, 'sets_index.csv');
const SETS_JSON_PATH = path.join(ROOT, 'src', 'data', 'yugioh-sets-map.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let lastRequestAt = 0;
async function rateLimitedFetch(url, options = {}) {
  const elapsed = Date.now() - lastRequestAt;
  if (elapsed < MIN_REQUEST_INTERVAL_MS) {
    await sleep(MIN_REQUEST_INTERVAL_MS - elapsed);
  }
  lastRequestAt = Date.now();
  return fetch(url, {
    headers: {
      'User-Agent': 'DeckLedger/1.0',
      Accept: 'application/json',
      ...(options.headers ?? {}),
    },
    ...options,
  });
}

function csvEscape(value) {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

async function main() {
  await fs.mkdir(OUT_DIR, {recursive: true});
  await fs.mkdir(path.dirname(SETS_JSON_PATH), {recursive: true});

  console.log(`Fetching Yu-Gi-Oh! card sets from ${YGOPRODECK_CARDSETS_URL}...`);
  const res = await rateLimitedFetch(YGOPRODECK_CARDSETS_URL);
  if (res.status === 429) {
    console.error('YGOPRODeck returned HTTP 429 (rate limited). Stopping cleanly.');
    process.exitCode = 1;
    return;
  }
  if (!res.ok) {
    throw new Error(`YGOPRODeck /cardsets.php failed with HTTP ${res.status}`);
  }

  const rawSets = await res.json();
  if (!Array.isArray(rawSets)) {
    throw new Error('Unexpected response from YGOPRODeck /cardsets.php (expected JSON array)');
  }

  const csvLines = ['set_code,set_name,num_of_cards,tcg_date'];
  const setsMap = {};

  for (const s of rawSets) {
    const setCode = String(s?.set_code ?? '').trim().toUpperCase();
    const setName = String(s?.set_name ?? '').trim();
    const numOfCards =
      typeof s?.num_of_cards === 'number' && Number.isFinite(s.num_of_cards)
        ? s.num_of_cards
        : Number(s?.num_of_cards ?? 0) || 0;
    const tcgDate = String(s?.tcg_date ?? '').trim();

    if (!setCode || !setName) continue;

    csvLines.push(
      [
        csvEscape(setCode),
        csvEscape(setName),
        csvEscape(numOfCards),
        csvEscape(tcgDate),
      ].join(','),
    );

    if (!setsMap[setCode]) {
      setsMap[setCode] = {
        set_code: setCode,
        set_name: setName,
        num_of_cards: numOfCards,
        tcg_date: tcgDate || null,
      };
    }
  }

  await fs.writeFile(SETS_CSV_PATH, `${csvLines.join('\n')}\n`, 'utf8');
  await fs.writeFile(SETS_JSON_PATH, `${JSON.stringify(setsMap, null, 2)}\n`, 'utf8');

  console.log(
    `Synced ${Object.keys(setsMap).length} Yu-Gi-Oh! sets -> ${path.relative(ROOT, SETS_CSV_PATH)} & ${path.relative(ROOT, SETS_JSON_PATH)}`,
  );
}

main().catch((err) => {
  console.error('sync-yugioh-sets failed:', err);
  process.exitCode = 1;
});
