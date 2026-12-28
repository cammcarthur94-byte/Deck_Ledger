#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Pulls open-source Flesh and Blood set data from the-fab-cube/flesh-and-blood-cards
 * (main branch raw URL — no API key required).
 */
const FAB_SETS_JSON_URL =
  'https://raw.githubusercontent.com/the-fab-cube/flesh-and-blood-cards/main/json/english/set.json';
const FAB_SETS_CSV_URL =
  'https://raw.githubusercontent.com/the-fab-cube/flesh-and-blood-cards/main/csvs/english/set.csv';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'fab-references');
const SETS_CSV_PATH = path.join(OUT_DIR, 'sets_index.csv');
const SETS_JSON_PATH = path.join(ROOT, 'src', 'data', 'fab-sets-map.json');

function csvEscape(value) {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function parseCsvLine(line) {
  const cells = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

async function fetchFabSets() {
  const headers = {'User-Agent': 'DeckLedger/1.0', Accept: 'application/json, text/csv'};
  const jsonRes = await fetch(FAB_SETS_JSON_URL, {headers});
  if (jsonRes.ok) {
    const data = await jsonRes.json();
    if (Array.isArray(data)) {
      return data.map((s) => ({
        set_code: String(s?.id ?? s?.set_code ?? '').trim().toUpperCase(),
        name: String(s?.name ?? '').trim(),
        unique_id: String(s?.unique_id ?? '').trim(),
      }));
    }
  }

  console.warn(
    `JSON endpoint returned HTTP ${jsonRes.status}, falling back to CSV: ${FAB_SETS_CSV_URL}`,
  );
  const csvRes = await fetch(FAB_SETS_CSV_URL, {headers});
  if (!csvRes.ok) {
    throw new Error(
      `Failed to fetch FaB sets from both JSON (${jsonRes.status}) and CSV (${csvRes.status})`,
    );
  }
  const csvText = await csvRes.text();
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length <= 1) {
    throw new Error('FaB set.csv returned no data rows');
  }
  const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idIdx = header.indexOf('id') !== -1 ? header.indexOf('id') : header.indexOf('set_code');
  const nameIdx = header.indexOf('name');
  const uidIdx = header.indexOf('unique_id');
  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i]);
    rows.push({
      set_code: String(cols[idIdx] ?? '').trim().toUpperCase(),
      name: String(cols[nameIdx] ?? '').trim(),
      unique_id: uidIdx >= 0 ? String(cols[uidIdx] ?? '').trim() : '',
    });
  }
  return rows;
}

async function main() {
  await fs.mkdir(OUT_DIR, {recursive: true});
  await fs.mkdir(path.dirname(SETS_JSON_PATH), {recursive: true});

  console.log(`Fetching Flesh and Blood sets from ${FAB_SETS_JSON_URL}...`);
  const rawSets = await fetchFabSets();

  const csvLines = ['set_code,name,unique_id'];
  const setsMap = {};

  for (const s of rawSets) {
    const setCode = String(s.set_code ?? '').trim().toUpperCase();
    const name = String(s.name ?? '').trim();
    const uniqueId = String(s.unique_id ?? '').trim();

    if (!setCode || !name) continue;

    csvLines.push([csvEscape(setCode), csvEscape(name), csvEscape(uniqueId)].join(','));

    if (!setsMap[setCode]) {
      setsMap[setCode] = {
        set_code: setCode,
        name,
        unique_id: uniqueId || null,
      };
    }
  }

  await fs.writeFile(SETS_CSV_PATH, `${csvLines.join('\n')}\n`, 'utf8');
  await fs.writeFile(SETS_JSON_PATH, `${JSON.stringify(setsMap, null, 2)}\n`, 'utf8');

  console.log(
    `Synced ${Object.keys(setsMap).length} Flesh and Blood sets -> ${path.relative(ROOT, SETS_CSV_PATH)} & ${path.relative(ROOT, SETS_JSON_PATH)}`,
  );
}

main().catch((err) => {
  console.error('sync-fab-sets failed:', err);
  process.exitCode = 1;
});
