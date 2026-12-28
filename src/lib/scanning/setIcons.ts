import {findMtgSetSymbol} from '@/src/lib/scanning/mtgSetSymbols';
import {findPokemonSetSymbol} from '@/src/lib/scanning/pokemonSetSymbols';

export interface CardSetIconResult {
  iconUrl: string;
  label: string;
  source: 'local_pokemon_png' | 'local_mtg_svg' | 'catalog_url';
}

/**
 * Resolves a 16x16 set icon for any supported DeckLedger game:
 * - Pokémon: resolves against the 198 bundled local PNGs first.
 * - Magic: The Gathering (MTG): resolves against the local Scryfall SVG set symbols.
 * - Other games: uses a cached/official catalog icon URL when available.
 * Returns `null` cleanly when no icon is available so tables never render broken images.
 */
export function getCardSetIcon(
  game: string | null | undefined,
  setCodeOrName: string | null | undefined,
  releaseYear?: number | null,
  fallbackCatalogIconUrl?: string | null,
): CardSetIconResult | null {
  const normalizedGame = (game ?? '').trim().toLowerCase();
  if (normalizedGame.includes('pok')) {
    const sym = findPokemonSetSymbol(setCodeOrName, releaseYear);
    if (sym) {
      return {
        iconUrl: sym.symbolUrl,
        label: sym.setName,
        source: 'local_pokemon_png',
      };
    }
  }

  if (normalizedGame.includes('magic') || normalizedGame === 'mtg') {
    const mtgSym = findMtgSetSymbol(setCodeOrName, releaseYear);
    if (mtgSym) {
      return {
        iconUrl: mtgSym.symbolUrl,
        label: mtgSym.name,
        source: 'local_mtg_svg',
      };
    }
  }

  const trimmedFallback = (fallbackCatalogIconUrl ?? '').trim();
  if (trimmedFallback) {
    return {
      iconUrl: trimmedFallback,
      label: (setCodeOrName ?? game ?? 'Set').trim(),
      source: 'catalog_url',
    };
  }

  return null;
}
