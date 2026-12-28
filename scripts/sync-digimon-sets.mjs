#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * DigimonCard.io public API endpoint.
 * Rate limit: strictly 15 requests per 10 seconds (exceeding triggers a 1-hour IP block).
 */
const DIGIMON_ALL_CARDS_URL =
  'https://digimoncard.io/api-public/getAllCards?sort=name&series=Digimon%20Card%20Game&sortdirection=asc';
const RATE_LIMIT_WINDOW_MS = 10_000;
const MAX_REQUESTS_PER_WINDOW = 15;
const MIN_REQUEST_INTERVAL_MS = Math.ceil(RATE_LIMIT_WINDOW_MS / MAX_REQUESTS_PER_WINDOW) + 50; // ~717ms

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'digimon-references');
const SETS_CSV_PATH = path.join(OUT_DIR, 'sets_index.csv');
const SETS_JSON_PATH = path.join(ROOT, 'src', 'data', 'digimon-sets-map.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const requestTimestamps = [];
async function rateLimitedFetch(url, options = {}) {
  const now = Date.now();
  while (requestTimestamps.length > 0 && now - requestTimestamps[0] >= RATE_LIMIT_WINDOW_MS) {
    requestTimestamps.shift();
  }
  if (requestTimestamps.length >= MAX_REQUESTS_PER_WINDOW) {
    const waitMs = RATE_LIMIT_WINDOW_MS - (now - requestTimestamps[0]) + 50;
    if (waitMs > 0) await sleep(waitMs);
  }
  const last = requestTimestamps[requestTimestamps.length - 1] ?? 0;
  const elapsed = Date.now() - last;
  if (elapsed < MIN_REQUEST_INTERVAL_MS) {
    await sleep(MIN_REQUEST_INTERVAL_MS - elapsed);
  }
  requestTimestamps.push(Date.now());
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

function extractSetPrefix(cardNumber) {
  const raw = String(cardNumber ?? '').trim().toUpperCase();
  if (!raw) return '';
  const prefix = raw.split('-')[0]?.trim() ?? '';
  return /^[A-Z0-9]+$/.test(prefix) ? prefix : '';
}

function extractSetName(card, prefix) {
  if (Array.isArray(card?.set_name) && card.set_name.length > 0) {
    const first = String(card.set_name[0] ?? '').trim();
    if (first) return first;
  }
  if (typeof card?.set_name === 'string' && card.set_name.trim()) {
    return card.set_name.trim();
  }
  return prefix;
}

async function main() {
  await fs.mkdir(OUT_DIR, {recursive: true});
  await fs.mkdir(path.join(OUT_DIR, 'references'), {recursive: true});
  await fs.mkdir(path.dirname(SETS_JSON_PATH), {recursive: true});

  console.log(`Fetching Digimon Card Game cards from ${DIGIMON_ALL_CARDS_URL}...`);
  const res = await rateLimitedFetch(DIGIMON_ALL_CARDS_URL);
  if (res.status === 429) {
    console.error('DigimonCard.io returned HTTP 429 (rate limited). Stopping cleanly.');
    process.exitCode = 1;
    return;
  }
  if (!res.ok) {
    throw new Error(`DigimonCard.io getAllCards failed with HTTP ${res.status}`);
  }

  const rawCards = await res.json();
  if (!Array.isArray(rawCards)) {
    throw new Error('Unexpected response from DigimonCard.io getAllCards (expected JSON array)');
  }

  const setsAcc = new Map();
  for (const card of rawCards) {
    const cardNumber = String(card?.cardnumber ?? card?.id ?? '').trim().toUpperCase();
    const prefix = extractSetPrefix(cardNumber);
    if (!prefix) continue;

    const candidateName = extractSetName(card, prefix);
    const existing = setsAcc.get(prefix);
    if (!existing) {
      setsAcc.set(prefix, {
        set_code: prefix,
        set_name: candidateName,
        card_count: 1,
        sample_card_number: cardNumber,
      });
    } else {
      existing.card_count += 1;
      if (existing.set_name === prefix && candidateName !== prefix) {
        existing.set_name = candidateName;
      }
    }
  }

  const sortedPrefixes = [...setsAcc.keys()].sort((a, b) => a.localeCompare(b));
  const csvLines = ['set_code,set_name,card_count,sample_card_number'];
  const setsMap = {};

  for (const prefix of sortedPrefixes) {
    const entry = setsAcc.get(prefix);
    csvLines.push(
      [
        csvEscape(entry.set_code),
        csvEscape(entry.set_name),
        csvEscape(entry.card_count),
        csvEscape(entry.sample_card_number),
      ].join(','),
    );
    setsMap[prefix] = entry;
  }

  await fs.writeFile(SETS_CSV_PATH, `${csvLines.join('\n')}\n`, 'utf8');
  await fs.writeFile(SETS_JSON_PATH, `${JSON.stringify(setsMap, null, 2)}\n`, 'utf8');

  console.log(
    `Synced ${sortedPrefixes.length} Digimon set prefixes from ${rawCards.length} cards -> ${path.relative(ROOT, SETS_CSV_PATH)} & ${path.relative(ROOT, SETS_JSON_PATH)}`,
  );
}

main().catch((err) => {
  console.error('sync-digimon-sets failed:', err);
  process.exitCode = 1;
});
