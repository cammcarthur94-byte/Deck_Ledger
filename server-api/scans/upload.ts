import type {Request, Response} from 'express';
import {consumeOrgScanQuota, refundOrgScanQuota} from '../../src/lib/billing/serverQuota';
import {
  EXTERNAL_FETCH_TIMEOUT_MS,
  GeminiScannerError,
  PASS1_TIMEOUT_MS,
  PASS2_TIMEOUT_MS,
  resolveCatalogAndVisualVerification,
  runCardScan,
  withSoftTimeout,
} from '../../src/lib/gemini/server';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import {convertAmount} from '../../src/lib/currency';
import {resolveMarketPriceQuote} from '../../src/lib/pricing/router';
import {
  evaluateCatalogCrossCheck,
  extractCardNumberNumerator,
  findCandidatePrintingsByName,
  parseCollectorNumber,
} from '../../src/lib/scanning/catalogVerifier';
import {
  upsertInMemoryBatchScanItem,
  validatePairingCredential,
} from '../../src/lib/scanning/pairingStore';
import {
  buildConfirmPrintingDiagnostic,
  resolveSetFromRawExtraction,
} from '../../src/lib/scanning/printingDisplay';
import {validateScanPayload} from '../../src/lib/scanning/requestValidation';
import {computeImageContentHash} from '../../src/lib/scanning/scanGuardrails';
import {
  isSportsFrontOnlyGame,
  type RoiRegionSpec,
} from '../../src/lib/scanning/roiProfiles';
import {evaluateSiftCandidate} from '../../src/lib/sifting/siftEngine';
import {
  checkSlidingWindowRateLimit,
  getClientIp,
  getScanUploadRateLimitPerMinute,
} from '../../src/lib/security/rateLimiter';
import type {ScanItem, SiftBin, SiftRule} from '../../src/types/domain';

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
  const rawClientScanId =
    validation.data.clientScanId ??
    (typeof body.clientItemId === 'string' ? body.clientItemId.trim() : '');
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    rawClientScanId,
  );
  const scanItemId = isUuid ? rawClientScanId : crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const firstCrop = validation.data.crops[0];
  const previewDataUrl =
    typeof body.previewDataUrl === 'string' && body.previewDataUrl.startsWith('data:')
      ? body.previewDataUrl
      : firstCrop
        ? `data:${firstCrop.mimeType};base64,${firstCrop.base64Data}`
        : null;

  // Never persist inline base64 data URLs in scan_items.image_url; only Supabase Storage URLs/paths.
  let persistedImageUrl: string | null = null;
  if (supabase && previewDataUrl && previewDataUrl.startsWith('data:')) {
    try {
      const commaIdx = previewDataUrl.indexOf(',');
      const header = commaIdx > -1 ? previewDataUrl.slice(5, commaIdx) : 'image/webp;base64';
      const mimeType = header.split(';')[0] || 'image/webp';
      const base64 = commaIdx > -1 ? previewDataUrl.slice(commaIdx + 1) : '';
      if (base64) {
        const buf = Buffer.from(base64, 'base64');
        const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : 'webp';
        const storagePath = `${orgId}/${scanItemId}.${ext}`;
        const {error: uploadErr} = await supabase.storage
          .from('card-photos')
          .upload(storagePath, buf, {upsert: true, contentType: mimeType});
        if (uploadErr) {
          console.warn('[DeckLedger:MobileUploadStorage] Storage upload failed:', uploadErr.message);
        } else {
          const {data: signed} = await supabase.storage
            .from('card-photos')
            .createSignedUrl(storagePath, 60 * 60 * 24 * 7);
          persistedImageUrl = signed?.signedUrl ?? storagePath;
        }
      }
    } catch (uploadEx) {
      console.warn('[DeckLedger:MobileUploadStorage] Failed to upload photo to Storage:', uploadEx);
      persistedImageUrl = null;
    }
  }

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
    raw_ai_payload: rawClientScanId ? {clientScanId: rawClientScanId} : {},
    image_url: persistedImageUrl,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const idempotencyHeader = req.headers?.['idempotency-key'];
  const idempotencyKey =
    (typeof idempotencyHeader === 'string' && idempotencyHeader.trim()) ||
    (typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()) ||
    rawClientScanId ||
    `hash:${computeImageContentHash(validation.data.crops.map((c) => c.base64Data))}`;
  const eventFingerprint = `${batchId}:${idempotencyKey}`;

  if (supabase) {
    // Check per-capture idempotency before running Gemini Vision so offline/network retries never duplicate scans
    try {
      const scanItemsTable = supabase.from('scan_items') as unknown as {
        select?: (cols: string) => {
          eq: (col: string, val: string) => {
            eq: (col: string, val: string) => {
              maybeSingle: () => Promise<{data: unknown}>;
            };
          };
        };
      };
      if (typeof scanItemsTable.select === 'function') {
        const {data: existingItem} = await scanItemsTable
          .select('*')
          .eq('session_id', batchId)
          .eq('event_fingerprint', eventFingerprint)
          .maybeSingle();
        if (existingItem) {
          await refundOrgScanQuota({orgId, source: quota.source, supabase});
          if ((existingItem as ScanItem).status === 'processing') {
            res.status(409).json({
              ok: false,
              inProgress: true,
              duplicate: true,
              item: existingItem,
              error: 'Scan is already processing.',
            });
            return;
          }
          res.status(200).json({
            ok: true,
            duplicate: true,
            item: existingItem,
          });
          return;
        }
      }
    } catch {
      // Ignore idempotency pre-check errors on partial/mock clients
    }

    const insertPayload = {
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
      event_fingerprint: eventFingerprint,
      raw_ai_payload: processingRow.raw_ai_payload,
      image_url: processingRow.image_url,
    };
    let {error: insertErr} = await supabase
      .from('scan_items')
      .upsert(insertPayload, {
        onConflict: 'session_id,event_fingerprint',
        ignoreDuplicates: true,
      });
    if (insertErr && /event_fingerprint|on conflict/i.test(insertErr.message)) {
      const {event_fingerprint: _ef, ...withoutFingerprint} = insertPayload;
      const retry = await supabase.from('scan_items').insert(withoutFingerprint);
      insertErr = retry.error;
    }
    if (insertErr && isUuid && /duplicate key|23505/i.test(insertErr.message)) {
      const retryUpdate = await supabase
        .from('scan_items')
        .update({
          status: processingRow.status,
          raw_ai_payload: processingRow.raw_ai_payload,
          updated_at: processingRow.updated_at,
        })
        .eq('id', processingRow.id);
      insertErr = retryUpdate.error;
    }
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

  const serverStartMs = Date.now();
  const cropMs =
    typeof body.cropMs === 'number' && Number.isFinite(body.cropMs) && body.cropMs >= 0
      ? Math.round(body.cropMs)
      : 0;
  try {
    const pass1StartMs = Date.now();
    let aiResult = await withTimeout(
      runCardScan({
        crops: validation.data.crops,
        backImage: validation.data.backImage,
        backRoiStrip: validation.data.backRoiStrip,
        isComposite: validation.data.isComposite,
        includedRegions: validation.data.includedRegions,
        catalogFinishes: validation.data.catalogFinishes,
        useSingleCropPass1: !validation.data.isComposite && !validation.data.backImage,
        escalationCropsResolver,
        skipPass2Escalation: true,
        pass1TimeoutMs: PASS1_TIMEOUT_MS,
        catalogTimeoutMs: EXTERNAL_FETCH_TIMEOUT_MS,
        batchHints: validation.data.batchHints,
      }),
      GEMINI_TIMEOUT_MS,
      `Gemini Vision request timed out after ${Math.round(GEMINI_TIMEOUT_MS / 1000)} seconds.`,
    );

    const pass1Ms = Date.now() - pass1StartMs;

    // Stage B: Push Pass 1 card identification immediately so desktop table populates progressively
    const stageBParsed = parseCollectorNumber(aiResult.collectorNumber);
    const stageBPayload: ScanItem = {
      ...processingRow,
      category: aiResult.game,
      title: aiResult.cardName || 'Identifying...',
      set_name: aiResult.setName ?? '',
      card_number: stageBParsed.collector_number ?? '',
      condition: aiResult.conditionEstimate || 'NM',
      confidence: aiResult.confidence,
      status: 'processing',
      raw_ai_payload: {
        ...(processingRow.raw_ai_payload ?? {}),
        finish: aiResult.finish,
        allowedFinishes: aiResult.allowedFinishes,
        rarity: aiResult.rarity,
        year: aiResult.year,
        setCode: aiResult.setCode,
        card_number_numerator: stageBParsed.card_number_numerator,
        card_number_denominator: stageBParsed.card_number_denominator,
        language: aiResult.language,
        languageConfidence: aiResult.languageConfidence,
      },
      updated_at: new Date().toISOString(),
    };
    if (supabase) {
      void supabase
        .from('scan_items')
        .update({
          category: stageBPayload.category,
          title: stageBPayload.title,
          set_name: stageBPayload.set_name,
          card_number: stageBPayload.card_number,
          condition: stageBPayload.condition,
          confidence: stageBPayload.confidence,
          status: 'processing',
          raw_ai_payload: stageBPayload.raw_ai_payload,
          updated_at: stageBPayload.updated_at,
        })
        .eq('id', scanItemId);
    } else {
      upsertInMemoryBatchScanItem(batchId, stageBPayload);
    }

    // 5. Hard catalog sanity checks + canonical overwrite + side-by-side Pass 2 verification
    let verification: Awaited<ReturnType<typeof resolveCatalogAndVisualVerification>>;
    try {
      verification = await resolveCatalogAndVisualVerification({
        result: aiResult,
        crops: validation.data.crops,
        catalogFinishes: validation.data.catalogFinishes,
        supabase,
        route: 'api/scans/upload',
        scanItemId,
        catalogTimeoutMs: EXTERNAL_FETCH_TIMEOUT_MS,
        pass2TimeoutMs: PASS2_TIMEOUT_MS,
      });
    } catch (verifyErr) {
      console.warn('[DeckLedger:UploadVerifyFallback] saving Pass 1 partial result', {
        scanItemId,
        message: verifyErr instanceof Error ? verifyErr.message : String(verifyErr),
      });
      verification = {
        result: {
          ...aiResult,
          catalogVerified: false,
          verificationMethod: 'needs_review',
          diagnosticReason: aiResult.diagnosticReason || 'Needs Review — Slow response',
        },
        catalogVerification: {
          matched: false,
          source: 'none',
          record: null,
          mismatchReason: null,
          priceStale: false,
        },
        candidatePrintings: [],
        timings: {catalogAndSanityMs: 0, pass2VisualChoiceMs: 0},
      };
    }
    aiResult = verification.result;
    const catalogVerification = verification.catalogVerification;

    const pricingStartMs = Date.now();
    let priceRes: Awaited<ReturnType<typeof resolveMarketPriceQuote>>;
    try {
      priceRes = await withSoftTimeout(
        resolveMarketPriceQuote(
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
        ),
        EXTERNAL_FETCH_TIMEOUT_MS,
        {quote: null, card_key: '', from_cache: false, missing_reason: 'upstream_unavailable'},
        'resolveMarketPriceQuote(api/scans/upload)',
      );
    } catch (priceErr) {
      console.warn('[DeckLedger:UploadPricingFallback] continuing without price', {
        scanItemId,
        message: priceErr instanceof Error ? priceErr.message : String(priceErr),
      });
      priceRes = {
        quote: null,
        card_key: '',
        from_cache: false,
        missing_reason: 'upstream_unavailable',
      };
    }
    const pricingMs = Date.now() - pricingStartMs;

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
      verification_method: aiResult.verificationMethod ?? 'needs_review',
      catalog_verified: Boolean(aiResult.catalogVerified),
      source: priceRes.quote?.source ?? null,
      is_en_ref: priceRes.quote?.is_en_ref ?? false,
      amount_raw: priceRes.quote?.amount_raw ?? null,
      currency_raw: priceRes.quote?.currency_raw ?? null,
      resolved_usd: resolvedUsdPrice,
      missing_reason: priceRes.missing_reason ?? null,
    });
    const shouldLookupCandidates =
      verification.candidatePrintings.length === 0 &&
      (!aiResult.setCode ||
        catalogVerification.mismatchReason === 'set_number_name_mismatch' ||
        !catalogVerification.matched);

    const candidatePrintings =
      verification.candidatePrintings.length > 0
        ? verification.candidatePrintings
        : shouldLookupCandidates
          ? await withSoftTimeout(
              findCandidatePrintingsByName({
                game: aiResult.game,
                cardName: aiResult.cardName,
                supabase,
                limit: 6,
              }),
              4_000,
              [],
              'findCandidatePrintingsByName(uploadFallback)',
            )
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

    const shouldClearHallucinatedSetNumber = Boolean(crossCheck.clearHallucinatedSetNumber);
    const resolvedUploadSet = resolveSetFromRawExtraction({
      game: aiResult.game,
      rawSetCode: shouldClearHallucinatedSetNumber
        ? null
        : (aiResult.printedSetCode ?? aiResult.setCode),
      rawCollectorNumber: shouldClearHallucinatedSetNumber
        ? null
        : (aiResult.printedCardNumber ?? aiResult.collectorNumber),
      rawCopyrightYear: aiResult.printedCopyrightYear ?? (aiResult.year ? String(aiResult.year) : null),
      rawSetSymbolDescription: aiResult.identifiersRead?.setSymbolDescription,
      setCode: shouldClearHallucinatedSetNumber ? null : aiResult.setCode,
      setName: shouldClearHallucinatedSetNumber ? '' : aiResult.setName,
      collectorNumber: shouldClearHallucinatedSetNumber ? null : aiResult.collectorNumber,
      year: aiResult.year,
    });
    const effectiveSetName = shouldClearHallucinatedSetNumber
      ? ''
      : resolvedUploadSet.isResolved
        ? resolvedUploadSet.setName
        : aiResult.setName;
    const effectiveSetCode = shouldClearHallucinatedSetNumber
      ? null
      : (resolvedUploadSet.setCode ?? aiResult.setCode);
    const effectiveCollectorNumber = shouldClearHallucinatedSetNumber
      ? ''
      : (aiResult.collectorNumber ?? '');
    const confirmDiag = buildConfirmPrintingDiagnostic({
      setName: effectiveSetName,
      setCode: effectiveSetCode,
      collectorNumber: effectiveCollectorNumber || null,
      candidateCount: crossCheck.candidatePrintings.length,
      verificationMethod: shouldClearHallucinatedSetNumber
        ? 'needs_review'
        : aiResult.verificationMethod,
      needsFinishReview: aiResult.needsFinishReview,
      finish: aiResult.finish,
      existingDiagnosticReason: crossCheck.diagnosticReason || aiResult.diagnosticReason,
      confidence: aiResult.confidence,
    });

    const finalStatus: ScanItem['status'] =
      confirmDiag.needsReview && crossCheck.status === 'matched'
        ? 'needs_review'
        : crossCheck.status;
    const sportsFrontNote =
      !validation.data.backImage &&
      isSportsFrontOnlyGame(aiResult.game) &&
      !aiResult.collectorNumber
        ? 'No front card number present on sports card front.'
        : null;
    const diagnosticReason =
      [confirmDiag.diagnosticReason, sportsFrontNote].filter(Boolean).join(' ') || null;

    const updatedPayload: ScanItem = {
      ...processingRow,
      category: aiResult.game,
      title: aiResult.cardName || 'Unidentified Card',
      set_name: effectiveSetName ?? effectiveSetCode ?? '',
      card_number: shouldClearHallucinatedSetNumber
        ? ''
        : (effectiveCollectorNumber || (aiResult.printedCardNumber ?? '')),
      condition: aiResult.conditionEstimate || 'NM',
      confidence: confirmDiag.safeConfidence,
      estimated_price: resolvedUsdPrice,
      status: finalStatus,
      diagnostic_reason: diagnosticReason,
      visualTieBreakerUsed: Boolean(aiResult.visualTieBreakerUsed),
      visualTieBreakerReason: aiResult.visualTieBreakerReason ?? null,
      raw_ai_payload: {
        finish: aiResult.finish,
        allowedFinishes: aiResult.allowedFinishes,
        rarity: aiResult.rarity,
        year: aiResult.year,
        setCode: effectiveSetCode,
        ...parseCollectorNumber(shouldClearHallucinatedSetNumber ? null : effectiveCollectorNumber),
        catalog_verified: shouldClearHallucinatedSetNumber ? false : Boolean(aiResult.catalogVerified),
        verification_method: shouldClearHallucinatedSetNumber
          ? 'needs_review'
          : (aiResult.verificationMethod ??
            (finalStatus === 'matched' ? 'exact_match' : 'needs_review')),
        official_image_url: aiResult.officialImageUrl ?? null,
        suggested_matches: crossCheck.candidatePrintings,
        ai_prediction: {
          name: aiResult.cardName,
          set_name: shouldClearHallucinatedSetNumber ? null : (effectiveSetName || null),
          set_code: effectiveSetCode ?? null,
          collector_number: shouldClearHallucinatedSetNumber ? null : (effectiveCollectorNumber || null),
          rarity: aiResult.rarity ?? null,
          finish: aiResult.finish,
          language: aiResult.language,
          release_year: aiResult.year ?? null,
        },
        printedSetCode: aiResult.printedSetCode ?? null,
        printedCardNumber: aiResult.printedCardNumber ?? null,
        printedCopyrightYear: aiResult.printedCopyrightYear ?? null,
        sportsDetails: aiResult.sportsDetails ?? null,
        twoSided: Boolean(validation.data.backImage),
        language: aiResult.language,
        languageConfidence: aiResult.languageConfidence,
        marketQuote: priceRes.quote ?? null,
        candidatePrintings: crossCheck.candidatePrintings,
        visualTieBreakerUsed: Boolean(aiResult.visualTieBreakerUsed),
        visualTieBreakerReason: aiResult.visualTieBreakerReason ?? null,
        diagnosticReason,
      },
      updated_at: new Date().toISOString(),
    };

    let assignedBin: {id: string; name: string} | null = null;
    if (supabase) {
      try {
        const [binsRes, rulesRes] = await Promise.all([
          supabase.from('sift_bins').select('*').eq('org_id', orgId),
          supabase.from('sift_rules').select('*').eq('org_id', orgId).eq('is_active', true),
        ]);
        const bins = (binsRes.data ?? []) as SiftBin[];
        const rules = (rulesRes.data ?? []) as SiftRule[];
        if (bins.length > 0 && rules.length > 0) {
          const siftResult = evaluateSiftCandidate({
            candidate: {
              id: scanItemId,
              title: updatedPayload.title,
              category: updatedPayload.category,
              set_name: updatedPayload.set_name,
              card_number: updatedPayload.card_number,
              rarity: aiResult.rarity ?? null,
              finish: aiResult.finish,
              condition: updatedPayload.condition,
              market_price: updatedPayload.estimated_price,
              confidence: updatedPayload.confidence,
              is_foil: Boolean(aiResult.finish && aiResult.finish !== 'normal' && aiResult.finish !== 'unknown'),
            },
            rules,
            bins,
          });
          updatedPayload.assigned_bin_id = siftResult.targetBinId;
          assignedBin = {
            id: siftResult.targetBinId,
            name: siftResult.targetBinName,
          };
        }
      } catch {
        // Sift evaluation is best-effort; never fail a scan upload if sift tables are absent
      }
    }

    const dbWriteStartMs = Date.now();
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
          assigned_bin_id: updatedPayload.assigned_bin_id,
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
    const dbWriteMs = Date.now() - dbWriteStartMs;
    const totalServerMs = Date.now() - serverStartMs;
    const timings = {
      cropMs,
      pass1Ms,
      catalogAndSanityMs: verification.timings.catalogAndSanityMs,
      pass2VisualChoiceMs: verification.timings.pass2VisualChoiceMs,
      pricingMs,
      dbWriteMs,
      totalServerMs,
    };
    console.info(
      `[scan-timing] crop=${cropMs}ms pass1=${pass1Ms}ms catalog=${verification.timings.catalogAndSanityMs}ms price=${pricingMs}ms pass2=${verification.timings.pass2VisualChoiceMs}ms total=${totalServerMs}ms`,
    );

    res.status(200).json({
      ok: true,
      item: updatedPayload,
      assignedBin,
      marketQuote: priceRes.quote,
      geminiImageMeta: {
        crops: validation.data.crops.map((c) => ({
          region: c.region,
          mimeType: c.mimeType,
          byteLength: c.byteLength,
        })),
      },
      timings,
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

    const dbWriteStartMs = Date.now();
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
