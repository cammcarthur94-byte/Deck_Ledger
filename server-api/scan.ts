import type {Request, Response} from 'express';
import {consumeOrgScanQuota, refundOrgScanQuota} from '../src/lib/billing/serverQuota';
import {convertAmount} from '../src/lib/currency';
import {GeminiScannerError, runCardScan} from '../src/lib/gemini/server';
import {
  authorizeOrgMemberRequest,
  getServiceSupabase,
} from '../src/lib/marketplaces/serverClient';
import {reportError} from '../src/lib/observability/reportError';
import {resolveMarketPriceQuote} from '../src/lib/pricing/router';
import {
  extractCardNumberNumerator,
  verifyCardAgainstCatalog,
} from '../src/lib/scanning/catalogVerifier';
import {resolveFinishLock} from '../src/lib/scanning/foil-detection';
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

  const dup = checkDuplicateScanInMemory<Record<string, unknown>>({
    orgId,
    sessionId,
    imageHash,
    idempotencyKey,
  });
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

  try {
    let result = await withTimeout(
      runCardScan({
        crops: validation.data.crops,
        isComposite: validation.data.isComposite,
        includedRegions: validation.data.includedRegions,
        catalogFinishes: validation.data.catalogFinishes,
      }),
      25_000,
      'Card recognition timed out after 25s. Please try again.',
    );

    const catalogVerification = await verifyCardAgainstCatalog({
      game: result.game,
      setCode: result.setCode,
      collectorNumber: result.collectorNumber,
      cardName: result.cardName,
      setName: result.setName,
      rarity: result.rarity,
      language: result.language,
    });
    if (catalogVerification.matched && catalogVerification.record) {
      const rec = catalogVerification.record;
      const finishLock = resolveFinishLock({
        game: rec.game || result.game,
        rarity: rec.rarity ?? result.rarity,
        cardName: rec.cardName || result.cardName,
        rawFinish: result.finish,
        imageQuality: result.imageQuality,
        catalogFinishes: rec.allowedFinishes ?? validation.data.catalogFinishes,
      });
      result = {
        ...result,
        game: rec.game || result.game,
        cardName: rec.cardName || result.cardName,
        setCode: rec.setCode || result.setCode,
        setName: rec.setName || result.setName,
        collectorNumber: rec.collectorNumber || result.collectorNumber,
        rarity: rec.rarity ?? result.rarity,
        year: rec.year ?? result.year,
        language: rec.language ?? result.language,
        finish: finishLock.finish,
        allowedFinishes: finishLock.allowedFinishes,
        autoLocked: finishLock.autoLocked,
        needsFinishReview: finishLock.needsFinishReview,
        marketPrice: rec.marketPrice ?? result.marketPrice,
        scanMeta: result.scanMeta
          ? {...result.scanMeta, catalogMatched: true}
          : undefined,
      };
      console.info('[DeckLedger:CatalogMatch]', {
        route: 'api/scan',
        source: catalogVerification.source,
        game: result.game,
        name: result.cardName,
        set_code: result.setCode,
        set_name: result.setName,
        collector_number: result.collectorNumber,
        rarity: result.rarity,
        language: result.language,
        finish: result.finish,
      });
    } else {
      console.info('[DeckLedger:CatalogMiss]', {
        route: 'api/scan',
        game: result.game,
        name: result.cardName,
        set_code: result.setCode,
        collector_number: result.collectorNumber,
        mismatchReason: catalogVerification.mismatchReason,
      });
    }

    let finalMarketPrice = result.marketPrice;
    let priceSource: string | null = result.scanMeta?.catalogMatched ? 'catalog_cache' : null;
    let resolvedMarketQuote: Awaited<ReturnType<typeof resolveMarketPriceQuote>>['quote'] = null;

    if (!finalMarketPrice || finalMarketPrice <= 0) {
      const priceRes = await resolveMarketPriceQuote(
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
      );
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
      }
    }

    const enrichedResult = {
      ...result,
      cardNumberNumerator: extractCardNumberNumerator(result.collectorNumber),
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

    const payload = {
      mode: validation.data.mode,
      cropsSent: validation.data.isComposite
        ? (validation.data.includedRegions ?? ['composite'])
        : validation.data.crops.map((c) => c.region),
      result: enrichedResult,
      scanMeta: enrichedResult.scanMeta,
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
