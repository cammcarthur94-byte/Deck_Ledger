import type {
  CsvColumnMapping,
  CsvImportDataset,
  LocationCsvColumnMapping,
  SalesCsvColumnMapping,
} from '@/src/lib/inventory/csvImporter';

export interface SavedCsvMappingProfile {
  id: string;
  name: string;
  dataset: CsvImportDataset;
  mapping: CsvColumnMapping | SalesCsvColumnMapping | LocationCsvColumnMapping;
  createdAt: string;
}

function getStorageKey(orgId: string): string {
  return `deckledger_csv_mapping_profiles_${orgId}`;
}

export function loadSavedMappingProfiles(orgId: string): SavedCsvMappingProfile[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(getStorageKey(orgId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedCsvMappingProfile[]) : [];
  } catch {
    return [];
  }
}

export function saveMappingProfile(
  orgId: string,
  profile: Omit<SavedCsvMappingProfile, 'id' | 'createdAt'>,
): SavedCsvMappingProfile[] {
  const existing = loadSavedMappingProfiles(orgId);
  const next: SavedCsvMappingProfile = {
    id: crypto.randomUUID(),
    name: profile.name.trim(),
    dataset: profile.dataset,
    mapping: profile.mapping,
    createdAt: new Date().toISOString(),
  };
  const updated = [next, ...existing.filter((p) => p.name.toLowerCase() !== next.name.toLowerCase())];
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(getStorageKey(orgId), JSON.stringify(updated));
    } catch {
      // Non-fatal
    }
  }
  return updated;
}

export function deleteMappingProfile(orgId: string, profileId: string): SavedCsvMappingProfile[] {
  const updated = loadSavedMappingProfiles(orgId).filter((p) => p.id !== profileId);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(getStorageKey(orgId), JSON.stringify(updated));
    } catch {
      // Non-fatal
    }
  }
  return updated;
}
