import type {
  SiftBin,
  SiftCondition,
  SiftCumulativeAction,
  SiftMatchMode,
  SiftRule,
} from '@/src/types/domain';

export interface SiftEvaluationCandidate {
  id: string;
  title: string;
  category: string;
  set_name?: string;
  card_number?: string;
  rarity: string | null | undefined;
  finish: string | null | undefined;
  condition: string;
  market_price: number | null | undefined;
  confidence: number;
  image_quality?: string | null;
  is_foil?: boolean;
}

export interface SiftEvaluationResult {
  candidateId: string;
  targetBinId: string;
  targetBinName: string;
  lockedToManualReview: boolean;
  safetyReasons: string[];
  matchedRuleId: string | null;
  matchedRuleName: string | null;
  cumulativeActions: SiftCumulativeAction[];
  previewOnly: boolean;
}

export const MANUAL_REVIEW_CONFIDENCE_THRESHOLD = 0.8;

const POOR_IMAGE_QUALITY_HINTS = ['poor', 'blur', 'glare', 'low', 'obscured', 'dark'];

export function checkSiftSafetyLocks(candidate: SiftEvaluationCandidate): string[] {
  const reasons: string[] = [];

  if (!Number.isFinite(candidate.confidence) || candidate.confidence < MANUAL_REVIEW_CONFIDENCE_THRESHOLD) {
    reasons.push(
      `Confidence ${Math.round((candidate.confidence || 0) * 100)}% is below 80% threshold`,
    );
  }

  const rarity = (candidate.rarity ?? '').trim();
  if (!rarity || rarity.toLowerCase() === 'unknown') {
    reasons.push('Missing rarity');
  }

  const finish = (candidate.finish ?? '').trim().toLowerCase();
  if (!finish || finish === 'unknown') {
    reasons.push('Finish is unknown');
  }

  const quality = (candidate.image_quality ?? '').trim().toLowerCase();
  if (quality && POOR_IMAGE_QUALITY_HINTS.some((hint) => quality.includes(hint))) {
    reasons.push(`Poor image quality (${candidate.image_quality})`);
  }

  return reasons;
}

export function deriveConditionsFromRule(rule: SiftRule): SiftCondition[] {
  if (rule.conditions && rule.conditions.length > 0) {
    return rule.conditions;
  }

  const derived: SiftCondition[] = [];
  if (rule.category) {
    derived.push({field: 'category', operator: 'equals', value: rule.category});
  }
  if (rule.min_market_price !== null && rule.min_market_price !== undefined) {
    derived.push({field: 'market_price', operator: 'gte', value: rule.min_market_price});
  }
  if (rule.max_market_price !== null && rule.max_market_price !== undefined) {
    derived.push({field: 'market_price', operator: 'lte', value: rule.max_market_price});
  }
  if (rule.condition_in && rule.condition_in.length > 0) {
    derived.push({field: 'condition', operator: 'in', value: rule.condition_in});
  }
  if (rule.is_foil !== null && rule.is_foil !== undefined) {
    derived.push({field: 'is_foil', operator: 'equals', value: rule.is_foil});
  }
  return derived;
}

function evaluateCondition(
  condition: SiftCondition,
  candidate: SiftEvaluationCandidate,
): boolean {
  if (condition.field === 'market_price') {
    // Safety rule: null/missing market_price NEVER matches numeric rules
    if (
      candidate.market_price === null ||
      candidate.market_price === undefined ||
      !Number.isFinite(candidate.market_price)
    ) {
      return false;
    }
    const target = Number(condition.value);
    if (!Number.isFinite(target)) {
      return false;
    }
    if (condition.operator === 'gte') {
      return candidate.market_price >= target;
    }
    if (condition.operator === 'lte') {
      return candidate.market_price <= target;
    }
    if (condition.operator === 'gt') {
      return candidate.market_price > target;
    }
    if (condition.operator === 'lt') {
      return candidate.market_price < target;
    }
    if (condition.operator === 'equals') {
      return candidate.market_price === target;
    }
    if (condition.operator === 'not_equals') {
      return candidate.market_price !== target;
    }
    return false;
  }

  if (condition.field === 'is_foil') {
    const isFoil =
      candidate.is_foil ??
      Boolean(
        candidate.finish &&
          !['normal', 'regular', 'unknown'].includes(candidate.finish.toLowerCase()),
      );
    return isFoil === Boolean(condition.value);
  }

  const rawFieldValue =
    condition.field === 'category'
      ? candidate.category
      : condition.field === 'rarity'
        ? candidate.rarity ?? ''
        : condition.field === 'condition'
          ? candidate.condition
          : condition.field === 'finish'
            ? candidate.finish ?? ''
            : candidate.set_name ?? '';

  const actual = rawFieldValue.trim().toLowerCase();

  if (condition.operator === 'in') {
    const list = Array.isArray(condition.value)
      ? condition.value.map((v) => String(v).trim().toLowerCase())
      : String(condition.value)
          .split(',')
          .map((v) => v.trim().toLowerCase())
          .filter(Boolean);
    return list.includes(actual);
  }

  const expected = String(condition.value).trim().toLowerCase();
  if (condition.operator === 'equals') {
    return actual === expected;
  }
  if (condition.operator === 'not_equals') {
    return actual !== expected;
  }
  if (condition.operator === 'contains') {
    return actual.includes(expected);
  }
  return false;
}

export function ruleMatchesCandidate(
  rule: SiftRule,
  candidate: SiftEvaluationCandidate,
): boolean {
  if (!rule.is_active) {
    return false;
  }
  const conditions = deriveConditionsFromRule(rule);
  if (conditions.length === 0) {
    return false;
  }
  const matchMode: SiftMatchMode = rule.match_mode ?? 'all';
  if (matchMode === 'any') {
    return conditions.some((cond) => evaluateCondition(cond, candidate));
  }
  return conditions.every((cond) => evaluateCondition(cond, candidate));
}

export function validateSiftRuleDraft(rule: Partial<SiftRule>): string[] {
  const errors: string[] = [];
  if (!rule.target_bin_id) {
    errors.push('Select a destination bin.');
  }
  if (rule.priority === undefined || !Number.isFinite(rule.priority) || rule.priority < 1) {
    errors.push('Priority must be a positive integer (>= 1).');
  }
  const conditions = rule.conditions ?? [];
  const hasLegacyCondition = Boolean(
    rule.category ||
      rule.min_market_price !== null && rule.min_market_price !== undefined ||
      rule.max_market_price !== null && rule.max_market_price !== undefined ||
      (rule.condition_in && rule.condition_in.length > 0) ||
      (rule.is_foil !== null && rule.is_foil !== undefined),
  );
  if (conditions.length === 0 && !hasLegacyCondition) {
    errors.push('Add at least one matching condition.');
  }
  if (
    rule.min_market_price !== null &&
    rule.min_market_price !== undefined &&
    rule.max_market_price !== null &&
    rule.max_market_price !== undefined &&
    rule.min_market_price > rule.max_market_price
  ) {
    errors.push('Minimum market price cannot exceed maximum market price.');
  }
  return errors;
}

export function evaluateSiftCandidate(params: {
  candidate: SiftEvaluationCandidate;
  rules: SiftRule[];
  bins: SiftBin[];
  previewOnly?: boolean;
}): SiftEvaluationResult {
  const manualBin =
    params.bins.find((b) => b.is_system_locked || b.name === 'Manual Review') ?? params.bins[0];

  if (!manualBin) {
    throw new Error('No sift bins available for evaluation');
  }

  const safetyReasons = checkSiftSafetyLocks(params.candidate);
  if (safetyReasons.length > 0) {
    return {
      candidateId: params.candidate.id,
      targetBinId: manualBin.id,
      targetBinName: manualBin.name,
      lockedToManualReview: true,
      safetyReasons,
      matchedRuleId: null,
      matchedRuleName: null,
      cumulativeActions: [],
      previewOnly: Boolean(params.previewOnly),
    };
  }

  const sortedRules = [...params.rules]
    .filter((r) => r.is_active)
    .sort((a, b) => a.priority - b.priority);

  const matchingRules = sortedRules.filter((rule) =>
    ruleMatchesCandidate(rule, params.candidate),
  );

  if (matchingRules.length === 0) {
    return {
      candidateId: params.candidate.id,
      targetBinId: manualBin.id,
      targetBinName: manualBin.name,
      lockedToManualReview: false,
      safetyReasons: ['No active sift rule matched; defaulted to Manual Review'],
      matchedRuleId: null,
      matchedRuleName: null,
      cumulativeActions: [],
      previewOnly: Boolean(params.previewOnly),
    };
  }

  const primaryRule = matchingRules[0];
  const targetBin = params.bins.find((b) => b.id === primaryRule.target_bin_id) ?? manualBin;

  const actionSet = new Set<SiftCumulativeAction>();
  for (const r of matchingRules) {
    if (r.cumulative_actions) {
      for (const act of r.cumulative_actions) {
        actionSet.add(act);
      }
    }
    if (r.action === 'bulk_box') {
      actionSet.add('mark_bulk');
    } else if (r.action === 'list_immediately') {
      actionSet.add('list_immediately');
    } else {
      actionSet.add('route_to_bin');
    }
  }

  return {
    candidateId: params.candidate.id,
    targetBinId: targetBin.id,
    targetBinName: targetBin.name,
    lockedToManualReview: targetBin.is_system_locked,
    safetyReasons: [],
    matchedRuleId: primaryRule.id,
    matchedRuleName: primaryRule.name ?? `Priority #${primaryRule.priority}`,
    cumulativeActions: Array.from(actionSet),
    previewOnly: Boolean(params.previewOnly),
  };
}
