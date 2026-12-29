import type {Request, Response} from 'express';
import {consumeOrgScanQuota, refundOrgScanQuota} from '../src/lib/billing/serverQuota';
import {convertAmount} from '../src/lib/currency';
import {
  EXTERNAL_FETCH_TIMEOUT_MS,
  GeminiScannerError,
  PASS1_TIMEOUT_MS,
  PASS2_TIMEOUT_MS,
  resolveCatalogAndVisualVerification,
  runCardScan,
  withSoftTimeout,
} from '../src/lib/gemini/server';
import {
  authorizeOrgMemberRequest,
  getServiceSupabase,
} from '../src/lib/marketplaces/serverClient';
import {reportError} from '../src/lib/observability/reportError';
import {resolveMarketPriceQuote} from '../src/lib/pricing/router';
import {
  extractCardNumberNumerator,
  parseCollectorNumber,
} from '../src/lib/scanning/catalogVerifier';
import {validateScanPayload} from '../src/lib/scanning/requestValidation';
import {
  checkDuplicateScanInMemory,
  computeImageContentHash,
  recordCompletedScanInMemory,
} from '../src/lib/scanning/scanGuardrails';

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new GeminiScannerError(message, 504)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const orgId = typeof body.orgId === 'string' && body.orgId.trim() ? body.orgId.trim() : 'default-org';

  const supabase = getServiceSupabase();
  if (supabase) {
    if (typeof body.orgId !== 'string' || !body.orgId.trim()) {
      res.status(400).json({error: 'orgId is required.'});
      return;
    }
    const auth = await authorizeOrgMemberRequest({
      supabase,
      authHeader: req.headers?.authorization,
      orgId,
    });
    if (!auth.ok) {
      res.status(auth.status).json({error: auth.error});
      return;
    }
  }

  const validation = validateScanPayload(req.body);
  if (!validation.ok) {
    res.status(validation.status).json({error: validation.error});
    return;
  }

  const sessionId = typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : null;
  const planTier = typeof body.planTier === 'string' ? body.planTier : 'starter';
  const idempotencyHeader = req.headers?.['idempotency-key'];
  const idempotencyKey =
    typeof idempotencyHeader === 'string'
      ? idempotencyHeader
      : typeof body.idempotencyKey === 'string'
        ? body.idempotencyKey
        : null;

  const imageHash = computeImageContentHash(
    validation.data.crops.map((c) => c.base64Data),
  );

  // Only deduplicate retries by per-capture idempotencyKey so 5+ physical copies
  // of the same card in a single batch are never dropped.
  const dup = idempotencyKey
    ? checkDuplicateScanInMemory<Record<string, unknown>>({
        orgId,
        sessionId,
        idempotencyKey,
      })
    : {duplicate: false, key: '', existingResult: undefined};
  if (dup.duplicate && dup.existingResult) {
    res.status(200).json({
      ...dup.existingResult,
      duplicate: true,
    });
    return;
  }

  if (typeof body.remainingScans === 'number' && body.remainingScans <= 0) {
    res.status(402).json({
      code: 'SCAN_QUOTA_EXCEEDED',
      error:
        "You've reached this month's scan limit. Existing inventory, orders, and analytics are still available — add a $5 scan pack or upgrade your plan to keep scanning.",
      monthly_cap: 0,
      scans_used: 0,
      bonus_balance: 0,
    });
    return;
  }

  const quota = await consumeOrgScanQuota({
    orgId,
    planTier,
    supabase,
  });
  if (!quota.allowed) {
    res.status(402).json({
      code: 'SCAN_QUOTA_EXCEEDED',
      error:
        "You've reached this month's scan limit. Existing inventory, orders, and analytics are still available — add a $5 scan pack or upgrade your plan to keep scanning.",
      monthly_cap: quota.monthly_cap,
      scans_used: quota.scans_used,
      bonus_balance: quota.bonus_balance,
    });
    return;
  }

  const serverStartMs = Date.now();
  const cropMs =
    typeof body.cropMs === 'number' && Number.isFinite(body.cropMs) && body.cropMs >= 0
      ? Math.round(body.cropMs)
      : 0;
  try {
    const pass1StartMs = Date.now();
    const pass1Result = await runCardScan({
      crops: validation.data.crops,
      isComposite: validation.data.isComposite,
      includedRegions: validation.data.includedRegions,
      catalogFinishes: validation.data.catalogFinishes,
      skipPass2Escalation: true,
      pass1TimeoutMs: PASS1_TIMEOUT_MS,
      catalogTimeoutMs: EXTERNAL_FETCH_TIMEOUT_MS,
      batchHints: validation.data.batchHints,
    });
    const pass1Ms = Date.now() - pass1StartMs;

    let verification: Awaited<ReturnType<typeof resolveCatalogAndVisualVerification>>;
    try {
      verification = await resolveCatalogAndVisualVerification({
        result: pass1Result,
        crops: validation.data.crops,
        catalogFinishes: validation.data.catalogFinishes,
        supabase,
        route: 'api/scan',
        catalogTimeoutMs: EXTERNAL_FETCH_TIMEOUT_MS,
        pass2TimeoutMs: PASS2_TIMEOUT_MS,
      });
    } catch (verifyErr) {
      console.warn('[DeckLedger:ScanVerifyFallback] saving Pass 1 partial result', {
        message: verifyErr instanceof Error ? verifyErr.message : String(verifyErr),
      });
      verification = {
        result: {
          ...pass1Result,
          catalogVerified: false,
          verificationMethod: 'needs_review',
          diagnosticReason: pass1Result.diagnosticReason || 'Needs Review — Slow response',
        },
        catalogVerification: {
          matched: false,
          source: 'none',
          record: null,
          mismatchReason: null,
          priceStale: false,
        },
        candidatePrintings: [],
        timings: {
          catalogAndSanityMs: 0,
          pass2VisualChoiceMs: 0,
        },
      };
    }
    let result = verification.result;

    const skipPricing = body.skipPricing === true;
    let finalMarketPrice = result.marketPrice;
    let priceSource: string | null = result.scanMeta?.catalogMatched ? 'catalog_cache' : null;
    let resolvedMarketQuote: Awaited<ReturnType<typeof resolveMarketPriceQuote>>['quote'] = null;
    let pricingMs = 0;

    if (!skipPricing && (!finalMarketPrice || finalMarketPrice <= 0)) {
      const pricingStartMs = Date.now();
      let priceRes: Awaited<ReturnType<typeof resolveMarketPriceQuote>>;
      try {
        priceRes = await withSoftTimeout(
          resolveMarketPriceQuote(
            {
              game: result.game,
              cardName: result.cardName,
              setCode: result.setCode,
              setName: result.setName,
              cardNumber: result.collectorNumber,
              finish: result.finish,
              language: result.language,
            },
            {supabase, allowEnglishRefFallback: true},
          ),
          EXTERNAL_FETCH_TIMEOUT_MS,
          {quote: null, card_key: '', from_cache: false, missing_reason: 'upstream_unavailable'},
          'resolveMarketPriceQuote(api/scan)',
        );
      } catch (priceErr) {
        console.warn('[DeckLedger:ScanPricingFallback] continuing without price', {
          message: priceErr instanceof Error ? priceErr.message : String(priceErr),
        });
        priceRes = {
          quote: null,
          card_key: '',
          from_cache: false,
          missing_reason: 'upstream_unavailable',
        };
      }
      pricingMs = Date.now() - pricingStartMs;
      resolvedMarketQuote = priceRes.quote;
      console.info('[DeckLedger:ScanPricing]', {
        route: 'api/scan',
        game: result.game,
        name: result.cardName,
        set_code: result.setCode,
        collector_number: result.collectorNumber,
        numerator: extractCardNumberNumerator(result.collectorNumber),
        finish: result.finish,
        language: result.language,
        source: priceRes.quote?.source ?? null,
        is_en_ref: priceRes.quote?.is_en_ref ?? false,
        amount_raw: priceRes.quote?.amount_raw ?? null,
        currency_raw: priceRes.quote?.currency_raw ?? null,
        missing_reason: priceRes.missing_reason ?? null,
      });
      if (priceRes.quote && priceRes.quote.amount_raw > 0) {
        if (priceRes.quote.currency_raw === 'USD') {
          finalMarketPrice = priceRes.quote.amount_raw;
        } else if (priceRes.quote.currency_raw === 'EUR' || priceRes.quote.currency_raw === 'CAD') {
          finalMarketPrice =
            convertAmount(priceRes.quote.amount_raw, priceRes.quote.currency_raw, 'USD') ??
            priceRes.quote.amount_raw;
        } else {
          finalMarketPrice = Math.round(priceRes.quote.amount_raw * 1.27 * 100) / 100;
        }
        priceSource = priceRes.quote.source;
      } else if (
        result.verificationMethod === 'needs_review' &&
        !result.diagnosticReason
      ) {
        result = {
          ...result,
          diagnosticReason: 'Needs Review — Needs Price',
        };
      }
    }

    const parsedCollector = parseCollectorNumber(result.collectorNumber);
    const enrichedResult = {
      ...result,
      cardNumberNumerator: parsedCollector.card_number_numerator,
      cardNumberDenominator: parsedCollector.card_number_denominator,
      marketPrice: finalMarketPrice,
      marketQuote: resolvedMarketQuote,
      scanMeta: result.scanMeta
        ? {
            ...result.scanMeta,
            ...(priceSource ? {priceSource} : {}),
            ...(resolvedMarketQuote ? {marketQuote: resolvedMarketQuote} : {}),
          }
        : undefined,
    };

    const totalServerMs = Date.now() - serverStartMs;
    const timings = {
      upload_prep_ms: cropMs,
      pass1_ms: pass1Ms,
      catalog_ms: verification.timings.catalogAndSanityMs,
      pass2_ms: verification.timings.pass2VisualChoiceMs,
      cropMs,
      pass1Ms,
      catalogAndSanityMs: verification.timings.catalogAndSanityMs,
      pass2VisualChoiceMs: verification.timings.pass2VisualChoiceMs,
      pricingMs,
      totalServerMs,
    };
    console.info(
      `[scan-timing] upload_prep_ms=${cropMs} pass1_ms=${pass1Ms} catalog_ms=${verification.timings.catalogAndSanityMs} pass2_ms=${verification.timings.pass2VisualChoiceMs} price_ms=${pricingMs} total_ms=${totalServerMs}`,
    );

    const payload = {
      mode: validation.data.mode,
      clientScanId: validation.data.clientScanId,
      cropsSent: validation.data.isComposite
        ? (validation.data.includedRegions ?? ['composite'])
        : validation.data.crops.map((c) => c.region),
      result: enrichedResult,
      scanMeta: enrichedResult.scanMeta,
      timings,
      quotaRemaining:
        Math.max(0, quota.monthly_cap - quota.scans_used) + quota.bonus_balance,
      quotaUsagePct: quota.usage_pct,
    };

    recordCompletedScanInMemory({
      orgId,
      sessionId,
      imageHash,
      idempotencyKey,
      result: payload,
    });

    res.status(200).json(payload);
  } catch (err) {
    const isClientUploadError = err instanceof GeminiScannerError && err.status >= 400 && err.status < 500;
    if (!isClientUploadError) {
      await refundOrgScanQuota({orgId, source: quota.source, supabase});
    }
    reportError(err, 'api/scan', {orgId, sessionId});
    if (err instanceof GeminiScannerError) {
      res.status(err.status).json({error: err.message});
      return;
    }
    const status = (err as {status?: number})?.status;
    if (status === 429) {
      res.status(429).json({error: 'Gemini rate limit reached. Please retry in a moment.'});
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unexpected server error during card scan.',
    });
  }
}
