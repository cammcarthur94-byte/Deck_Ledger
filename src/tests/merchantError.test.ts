import {describe, expect, it} from 'vitest';
import {formatMerchantError, sanitizeErrorDetails} from '@/src/lib/errors/merchantError';

describe('formatMerchantError', () => {
  it('maps session and auth errors to a plain reconnect message and keeps sanitized details', () => {
    const result = formatMerchantError(
      new Error('HTTP 401 Unauthorized: JWT expired, refresh_token=super-secret-123'),
      'Could not save changes.',
    );
    expect(result.summary).toBe('Session expired — please reconnect your account.');
    expect(result.summary).not.toContain('401');
    expect(result.details).toContain('HTTP 401 Unauthorized');
    expect(result.details).not.toContain('super-secret-123');
  });

  it('maps HTTP 500 JSON errors to a plain server message and preserves raw details', () => {
    const result = formatMerchantError(
      new Error('HTTP 500: Unexpected token < in JSON at position 0'),
      'Could not save changes.',
    );
    expect(result.summary).toBe('The server had a problem. Please try again.');
    expect(result.summary).not.toMatch(/HTTP|JSON|500/);
    expect(result.details).toContain('Unexpected token');
  });

  it('maps network and JSON parse errors without leaking jargon to the summary', () => {
    expect(formatMerchantError(new Error('Failed to fetch'), 'Fallback').summary).toBe(
      'Could not reach the server. Please try again.',
    );
    expect(
      formatMerchantError(new Error('Unexpected token } in JSON'), 'Fallback').summary,
    ).toBe('The server returned an unexpected response. Please try again.');
    const unknown = formatMerchantError(new Error('HTTP 418 teapot error'), 'Could not finish.');
    expect(unknown.summary).toBe('Could not finish.');
    expect(unknown.details).toBe('HTTP 418 teapot error');
  });

  it('sanitizes bearer tokens, API keys, and JWTs from details', () => {
    const raw =
      'Authorization: Bearer abc.def.ghi access_token=secret123 apikey=key456 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk';
    const sanitized = sanitizeErrorDetails(raw);
    expect(sanitized).not.toContain('abc.def.ghi');
    expect(sanitized).not.toContain('secret123');
    expect(sanitized).not.toContain('key456');
    expect(sanitized).not.toContain('eyJhbGci');
    expect(sanitized).toContain('[redacted]');
  });
});
