import {describe, expect, it} from 'vitest';
import {
  formatFinishLabel,
  formatImageQualityLabel,
  formatPlatformLabel,
  formatRepricingStrategyLabel,
  formatRoundingModeLabel,
  formatSessionStatusLabel,
} from '@/src/lib/merchantLabels';

describe('merchantLabels', () => {
  it('maps finish enum values to merchant-facing labels', () => {
    expect(formatFinishLabel('normal')).toBe('Non-Foil');
    expect(formatFinishLabel('holo')).toBe('Holo / Foil');
    expect(formatFinishLabel('reverse_holo')).toBe('Reverse Holo');
    expect(formatFinishLabel('etched')).toBe('Etched Foil');
    expect(formatFinishLabel('foil')).toBe('Foil');
    expect(formatFinishLabel('special_rainbow')).toBe('Special Rainbow');
  });

  it('maps image quality values and locked values to readable labels', () => {
    expect(formatImageQualityLabel('clear')).toBe('Clear image');
    expect(formatImageQualityLabel('good')).toBe('Good');
    expect(formatImageQualityLabel('glare')).toBe('Glare detected');
    expect(formatImageQualityLabel('poor')).toBe('Poor lighting');
    expect(formatImageQualityLabel('unknown')).toBe('Needs review');
    expect(formatImageQualityLabel('unknown (lock)')).toBe('Needs review');
    expect(formatImageQualityLabel('glare (lock)')).toBe('Glare detected');
  });

  it('maps repricing strategies and supports unknown fallbacks', () => {
    expect(formatRepricingStrategyLabel('pct_above')).toBe('% Above Market');
    expect(formatRepricingStrategyLabel('pct above')).toBe('% Above Market');
    expect(formatRepricingStrategyLabel('pct_below')).toBe('% Below Market');
    expect(formatRepricingStrategyLabel('fixed_above')).toBe('Fixed Above Market');
    expect(formatRepricingStrategyLabel('fixed_below')).toBe('Fixed Below Market');
    expect(formatRepricingStrategyLabel('match_market')).toBe('Match Market');
    expect(formatRepricingStrategyLabel('custom_unknown')).toBe('Custom Unknown');
  });

  it('maps rounding, platform, and session status values', () => {
    expect(formatRoundingModeLabel('nearest_cent')).toBe('Nearest cent');
    expect(formatRoundingModeLabel('unknown_mode')).toBe('Unknown Mode');
    expect(formatPlatformLabel('ebay')).toBe('eBay');
    expect(formatPlatformLabel('tcgplayer')).toBe('TCGplayer');
    expect(formatSessionStatusLabel('accepted')).toBe('Accepted');
    expect(formatSessionStatusLabel('draft')).toBe('Draft');
  });
});
