#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';

const LORCAST_SETS_URL = 'https://api.lorcast.com/v0/sets';
const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'lorcana-references');
const SETS_CSV_PATH = path.join(OUT_DIR, 'sets_index.csv');
const SETS_JSON_PATH = path.join(ROOT, 'src', 'data', 'lorcana-sets-map.json');

function normalizeName(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[—–-]/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ');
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

  console.log('Fetching Disney Lorcana sets from Lorcast...');
  const res = await fetch(LORCAST_SETS_URL, {
    headers: {
      'User-Agent': 'DeckLedger/1.0',
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`Lorcast /v0/sets failed with HTTP ${res.status}`);
  }
  const json = await res.json();
  const sets = Array.isArray(json?.results)
    ? json.results
    : Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json)
        ? json
        : [];

  const byCode = {};
  const byName = {};
  const list = [];

  for (const s of sets) {
    const id = String(s.id ?? '').trim();
    const code = String(s.code ?? '').trim();
    const name = String(s.name ?? code).trim();
    const releasedAt = String(s.released_at ?? '').trim();
    const prereleasedAt = String(s.prereleased_at ?? '').trim();
    if (!code && !name) continue;

    const entry = {
      id,
      code,
      name,
      released_at: releasedAt,
      prereleased_at: prereleasedAt,
    };
    list.push(entry);
    if (code) {
      byCode[code.toUpperCase()] = entry;
    }
    const norm = normalizeName(name);
    if (norm) {
      byName[norm] = entry;
    }
  }

  const csvLines = [
    'id,code,name,released_at,prereleased_at',
    ...list.map((r) =>
      [
        csvEscape(r.id),
        csvEscape(r.code),
        csvEscape(r.name),
        csvEscape(r.released_at),
        csvEscape(r.prereleased_at),
      ].join(','),
    ),
  ];
  await fs.writeFile(SETS_CSV_PATH, `${csvLines.join('\n')}\n`, 'utf8');
  await fs.writeFile(
    SETS_JSON_PATH,
    `${JSON.stringify({byCode, byName, sets: list}, null, 2)}\n`,
    'utf8',
  );

  console.log(`Lorcana sets sync complete: total_sets=${list.length}`);
}

main().catch((err) => {
  console.error('sync-lorcana-sets failed:', err);
  process.exit(1);
});
