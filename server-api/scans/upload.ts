import type {Request, Response} from 'express';
import {consumeOrgScanQuota, refundOrgScanQuota} from '../../src/lib/billing/serverQuota';
import {GeminiScannerError, runCardScan} from '../../src/lib/gemini/server';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import {convertAmount} from '../../src/lib/currency';
import {resolveMarketPriceQuote} from '../../src/lib/pricing/router';
import {
  evaluateCatalogCrossCheck,
  extractCardNumberNumerator,
  findCandidatePrintingsByName,
  verifyCardAgainstCatalog,
} from '../../src/lib/scanning/catalogVerifier';
import {resolveFinishLock} from '../../src/lib/scanning/foil-detection';
import {
  upsertInMemoryBatchScanItem,
  validatePairingCredential,
} from '../../src/lib/scanning/pairingStore';
import {validateScanPayload} from '../../src/lib/scanning/requestValidation';
import {
  isSportsFrontOnlyGame,
  type RoiRegionSpec,
} from '../../src/lib/scanning/roiProfiles';
import {
  checkSlidingWindowRateLimit,
  getClientIp,
  getScanUploadRateLimitPerMinute,
} from '../../src/lib/security/rateLimiter';
import type {ScanItem} from '../../src/types/domain';

const GEMINI_TIMEOUT_MS = 12_000;

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new GeminiScannerError(message, 504)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const pairingToken =
    typeof body.pairingToken === 'string' ? body.pairingToken.trim() : '';

  if (!pairingToken) {
    res.status(401).json({error: 'pairingToken is required.'});
    return;
  }

  const uploadLimit = getScanUploadRateLimitPerMinute();
  const clientIp = getClientIp(req);
  const rl = checkSlidingWindowRateLimit({
    key: `upload:${pairingToken}:${clientIp}`,
    maxRequests: uploadLimit,
  });
  if (!rl.allowed) {
    if (typeof res.setHeader === 'function') {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
    }
    res.status(429).json({
      error: `Rate limit exceeded (${uploadLimit} uploads/minute). Retry in ${rl.retryAfterSeconds}s.`,
      retryAfterSeconds: rl.retryAfterSeconds,
    });
    return;
  }

  const supabase = getServiceSupabase();

  // 1. Single source of truth: derive org_id and batch_id strictly from validated pairing_token
  const pairing = await validatePairingCredential({token: pairingToken, supabase});
  if (!pairing.ok) {
    res.status(pairing.status).json({error: pairing.error});
    return;
  }
  if (pairing.session.status === 'paused') {
    res.status(409).json({error: 'Session is currently paused.'});
    return;
  }

  const orgId = pairing.session.org_id;
  const batchId = pairing.session.batch_id;

  const validation = validateScanPayload(body);
  if (!validation.ok) {
    res.status(validation.status).json({error: validation.error});
    return;
  }

  // 2. Enforce atomic monthly scan quota
  const quota = await consumeOrgScanQuota({orgId, supabase});
  if (!quota.allowed) {
    res.status(402).json({
      code: 'SCAN_QUOTA_EXCEEDED',
      error:
        "You've reached this month's scan limit. Existing inventory, orders, and analytics remain accessible — add a $5 scan pack or upgrade to keep scanning.",
      monthly_cap: quota.monthly_cap,
      scans_used: quota.scans_used,
      bonus_balance: quota.bonus_balance,
    });
    return;
  }

  // 3. Insert initial status: 'processing' row BEFORE calling Gemini Vision
  const scanItemId =
    typeof body.clientItemId === 'string' && body.clientItemId.trim()
      ? body.clientItemId.trim()
      : crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const firstCrop = validation.data.crops[0];
  const previewDataUrl =
    typeof body.previewDataUrl === 'string' && body.previewDataUrl.startsWith('data:')
      ? body.previewDataUrl
      : firstCrop
        ? `data:${firstCrop.mimeType};base64,${firstCrop.base64Data}`
        : null;

  const processingRow: ScanItem = {
    id: scanItemId,
    org_id: orgId,
    session_id: batchId,
    batch_id: batchId,
    inventory_item_id: null,
    assigned_bin_id: null,
    category: 'Trading Cards',
    title: 'Processing...',
    set_name: '',
    card_number: '',
    condition: 'NM',
    confidence: 0,
    estimated_price: 0,
    status: 'processing',
    diagnostic_reason: null,
    raw_ai_payload: {},
    image_url: previewDataUrl,
    created_at: nowIso,
    updated_at: nowIso,
  };

  if (supabase) {
    let {error: insertErr} = await supabase.from('scan_items').insert({
      id: processingRow.id,
      org_id: processingRow.org_id,
      session_id: processingRow.session_id,
      batch_id: processingRow.batch_id,
      category: processingRow.category,
      title: processingRow.title,
      set_name: processingRow.set_name,
      card_number: processingRow.card_number,
      condition: processingRow.condition,
      confidence: processingRow.confidence,
      estimated_price: processingRow.estimated_price,
      status: processingRow.status,
      raw_ai_payload: processingRow.raw_ai_payload,
      image_url: processingRow.image_url,
    });
    if (insertErr && /batch_id|scan_items_status_check/i.test(insertErr.message)) {
      const fallbackInsert = await supabase.from('scan_items').insert({
        id: processingRow.id,
        org_id: processingRow.org_id,
        session_id: processingRow.session_id,
        category: processingRow.category,
        title: processingRow.title,
        set_name: processingRow.set_name,
        card_number: processingRow.card_number,
        condition: processingRow.condition,
        confidence: processingRow.confidence,
        estimated_price: processingRow.estimated_price,
        status: 'pending',
        raw_ai_payload: processingRow.raw_ai_payload,
        image_url: processingRow.image_url,
      });
      insertErr = fallbackInsert.error;
    }
    if (insertErr) {
      console.error('[DeckLedger:ScanUpload] scan_items insert failed', {
        scanItemId: processingRow.id,
        session_id: processingRow.session_id,
        batch_id: processingRow.batch_id,
        status: processingRow.status,
        error: insertErr.message,
      });
      await refundOrgScanQuota({orgId, source: quota.source, supabase});
      res.status(500).json({
        error: `Could not stage scan row in database: ${insertErr.message}`,
      });
      return;
    }
    console.info('[DeckLedger:ScanUpload] staged scan_items row', {
      scanItemId: processingRow.id,
      session_id: processingRow.session_id,
      status: processingRow.status,
    });
  } else {
    upsertInMemoryBatchScanItem(batchId, processingRow);
  }

  // 4. Call Gemini Vision with bounded 12s timeout + 1 retry on transient error
  //    Pass 1 uses single cropped full card; Pass 2 escalates with game-aware ROI strips
  const escalationCropsResolver = ({
    roiRegions,
  }: {
    game: string;
    roiRegions: RoiRegionSpec[];
  }) => {
    const wantedKeys = new Set(roiRegions.map((r) => r.regionKey));
    const matchedStrips = validation.data.crops.filter(
      (c) => c.region !== 'full' && wantedKeys.has(c.region),
    );
    if (matchedStrips.length > 0) {
      return matchedStrips;
    }
    return validation.data.crops.filter((c) => c.region !== 'full');
  };

  try {
    let aiResult;
    try {
      aiResult = await withTimeout(
        runCardScan({
          crops: validation.data.crops,
          backImage: validation.data.backImage,
          backRoiStrip: validation.data.backRoiStrip,
          isComposite: validation.data.isComposite,
          includedRegions: validation.data.includedRegions,
          catalogFinishes: validation.data.catalogFinishes,
          useSingleCropPass1: !validation.data.isComposite && !validation.data.backImage,
          escalationCropsResolver,
        }),
        GEMINI_TIMEOUT_MS,
        'Gemini Vision request timed out after 12 seconds.',
      );
    } catch (firstErr) {
      const retryable =
        firstErr instanceof GeminiScannerError
          ? firstErr.status >= 500 || firstErr.status === 429
          : true;
      if (!retryable) throw firstErr;

      aiResult = await withTimeout(
        runCardScan({
          crops: validation.data.crops,
          backImage: validation.data.backImage,
          backRoiStrip: validation.data.backRoiStrip,
          isComposite: validation.data.isComposite,
          includedRegions: validation.data.includedRegions,
          catalogFinishes: validation.data.catalogFinishes,
          useSingleCropPass1: !validation.data.isComposite && !validation.data.backImage,
          escalationCropsResolver,
        }),
        GEMINI_TIMEOUT_MS,
        'Gemini Vision retry timed out after 12 seconds.',
      );
    }

    // 5. Strict catalog cross-verification + free pricing lookup
    const catalogVerification = await verifyCardAgainstCatalog({
      game: aiResult.game,
      setCode: aiResult.setCode,
      collectorNumber: aiResult.collectorNumber,
      cardName: aiResult.cardName,
      setName: aiResult.setName,
      rarity: aiResult.rarity,
      language: aiResult.language,
    });

    if (catalogVerification.matched && catalogVerification.record) {
      const rec = catalogVerification.record;
      const finishLock = resolveFinishLock({
        game: rec.game || aiResult.game,
        rarity: rec.rarity ?? aiResult.rarity,
        cardName: rec.cardName || aiResult.cardName,
        rawFinish: aiResult.finish,
        imageQuality: aiResult.imageQuality,
        catalogFinishes: rec.allowedFinishes ?? validation.data.catalogFinishes,
      });
      aiResult = {
        ...aiResult,
        game: rec.game || aiResult.game,
        cardName: rec.cardName || aiResult.cardName,
        setCode: rec.setCode || aiResult.setCode,
        setName: rec.setName || aiResult.setName,
        collectorNumber: rec.collectorNumber || aiResult.collectorNumber,
        rarity: rec.rarity ?? aiResult.rarity,
        year: rec.year ?? aiResult.year,
        language: rec.language ?? aiResult.language,
        finish: finishLock.finish,
        allowedFinishes: finishLock.allowedFinishes,
        autoLocked: finishLock.autoLocked,
        needsFinishReview: finishLock.needsFinishReview,
        marketPrice: rec.marketPrice ?? aiResult.marketPrice,
      };
      console.info('[DeckLedger:CatalogMatch]', {
        route: 'api/scans/upload',
        scanItemId,
        source: catalogVerification.source,
        game: aiResult.game,
        name: aiResult.cardName,
        set_code: aiResult.setCode,
        set_name: aiResult.setName,
        collector_number: aiResult.collectorNumber,
        rarity: aiResult.rarity,
        language: aiResult.language,
        finish: aiResult.finish,
      });
    } else {
      console.info('[DeckLedger:CatalogMiss]', {
        route: 'api/scans/upload',
        scanItemId,
        game: aiResult.game,
        name: aiResult.cardName,
        set_code: aiResult.setCode,
        collector_number: aiResult.collectorNumber,
        mismatchReason: catalogVerification.mismatchReason,
      });
    }

    const priceRes = await resolveMarketPriceQuote(
      {
        game: aiResult.game,
        setCode: aiResult.setCode,
        setName: aiResult.setName,
        cardNumber: aiResult.collectorNumber,
        cardName: aiResult.cardName,
        language: aiResult.language,
        finish: aiResult.finish,
      },
      {supabase, allowEnglishRefFallback: true},
    );

    const hasMatchedCatalog = Boolean(priceRes.quote && priceRes.quote.amount_raw > 0);
    const resolvedUsdPrice = (() => {
      if (priceRes.quote && priceRes.quote.amount_raw > 0) {
        if (priceRes.quote.currency_raw === 'USD') return priceRes.quote.amount_raw;
        if (priceRes.quote.currency_raw === 'EUR' || priceRes.quote.currency_raw === 'CAD') {
          return (
            convertAmount(priceRes.quote.amount_raw, priceRes.quote.currency_raw, 'USD') ??
            priceRes.quote.amount_raw
          );
        }
        return Math.round(priceRes.quote.amount_raw * 1.27 * 100) / 100;
      }
      return aiResult.marketPrice ?? 0;
    })();

    console.info('[DeckLedger:ScanPricing]', {
      route: 'api/scans/upload',
      scanItemId,
      game: aiResult.game,
      name: aiResult.cardName,
      set_code: aiResult.setCode,
      collector_number: aiResult.collectorNumber,
      numerator: extractCardNumberNumerator(aiResult.collectorNumber),
      finish: aiResult.finish,
      language: aiResult.language,
      source: priceRes.quote?.source ?? null,
      is_en_ref: priceRes.quote?.is_en_ref ?? false,
      amount_raw: priceRes.quote?.amount_raw ?? null,
      currency_raw: priceRes.quote?.currency_raw ?? null,
      resolved_usd: resolvedUsdPrice,
      missing_reason: priceRes.missing_reason ?? null,
    });
    const shouldLookupCandidates =
      !aiResult.setCode ||
      catalogVerification.mismatchReason === 'set_number_name_mismatch' ||
      (!catalogVerification.matched && !hasMatchedCatalog);

    const candidatePrintings = shouldLookupCandidates
      ? await findCandidatePrintingsByName({
          game: aiResult.game,
          cardName: aiResult.cardName,
          supabase,
          limit: 6,
        })
      : [];

    const crossCheck = evaluateCatalogCrossCheck({
      cardName: aiResult.cardName,
      setCode: aiResult.setCode,
      collectorNumber: aiResult.collectorNumber,
      confidence: aiResult.confidence,
      needsFinishReview: aiResult.needsFinishReview,
      hasMarketQuote: hasMatchedCatalog,
      catalogVerification,
      candidatePrintings,
      aiDiagnosticReason: aiResult.diagnosticReason,
    });

    const finalStatus: ScanItem['status'] = crossCheck.status;
    const sportsFrontNote =
      !validation.data.backImage &&
      isSportsFrontOnlyGame(aiResult.game) &&
      !aiResult.collectorNumber
        ? 'No front card number present on sports card front.'
        : null;
    const diagnosticReason =
      [crossCheck.diagnosticReason, sportsFrontNote].filter(Boolean).join(' ') || null;

    const updatedPayload: ScanItem = {
      ...processingRow,
      category: aiResult.game,
      title: aiResult.cardName || 'Unidentified Card',
      set_name: aiResult.setName ?? aiResult.setCode ?? '',
      card_number: aiResult.collectorNumber ?? '',
      condition: aiResult.conditionEstimate || 'NM',
      confidence: aiResult.confidence,
      estimated_price: resolvedUsdPrice,
      status: finalStatus,
      diagnostic_reason: diagnosticReason,
      raw_ai_payload: {
        finish: aiResult.finish,
        allowedFinishes: aiResult.allowedFinishes,
        rarity: aiResult.rarity,
        year: aiResult.year,
        setCode: aiResult.setCode,
        card_number_numerator: extractCardNumberNumerator(aiResult.collectorNumber),
        printedSetCode: aiResult.printedSetCode ?? null,
        printedCardNumber: aiResult.printedCardNumber ?? null,
        printedCopyrightYear: aiResult.printedCopyrightYear ?? null,
        sportsDetails: aiResult.sportsDetails ?? null,
        twoSided: Boolean(validation.data.backImage),
        language: aiResult.language,
        languageConfidence: aiResult.languageConfidence,
        marketQuote: priceRes.quote ?? null,
        candidatePrintings: crossCheck.candidatePrintings,
        diagnosticReason,
      },
      updated_at: new Date().toISOString(),
    };

    if (supabase) {
      let {error: updateErr} = await supabase
        .from('scan_items')
        .update({
          category: updatedPayload.category,
          title: updatedPayload.title,
          set_name: updatedPayload.set_name,
          card_number: updatedPayload.card_number,
          condition: updatedPayload.condition,
          confidence: updatedPayload.confidence,
          estimated_price: updatedPayload.estimated_price,
          status: updatedPayload.status,
          diagnostic_reason: updatedPayload.diagnostic_reason,
          raw_ai_payload: updatedPayload.raw_ai_payload,
          updated_at: updatedPayload.updated_at,
        })
        .eq('id', scanItemId);
      if (updateErr && /diagnostic_reason|scan_items_status_check/i.test(updateErr.message)) {
        const legacyStatus = updatedPayload.status === 'matched' ? 'confirmed' : 'manual_review';
        const fallbackUpdate = await supabase
          .from('scan_items')
          .update({
            category: updatedPayload.category,
            title: updatedPayload.title,
            set_name: updatedPayload.set_name,
            card_number: updatedPayload.card_number,
            condition: updatedPayload.condition,
            confidence: updatedPayload.confidence,
            estimated_price: updatedPayload.estimated_price,
            status: legacyStatus,
            raw_ai_payload: updatedPayload.raw_ai_payload,
            updated_at: updatedPayload.updated_at,
          })
          .eq('id', scanItemId);
        updateErr = fallbackUpdate.error;
      }
      if (updateErr) {
        console.error('[DeckLedger:ScanUpload] scan_items update failed', {
          scanItemId,
          session_id: batchId,
          status: updatedPayload.status,
          error: updateErr.message,
        });
        res.status(500).json({
          error: `Could not save scan result to database: ${updateErr.message}`,
        });
        return;
      }
      console.info('[DeckLedger:ScanUpload] updated scan_items row', {
        scanItemId,
        session_id: batchId,
        status: updatedPayload.status,
      });
    } else {
      upsertInMemoryBatchScanItem(batchId, updatedPayload);
    }

    res.status(200).json({
      ok: true,
      item: updatedPayload,
      marketQuote: priceRes.quote,
    });
  } catch (err) {
    // Refund quota on upstream failure/timeout & mark row failed with readable reason
    await refundOrgScanQuota({orgId, source: quota.source, supabase});
    const reason =
      err instanceof Error ? err.message : 'Card recognition failed due to an upstream error.';
    const failedPayload: ScanItem = {
      ...processingRow,
      title: 'Scan Failed',
      status: 'failed',
      diagnostic_reason: reason,
      updated_at: new Date().toISOString(),
    };

    if (supabase) {
      await supabase
        .from('scan_items')
        .update({
          title: failedPayload.title,
          status: failedPayload.status,
          diagnostic_reason: failedPayload.diagnostic_reason,
          updated_at: failedPayload.updated_at,
        })
        .eq('id', scanItemId);
    } else {
      upsertInMemoryBatchScanItem(batchId, failedPayload);
    }

    reportError(err, 'api/scans/upload', {orgId, batchId, scanItemId});
    const status = err instanceof GeminiScannerError ? err.status : 502;
    res.status(status).json({
      error: reason,
      item: failedPayload,
    });
  }
}
