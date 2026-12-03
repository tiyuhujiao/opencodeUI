import { describe, expect, it } from 'vitest';
import { formatUsageCost, formatUsageTokens } from '../webview-ui/src/usageFormatting';

describe('usage amount formatting', () => {
  it('preserves explicit zero costs and avoids displaying tiny positive costs as zero', () => {
    expect(formatUsageCost(0)).toBe('$0.00');
    expect(formatUsageCost(0.00000000123)).toBe('$1.23E-9');
  });

  it('rounds partial service cost totals down so they remain lower bounds', () => {
    expect(formatUsageCost(0.0000016, true)).toBe('$0.000001');
    expect(formatUsageCost(1.2345679, true)).toBe('$1.234567');
    expect(formatUsageCost(0.000000001239, true)).toBe('$1.23E-9');
    expect(formatUsageCost(0.0000016)).toBe('$0.000002');
  });

  it('rounds partial token values down without changing complete integer totals', () => {
    expect(formatUsageTokens(1.9, 'en', true)).toBe('1');
    expect(formatUsageTokens(123456, 'en')).toBe('123,456');
  });
});
