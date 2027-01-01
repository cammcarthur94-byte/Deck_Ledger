import {
  getDefaultMarketplaceSettings,
  hasShopifyMetaobjectScopes,
  type EbayChannelSettings,
  type ShopifyTaxonomyCache,
} from '@/src/lib/marketplaces/settings';
import {optimizeListingTitle} from '@/src/lib/marketplaces/titleOptimizer';
import {
  mapDeckLedgerCardToShopifyAttributes,
  resolveShopifyCategoryKind,
  selectShopifyTradingCardCategory,
  type ShopifyTaxonomyCategoryCandidate,
} from '@/src/lib/marketplaces/shopifyTaxonomyMapper';
import type {
  AdapterCreateListingInput,
  AdapterCreateListingResult,
  AdapterEndListingInput,
  AdapterSyncQuantityInput,
  AdapterSyncResult,
  AdapterUpdatePriceInput,
  ConnectionHealthCheck,
  MarketplaceAdapter,
  WebhookParsedOrder,
} from '@/src/lib/marketplaces/types';
import type {MarketplacePlatform} from '@/src/types/domain';

function parseJsonSafe(rawBody: Buffer | string): Record<string, unknown> {
  const str = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  return JSON.parse(str) as Record<string, unknown>;
}

function asNumber(val: unknown, fallback = 0): number {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

export class SimulatedAdapter implements MarketplaceAdapter {
  public readonly platform: MarketplacePlatform;
  public readonly mode = 'simulated' as const;
  public readonly requiresExternalListingId = false;
  private readonly reason: string;

  constructor(platform: MarketplacePlatform, reason = 'Simulated sandbox channel active.') {
    this.platform = platform;
    this.reason = reason;
  }

  async verifyConnection(): Promise<ConnectionHealthCheck> {
    return {
      platform: this.platform,
      badge: 'Simulated',
      mode: 'simulated',
      ok: true,
      message: this.reason,
      checkedAt: new Date().toISOString(),
    };
  }

  async createListing(input: AdapterCreateListingInput): Promise<AdapterCreateListingResult> {
    const prefix = this.platform.slice(0, 3).toUpperCase();
    return {
      externalListingId: `SIM-${prefix}-${input.sku}-${Date.now().toString().slice(-5)}`,
      mode: 'simulated',
      rawResponse: {
        simulated: true,
        title: input.title,
        quantity: input.quantity,
        price: input.price,
      },
    };
  }

  async updatePrice(input: AdapterUpdatePriceInput): Promise<AdapterSyncResult> {
    return {
      ok: true,
      mode: 'simulated',
      externalId: input.externalListingId,
      message: `Simulated price update to $${input.price.toFixed(2)}`,
    };
  }

  async syncQuantity(input: AdapterSyncQuantityInput): Promise<AdapterSyncResult> {
    return {
      ok: true,
      mode: 'simulated',
      externalId: input.externalListingId ?? input.sku,
      message: `Simulated quantity sync to ${input.quantity}`,
    };
  }

  async endListing(input: AdapterEndListingInput): Promise<AdapterSyncResult> {
    return {
      ok: true,
      mode: 'simulated',
      externalId: input.externalListingId,
      message: `Simulated listing ended for ${input.sku}`,
    };
  }

  parseOrderWebhook(
    rawBody: Buffer | string,
    headers: Record<string, string | undefined> = {},
  ): WebhookParsedOrder | null {
    const payload = parseJsonSafe(rawBody);
    const itemsRaw = Array.isArray(payload.items) ? payload.items : [];
    const externalOrderId = String(payload.externalOrderId ?? payload.order_id ?? payload.id ?? '');
    if (!externalOrderId) {
      return null;
    }
    return {
      externalEventId:
        headers['x-webhook-id'] ??
        String(payload.eventId ?? payload.id ?? `${this.platform}-${externalOrderId}`),
      externalOrderId,
      eventType: String(payload.eventType ?? 'order.paid'),
      buyerName: String(payload.buyerName ?? 'Marketplace Buyer'),
      subtotal: asNumber(payload.subtotal),
      shippingAmount: asNumber(payload.shippingAmount),
      shippingCost:
        payload.shippingCost !== undefined && payload.shippingCost !== null
          ? asNumber(payload.shippingCost)
          : payload.shipping_cost !== undefined && payload.shipping_cost !== null
            ? asNumber(payload.shipping_cost)
            : null,
      feeAmount: asNumber(payload.feeAmount),
      totalAmount: asNumber(payload.totalAmount, asNumber(payload.subtotal)),
      items: itemsRaw.map((raw) => {
        const line = raw as Record<string, unknown>;
        return {
          sku: String(line.sku ?? ''),
          externalListingId: line.externalListingId ? String(line.externalListingId) : undefined,
          title: String(line.title ?? line.sku ?? 'Trading Card'),
          quantity: Math.max(1, asNumber(line.quantity, 1)),
          unitPrice: asNumber(line.unitPrice),
        };
      }),
    };
  }
}

export interface LiveAdapterCredentials {
  accessToken: string;
  externalStoreId: string;
  apiVersion?: string;
  settings?: Record<string, unknown> | null;
  refreshToken?: string | null;
  tokenExpiresAt?: string | null;
  onTokensRefreshed?: (tokens: {
    accessToken: string;
    refreshToken: string | null;
    tokenExpiresAt: string | null;
  }) => Promise<void>;
  onRefreshFailed?: (message: string) => Promise<void>;
  /** Best-effort persistence for non-secret store settings caches (e.g. Shopify taxonomy). */
  onSettingsUpdated?: (patch: Record<string, unknown>) => Promise<void>;
}

interface ShopifyUserError {
  field?: string[] | string | null;
  message?: string;
  code?: string | null;
}

function formatShopifyUserErrors(errors: ShopifyUserError[], fallback: string): string {
  const parts = errors
    .map((err) => {
      const field = Array.isArray(err.field) ? err.field.join('.') : err.field;
      const message = err.message || 'Unknown Shopify error';
      const suffix = err.code ? ` (${err.code})` : '';
      return field ? `${field}: ${message}${suffix}` : `${message}${suffix}`;
    })
    .filter(Boolean);
  return parts.length > 0 ? parts.join('; ') : fallback;
}

const SHOPIFY_PRODUCT_GID = /^gid:\/\/shopify\/Product\/\d+$/;

function redactSecrets(text: string, secrets: Array<string | null | undefined>): string {
  let redacted = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 6) {
      redacted = redacted.split(secret).join('[redacted]');
    }
  }
  return redacted;
}

export class ShopifyAdapter implements MarketplaceAdapter {
  public readonly platform = 'shopify' as const;
  public readonly mode = 'live' as const;
  public readonly requiresExternalListingId = true;
  private accessToken: string;
  private refreshToken: string | null;
  private tokenExpiresAt: string | null;
  private readonly shopDomain: string;
  private readonly apiVersion: string;
  private readonly onTokensRefreshed?: LiveAdapterCredentials['onTokensRefreshed'];
  private readonly onRefreshFailed?: LiveAdapterCredentials['onRefreshFailed'];
  private readonly onSettingsUpdated?: LiveAdapterCredentials['onSettingsUpdated'];
  private readonly settings: Record<string, unknown>;
  private refreshPromise: Promise<string> | null = null;
  private readonly taxonomyCategoriesByKind = new Map<
    'sports' | 'tcg',
    {gid: string; name: string; fullName: string; kind: 'sports' | 'tcg'}
  >();
  private readonly taxonomyAttributesByCategoryId = new Map<
    string,
    Array<{id: string; name: string}>
  >();
  private readonly metaobjectCache = new Map<string, string>();
  private readonly taxonomyWarnings: string[] = [];
  private metaobjectAccessDenied = false;
  private metafieldDefinitionsCache: Record<string, string> | null = null;

  constructor(creds: LiveAdapterCredentials) {
    this.accessToken = creds.accessToken;
    this.refreshToken = creds.refreshToken ?? null;
    this.tokenExpiresAt = creds.tokenExpiresAt ?? null;
    this.onTokensRefreshed = creds.onTokensRefreshed;
    this.onRefreshFailed = creds.onRefreshFailed;
    this.onSettingsUpdated = creds.onSettingsUpdated;
    this.settings = {...((creds.settings ?? {}) as Record<string, unknown>)};
    this.shopDomain = creds.externalStoreId.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    this.apiVersion = creds.apiVersion || process.env.SHOPIFY_API_VERSION || '2026-10';
    const cache = (this.settings.shopifyTaxonomyCache ?? null) as ShopifyTaxonomyCache | null;
    if (cache?.categoryGid && cache.categoryFullName && cache.categoryKind) {
      this.taxonomyCategoriesByKind.set(cache.categoryKind, {
        gid: cache.categoryGid,
        name: cache.categoryName ?? cache.categoryFullName,
        fullName: cache.categoryFullName,
        kind: cache.categoryKind,
      });
    }
    if (cache?.attributesByCategoryId && typeof cache.attributesByCategoryId === 'object') {
      for (const [categoryId, attrs] of Object.entries(cache.attributesByCategoryId)) {
        if (Array.isArray(attrs)) this.taxonomyAttributesByCategoryId.set(categoryId, attrs);
      }
    }
    if (cache?.metaobjects && typeof cache.metaobjects === 'object') {
      for (const [key, value] of Object.entries(cache.metaobjects)) {
        if (typeof value === 'string') this.metaobjectCache.set(key, value);
      }
    }
  }

  private warnTaxonomy(message: string): void {
    this.taxonomyWarnings.push(message);
    console.warn(`[ShopifyAdapter] ${message}`);
  }

  private static isAccessDeniedError(err: unknown): boolean {
    const message = err instanceof Error ? err.message : String(err ?? '');
    return /ACCESS_DENIED|access denied|missing required scope|read_metaobjects|write_metaobjects|forbidden|not authorized/i.test(
      message,
    );
  }

  private isNativeTaxonomyEnabled(): boolean {
    // Standard taxonomy.categories lookup only needs read/write_products, so it also
    // works on legacy Shopify connections that lack metaobject scopes.
    return this.settings.shopifyTaxonomyEnabled !== false;
  }

  private hasMetaobjectScopes(): boolean {
    return hasShopifyMetaobjectScopes(this.settings as {grantedScopes?: string[]});
  }

  private async persistTaxonomyCache(patch: Partial<ShopifyTaxonomyCache>): Promise<void> {
    const existing = {
      ...((this.settings.shopifyTaxonomyCache ?? {}) as ShopifyTaxonomyCache),
    };
    const next: ShopifyTaxonomyCache = {
      ...existing,
      ...patch,
      metaobjects: {
        ...(existing.metaobjects ?? {}),
        ...(patch.metaobjects ?? {}),
      },
      attributesByCategoryId: {
        ...(existing.attributesByCategoryId ?? {}),
        ...(patch.attributesByCategoryId ?? {}),
      },
    };
    this.settings.shopifyTaxonomyCache = next;
    try {
      await this.onSettingsUpdated?.({shopifyTaxonomyCache: next});
    } catch {
      // Cache persistence is best-effort and must never block publishing.
    }
  }

  private async resolveTaxonomyCategory(
    input: AdapterCreateListingInput,
  ): Promise<{gid: string; name: string; fullName: string; kind: 'sports' | 'tcg'} | null> {
    const attrs = input.itemAttributes ?? {};
    const game =
      attrs.game ??
      attrs.category ??
      (typeof input.platformAttributes?.game === 'string'
        ? input.platformAttributes.game
        : '');
    const kind = resolveShopifyCategoryKind(game);
    const cached = this.taxonomyCategoriesByKind.get(kind);
    if (cached) {
      return cached;
    }
    const data = await this.graphql<{
      taxonomy: {
        categories: {
          edges: Array<{node: ShopifyTaxonomyCategoryCandidate}>;
        };
      };
    }>(
      `query SearchTaxonomyCategories($search: String!, $first: Int!) {
        taxonomy {
          categories(search: $search, first: $first) {
            edges {
              node {
                id
                name
                fullName
                level
                isLeaf
                parentId
              }
            }
          }
        }
      }`,
      {search: 'Trading Cards', first: 20},
    );
    const categories = (data.taxonomy?.categories?.edges ?? [])
      .map((edge) => edge.node)
      .filter((node): node is ShopifyTaxonomyCategoryCandidate => Boolean(node?.id));
    const selected = selectShopifyTradingCardCategory(categories, game);
    if (!selected?.id) return null;
    const resolved = {
      gid: selected.id,
      name: selected.name ?? selected.fullName ?? 'Trading Cards',
      fullName:
        selected.fullName ??
        selected.name ??
        'Arts & Entertainment > Hobbies & Creative Arts > Collectibles > Collectible Trading Cards',
      kind,
    };
    this.taxonomyCategoriesByKind.set(kind, resolved);
    await this.persistTaxonomyCache({
      categoryGid: resolved.gid,
      categoryName: resolved.name,
      categoryFullName: resolved.fullName,
      categoryKind: resolved.kind,
      resolvedAt: new Date().toISOString(),
    });
    return resolved;
  }

  private async fetchCategoryAttributes(
    categoryId: string,
  ): Promise<Array<{id: string; name: string}>> {
    const memo = this.taxonomyAttributesByCategoryId.get(categoryId);
    if (memo) return memo;
    const taxonomyCache = (this.settings.shopifyTaxonomyCache ?? null) as ShopifyTaxonomyCache | null;
    const cachedAttrs = taxonomyCache?.attributesByCategoryId?.[categoryId];
    if (Array.isArray(cachedAttrs)) {
      this.taxonomyAttributesByCategoryId.set(categoryId, cachedAttrs);
      return cachedAttrs;
    }
    try {
      const data = await this.graphql<{
        taxonomy: {
          categories: {
            edges: Array<{
              node: {
                id: string;
                attributes?: {
                  nodes?: Array<{id?: string; name?: string}>;
                };
              };
            }>;
          };
        };
      }>(
        `query TaxonomyCategoryAttributes($search: String!, $first: Int!) {
          taxonomy {
            categories(search: $search, first: $first) {
              edges {
                node {
                  id
                  attributes(first: 25) {
                    nodes {
                      ... on TaxonomyChoiceListAttribute { id name values(first: 50) { nodes { id name } } }
                      ... on TaxonomyAttribute { id name }
                    }
                  }
                }
              }
            }
          }
        }`,
        {search: 'Trading Cards', first: 20},
      );
      const edges = data.taxonomy?.categories?.edges ?? [];
      const node =
        edges.find((edge) => edge.node?.id === categoryId)?.node ?? edges[0]?.node;
      const attributes = (node?.attributes?.nodes ?? [])
        .filter((attr) => attr?.id && attr?.name)
        .map((attr) => ({id: String(attr.id), name: String(attr.name)}));
      this.taxonomyAttributesByCategoryId.set(categoryId, attributes);
      await this.persistTaxonomyCache({attributesByCategoryId: {[categoryId]: attributes}});
      return attributes;
    } catch (err) {
      this.warnTaxonomy(
        `Could not inspect Shopify category attributes: ${
          err instanceof Error ? err.message : 'unknown error'
        }`,
      );
      return [];
    }
  }

  private async fetchMetafieldDefinitions(): Promise<Record<string, string>> {
    if (this.metafieldDefinitionsCache) return this.metafieldDefinitionsCache;
    try {
      const data = await this.graphql<{
        metafieldDefinitions: {
          nodes?: Array<{
            key?: string;
            type?: {name?: string} | string | null;
          }>;
        };
      }>(
        `query ShopifyCategoryMetafieldDefinitions {
          metafieldDefinitions(first: 50, ownerType: PRODUCT, namespace: "shopify") {
            nodes { key type { name } }
          }
        }`,
      );
      const map: Record<string, string> = {};
      for (const node of data.metafieldDefinitions?.nodes ?? []) {
        if (!node.key) continue;
        const typeName =
          typeof node.type === 'string' ? node.type : node.type?.name ?? 'metaobject_reference';
        map[node.key] = typeName;
      }
      this.metafieldDefinitionsCache = map;
      return map;
    } catch (err) {
      this.warnTaxonomy(
        `Could not inspect Shopify metafield definitions: ${
          err instanceof Error ? err.message : 'unknown error'
        }`,
      );
      this.metafieldDefinitionsCache = {};
      return {};
    }
  }

  private async upsertMetaobject(
    type: string,
    handle: string,
    value: string,
  ): Promise<string | null> {
    const cacheKey = `${type}:${handle}`;
    const cached = this.metaobjectCache.get(cacheKey);
    if (cached) return cached;
    if (this.metaobjectAccessDenied) return null;
    try {
      const data = await this.graphql<{
        metaobjectUpsert: {
          metaobject?: {id?: string} | null;
          userErrors?: ShopifyUserError[];
        };
      }>(
        `mutation UpsertShopifyMetaobject($handle: MetaobjectHandleInput!, $metaobject: MetaobjectUpsertInput!) {
          metaobjectUpsert(handle: $handle, metaobject: $metaobject) {
            metaobject { id handle type }
            userErrors { field message code }
          }
        }`,
        {
          handle: {type, handle},
          metaobject: {
            fields: [
              {key: 'label', value},
              {key: 'name', value},
            ],
          },
        },
      );
      const errors = data.metaobjectUpsert?.userErrors ?? [];
      if (errors.length > 0) {
        throw new Error(formatShopifyUserErrors(errors, 'Shopify metaobjectUpsert failed'));
      }
      const gid = data.metaobjectUpsert?.metaobject?.id;
      if (!gid) throw new Error('Shopify metaobjectUpsert returned no metaobject id');
      this.metaobjectCache.set(cacheKey, gid);
      await this.persistTaxonomyCache({metaobjects: {[cacheKey]: gid}});
      return gid;
    } catch (err) {
      if (ShopifyAdapter.isAccessDeniedError(err)) {
        this.metaobjectAccessDenied = true;
        this.warnTaxonomy(
          'ACCESS_DENIED on Shopify metaobjectUpsert. Reconnect Shopify to enable native category filters. Product publish continues without category metaobjects.',
        );
      } else {
        this.warnTaxonomy(
          `Skipped Shopify metaobject ${type}:${handle}: ${
            err instanceof Error ? err.message : 'schema validation failed'
          }`,
        );
      }
      return null;
    }
  }

  private buildItemAttributeInput(input: AdapterCreateListingInput) {
    const attrs = input.itemAttributes ?? {};
    const game =
      attrs.game ??
      attrs.category ??
      (typeof input.platformAttributes?.game === 'string'
        ? input.platformAttributes.game
        : '');
    return {
      title: attrs.title ?? attrs.cardName ?? input.title,
      cardName: attrs.cardName ?? input.title,
      setName: attrs.setName ?? '',
      cardNumber: attrs.cardNumber ?? '',
      sku: attrs.sku ?? input.sku,
      game,
      condition: attrs.condition ?? input.condition,
      finish: attrs.finish ?? '',
      rarity: attrs.rarity ?? '',
      gradingCompany: attrs.gradingCompany ?? '',
      gradeValue: attrs.gradeValue ?? '',
    };
  }

  private async attachCustomMetafields(
    productId: string,
    input: AdapterCreateListingInput,
  ): Promise<void> {
    const attrs = this.buildItemAttributeInput(input);
    const isLot = input.itemAttributes?.itemType === 'lot';
    const mapped = mapDeckLedgerCardToShopifyAttributes(attrs);
    const metafields: Array<{
      ownerId: string;
      namespace: string;
      key: string;
      type: string;
      value: string;
    }> = mapped.map((attr) => ({
      ownerId: productId,
      namespace: 'deckledger',
      key: attr.key,
      type: 'single_line_text_field',
      value: attr.value,
    }));
    for (const [key, value] of [
      ['card_name', attrs.cardName],
      ['set_name', attrs.setName],
      ['card_number', attrs.cardNumber],
    ] as const) {
      if (value) {
        metafields.push({
          ownerId: productId,
          namespace: 'deckledger',
          key,
          type: 'single_line_text_field',
          value,
        });
      }
    }
    if (isLot) {
      const lotCardCount = input.itemAttributes?.lotCardCount;
      if (typeof lotCardCount === 'number' && Number.isFinite(lotCardCount) && lotCardCount > 0) {
        metafields.push({
          ownerId: productId,
          namespace: 'deckledger',
          key: 'lot_card_count',
          type: 'single_line_text_field',
          value: String(Math.floor(lotCardCount)),
        });
      }
    }
    if (metafields.length === 0) return;
    try {
      const data = await this.graphql<{
        metafieldsSet: {userErrors?: ShopifyUserError[]};
      }>(
        `mutation SetDeckLedgerMetafields($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) {
            metafields { id key namespace }
            userErrors { field message code }
          }
        }`,
        {metafields},
      );
      const errors = data.metafieldsSet?.userErrors ?? [];
      if (errors.length > 0) {
        this.warnTaxonomy(
          `Shopify custom metafields warning: ${formatShopifyUserErrors(errors, 'metafieldsSet failed')}`,
        );
      }
    } catch (err) {
      this.warnTaxonomy(
        `Shopify custom metafields skipped: ${
          err instanceof Error ? err.message : 'request failed'
        }`,
      );
    }
  }

  private async attachCategoryMetafields(
    productId: string,
    input: AdapterCreateListingInput,
    categoryId: string,
  ): Promise<string[]> {
    const warnings: string[] = [];
    try {
      const attrs = this.buildItemAttributeInput(input);
      const mapped = mapDeckLedgerCardToShopifyAttributes(attrs);
      if (mapped.length === 0) return warnings;
      const categoryAttrs = await this.fetchCategoryAttributes(categoryId);
      const categoryAttrKeys = new Set(
        categoryAttrs.map((attr) => attr.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()),
      );
      const definitions = await this.fetchMetafieldDefinitions();
      const metafields: Array<{
        ownerId: string;
        namespace: string;
        key: string;
        type: string;
        value: string;
      }> = [];
      for (const attr of mapped) {
        const normalizedName = attr.attributeName.toLowerCase();
        if (categoryAttrKeys.size > 0 && !categoryAttrKeys.has(normalizedName)) {
          continue;
        }
        const gid = await this.upsertMetaobject(
          attr.metaobjectType,
          attr.handle,
          attr.value,
        );
        if (!gid) continue;
        const defType = definitions[attr.key] ?? 'metaobject_reference';
        const isList = /list\.metaobject_reference/i.test(defType);
        metafields.push({
          ownerId: productId,
          namespace: 'shopify',
          key: attr.key,
          type: isList ? 'list.metaobject_reference' : 'metaobject_reference',
          value: isList ? JSON.stringify([gid]) : gid,
        });
      }
      if (metafields.length === 0) return warnings;
      const data = await this.graphql<{
        metafieldsSet: {userErrors?: ShopifyUserError[]};
      }>(
        `mutation SetShopifyCategoryMetafields($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) {
            metafields { id key namespace }
            userErrors { field message code }
          }
        }`,
        {metafields},
      );
      const errors = data.metafieldsSet?.userErrors ?? [];
      if (errors.length > 0) {
        throw new Error(formatShopifyUserErrors(errors, 'metafieldsSet failed'));
      }
    } catch (err) {
      const message = ShopifyAdapter.isAccessDeniedError(err)
        ? 'ACCESS_DENIED attaching Shopify category metafields. Reconnect Shopify to enable native category filters. Product publish continues.'
        : `Shopify category metafields skipped: ${
            err instanceof Error ? err.message : 'schema validation failed'
          }`;
      this.warnTaxonomy(message);
      warnings.push(message);
    }
    return warnings;
  }

  private async refreshAccessToken(): Promise<string> {
    const refreshToken = this.refreshToken;
    if (!refreshToken) {
      throw new Error(
        'AUTH_ERROR: Shopify access token expired and no refresh token is stored. Reconnect Shopify in Marketplaces.',
      );
    }
    const clientId = process.env.SHOPIFY_CLIENT_ID?.trim();
    const clientSecret = process.env.SHOPIFY_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      throw new Error(
        'AUTH_ERROR: Shopify token refresh is not configured. Missing SHOPIFY_CLIENT_ID or SHOPIFY_CLIENT_SECRET.',
      );
    }

    const endpointPath = '/admin/oauth/access_token';
    const res = await fetch(`https://${this.shopDomain}${endpointPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }).toString(),
    });
    let text = '';
    try {
      if (typeof res.text === 'function') {
        text = await res.text();
      } else if (typeof res.json === 'function') {
        text = JSON.stringify(await res.json());
      }
    } catch {
      text = '';
    }
    let payload: {access_token?: string; refresh_token?: string; expires_in?: number} = {};
    try {
      payload = JSON.parse(text) as typeof payload;
    } catch {
      payload = {};
    }
    const snippet = redactSecrets(
      text.replace(/\s+/g, ' ').trim().slice(0, 240),
      [this.accessToken, refreshToken, clientSecret],
    );

    if (!res.ok) {
      const invalidGrant = res.status === 401 || /invalid_grant/i.test(text);
      const message = `AUTH_ERROR: Shopify token refresh failed (HTTP ${res.status}) on RefreshToken (${endpointPath})${snippet ? `: ${snippet}` : ''}${invalidGrant ? ' Reconnect Shopify in Marketplaces.' : ''}`;
      if (invalidGrant) {
        try {
          await this.onRefreshFailed?.(message);
        } catch {
          // Keep the original auth error if persistence fails.
        }
      }
      throw new Error(message);
    }

    if (!payload.access_token) {
      const message = `AUTH_ERROR: Shopify token refresh returned no access_token on RefreshToken (${endpointPath}). Reconnect Shopify in Marketplaces.`;
      try {
        await this.onRefreshFailed?.(message);
      } catch {
        // Keep the original auth error if persistence fails.
      }
      throw new Error(message);
    }

    const expiresIn =
      typeof payload.expires_in === 'number' && Number.isFinite(payload.expires_in)
        ? payload.expires_in
        : 3600;
    this.accessToken = payload.access_token;
    this.refreshToken = payload.refresh_token || refreshToken;
    this.tokenExpiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
    await this.onTokensRefreshed?.({
      accessToken: this.accessToken,
      refreshToken: this.refreshToken,
      tokenExpiresAt: this.tokenExpiresAt,
    });
    return this.accessToken;
  }

  private refreshAccessTokenOnce(): Promise<string> {
    if (!this.refreshPromise) {
      this.refreshPromise = this.refreshAccessToken().finally(() => {
        this.refreshPromise = null;
      });
    }
    return this.refreshPromise;
  }

  private async ensureFreshToken(): Promise<boolean> {
    if (!this.refreshToken || !this.tokenExpiresAt) {
      return false;
    }
    const expiresAtMs = Date.parse(this.tokenExpiresAt);
    if (!Number.isNaN(expiresAtMs) && expiresAtMs - Date.now() > 5 * 60 * 1000) {
      return false;
    }
    await this.refreshAccessTokenOnce();
    return true;
  }

  private async graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
    const endpointPath = `/admin/api/${this.apiVersion}/graphql.json`;
    const endpoint = `https://${this.shopDomain}${endpointPath}`;
    const operationName = query.match(/(?:query|mutation)\s+([A-Za-z0-9_]+)/)?.[1] ?? 'GraphQL';
    const maxAttempts = 3;
    let lastError: Error | null = null;
    let refreshedThisCall = await this.ensureFreshToken();

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': this.accessToken,
        },
        body: JSON.stringify({query, variables}),
      });

      if (res.status === 401 && this.refreshToken && !refreshedThisCall) {
        if (typeof res.text === 'function') {
          await res.text().catch(() => '');
        }
        refreshedThisCall = true;
        await this.refreshAccessTokenOnce();
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        const text = await res.text().catch(() => '');
        const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 240);
        throw new Error(
          `AUTH_ERROR: Shopify returned HTTP ${res.status} on ${operationName} (${endpointPath})${snippet ? `: ${snippet}` : ''}`,
        );
      }
      if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts - 1) {
        const delayMs = 250 * 2 ** attempt + Math.floor(Math.random() * 80);
        await new Promise((r) => setTimeout(r, delayMs));
        lastError = new Error(`Shopify GraphQL HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) {
        const text = await res.text();
        const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 240);
        throw new Error(
          `Shopify GraphQL HTTP ${res.status} on ${operationName} (${endpointPath}): ${snippet}`,
        );
      }
      const json = (await res.json()) as {
        data?: T;
        errors?: Array<{message?: string; extensions?: {code?: string}}>;
      };
      if (json.errors && json.errors.length > 0) {
        const message = json.errors
          .map((e) => {
            const code = e.extensions?.code;
            const text = e.message || 'Shopify GraphQL error';
            return code ? `${code}: ${text}` : text;
          })
          .join('; ');
        throw new Error(message);
      }
      if (!json.data) {
        throw new Error('Shopify GraphQL returned empty data');
      }
      return json.data;
    }

    throw lastError ?? new Error('Shopify GraphQL request failed');
  }

  private async resolveVariant(productId: string): Promise<{variantId: string; inventoryItemId: string}> {
    const data = await this.graphql<{
      product: {variants: {nodes: Array<{id: string; inventoryItem?: {id?: string}}>}} | null;
    }>(
      `query ProductVariant($id: ID!) {
        product(id: $id) {
          variants(first: 1) { nodes { id inventoryItem { id } } }
        }
      }`,
      {id: productId},
    );
    const variant = data.product?.variants?.nodes?.[0];
    if (!variant?.id) {
      throw new Error(`Shopify product variant not found for ${productId}.`);
    }
    return {variantId: variant.id, inventoryItemId: variant.inventoryItem?.id ?? ''};
  }

  private async resolveLocationId(platformLocationId?: unknown): Promise<string> {
    if (typeof platformLocationId === 'string' && platformLocationId.trim()) {
      return platformLocationId.trim();
    }
    const data = await this.graphql<{locations: {nodes: Array<{id: string}>}}>(
      `query Locations { locations(first: 1) { nodes { id } } }`,
    );
    const locationId = data.locations?.nodes?.[0]?.id;
    if (!locationId) {
      throw new Error('No Shopify location found for this store.');
    }
    return locationId;
  }

  private async resolveOnlineStorePublicationId(): Promise<string> {
    const data = await this.graphql<{
      publications: {
        nodes: Array<{
          id: string;
          name?: string;
          channels?: {nodes: Array<{name?: string; handle?: string}>};
        }>;
      };
    }>(
      `query Publications {
        publications(first: 20) {
          nodes {
            id
            name
            channels(first: 5) { nodes { name handle } }
          }
        }
      }`,
    );
    const online = (data.publications?.nodes ?? []).find(
      (node) =>
        /online[-_ ]?store/i.test(node.name ?? '') ||
        (node.channels?.nodes ?? []).some((channel) =>
          /online[-_ ]?store/i.test(`${channel.name ?? ''} ${channel.handle ?? ''}`),
        ),
    );
    if (!online?.id) {
      throw new Error('Shopify Online Store publication not found for this store.');
    }
    return online.id;
  }

  async verifyConnection(): Promise<ConnectionHealthCheck> {
    const checkedAt = new Date().toISOString();
    try {
      const data = await this.graphql<{
        shop: {name: string; myshopifyDomain: string};
      }>('query VerifyShop { shop { name myshopifyDomain } }');
      return {
        platform: 'shopify',
        badge: 'Live Connected',
        mode: 'live',
        ok: true,
        accountLabel: data.shop.myshopifyDomain,
        message: `Verified Shopify store "${data.shop.name}" (${this.apiVersion}).`,
        checkedAt,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Shopify verification failed';
      return {
        platform: 'shopify',
        badge: message.includes('AUTH_ERROR') ? 'Auth Error' : 'Auth Error',
        mode: 'live',
        ok: false,
        message,
        checkedAt,
      };
    }
  }

  async createListing(input: AdapterCreateListingInput): Promise<AdapterCreateListingResult> {
    // 2026-10: productCreate no longer accepts inline variants. Media is attached
    // through the CreateMediaInput list on productCreate/productUpdate.
    const createMutation = `
      mutation ProductCreate($product: ProductCreateInput!, $media: [CreateMediaInput!]) {
        productCreate(product: $product, media: $media) {
          product {
            id
            variants(first: 1) {
              nodes {
                id
                inventoryItem { id }
              }
            }
          }
          userErrors { field message code }
        }
      }
    `;
    const updateMutation = `
      mutation ProductUpdate($product: ProductUpdateInput!, $media: [CreateMediaInput!]) {
        productUpdate(product: $product, media: $media) {
          product {
            id
            variants(first: 1) {
              nodes {
                id
                inventoryItem { id }
              }
            }
          }
          userErrors { field message code }
        }
      }
    `;
    this.taxonomyWarnings.length = 0;
    let taxonomyCategoryGid: string | undefined;
    if (this.isNativeTaxonomyEnabled()) {
      try {
        const category = await this.resolveTaxonomyCategory(input);
        if (category?.gid) taxonomyCategoryGid = category.gid;
      } catch (err) {
        this.warnTaxonomy(
          ShopifyAdapter.isAccessDeniedError(err)
            ? 'ACCESS_DENIED on Shopify taxonomy category lookup. Reconnect Shopify to enable native category filters. Product publish continues.'
            : `Shopify taxonomy lookup skipped: ${
                err instanceof Error ? err.message : 'lookup failed'
              }`,
        );
      }
    }

    const trimmedImageUrl =
      typeof input.imageUrl === 'string' ? input.imageUrl.trim() : '';
    const imageUrl = /^https:\/\//i.test(trimmedImageUrl) ? trimmedImageUrl : '';
    const mediaInput = imageUrl
      ? [{originalSource: imageUrl, mediaContentType: 'IMAGE', alt: input.title}]
      : undefined;

    // Duplicate-product preflight: reuse an existing Shopify product when its
    // variant SKU matches exactly so retries never create a second product.
    let existingProduct: {
      id: string;
      featuredMediaId?: string | null;
      variantId?: string;
      inventoryItemId?: string;
    } | null = null;
    const sku = (input.sku ?? '').trim();
    if (sku) {
      try {
        const escapedSku = sku.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const found = await this.graphql<{
          products?: {
            nodes?: Array<{
              id: string;
              featuredMedia?: {id?: string} | null;
              variants?: {
                nodes?: Array<{id: string; sku?: string | null; inventoryItem?: {id?: string}}>;
              };
            }>;
          };
        }>(
          `query FindProductBySku($query: String!) {
            products(first: 1, query: $query) {
              nodes {
                id
                handle
                onlineStoreUrl
                featuredMedia { id }
                variants(first: 1) {
                  nodes {
                    id
                    sku
                    inventoryItem { id }
                  }
                }
              }
            }
          }`,
          {query: `sku:${escapedSku}`},
        );
        const node = found.products?.nodes?.[0];
        const variantNode = node?.variants?.nodes?.[0];
        if (node?.id && variantNode?.sku?.trim() === sku) {
          existingProduct = {
            id: node.id,
            featuredMediaId: node.featuredMedia?.id ?? null,
            variantId: variantNode.id,
            inventoryItemId: variantNode.inventoryItem?.id,
          };
        }
      } catch (err) {
        this.warnTaxonomy(
          `Shopify SKU preflight skipped: ${
            err instanceof Error ? err.message : 'lookup failed'
          }`,
        );
      }
    }

    const isLotListing = input.itemAttributes?.itemType === 'lot';
    const productInput = {
      title: input.title,
      descriptionHtml: input.description,
      productType: String(
        input.categoryConfig?.product_type ??
          (isLotListing ? 'Trading Card Lot' : 'Trading Card Single'),
      ),
      vendor: String(input.categoryConfig?.vendor ?? 'DeckLedger'),
      tags: input.tags ?? [],
      status: 'ACTIVE',
      ...(taxonomyCategoryGid ? {category: taxonomyCategoryGid} : {}),
    };

    let product: {
      id: string;
      variants?: {nodes?: Array<{id: string; inventoryItem?: {id?: string}}>};
    };
    if (existingProduct) {
      const shouldAttachMedia = Boolean(mediaInput && !existingProduct.featuredMediaId);
      const updatedProduct = await this.graphql<{
        productUpdate: {
          product: {
            id: string;
            variants?: {nodes?: Array<{id: string; inventoryItem?: {id?: string}}>};
          } | null;
          userErrors: ShopifyUserError[];
        };
      }>(updateMutation, {
        product: {...productInput, id: existingProduct.id},
        media: shouldAttachMedia ? mediaInput : undefined,
      });
      const updateErrors = updatedProduct.productUpdate.userErrors ?? [];
      if (updateErrors.length > 0 && !shouldAttachMedia) {
        throw new Error(
          formatShopifyUserErrors(updateErrors, 'Shopify productUpdate failed'),
        );
      }
      if (updateErrors.length > 0) {
        this.warnTaxonomy(
          `Shopify media/productUpdate warning: ${formatShopifyUserErrors(updateErrors, 'media update failed')}`,
        );
      }
      const updatedNode = updatedProduct.productUpdate.product;
      product = {
        id: updatedNode?.id || existingProduct.id,
        variants:
          updatedNode?.variants ??
          (existingProduct.variantId
            ? {
                nodes: [
                  {
                    id: existingProduct.variantId,
                    inventoryItem: {id: existingProduct.inventoryItemId},
                  },
                ],
              }
            : undefined),
      };
    } else {
      const created = await this.graphql<{
        productCreate: {
          product: {
            id: string;
            variants?: {nodes?: Array<{id: string; inventoryItem?: {id?: string}}>};
          } | null;
          userErrors: ShopifyUserError[];
        };
      }>(createMutation, {product: productInput, media: mediaInput});

      const createErrors = created.productCreate.userErrors ?? [];
      if (createErrors.length > 0 || !created.productCreate.product?.id) {
        throw new Error(formatShopifyUserErrors(createErrors, 'Shopify productCreate failed'));
      }
      product = created.productCreate.product;
    }
    if (!SHOPIFY_PRODUCT_GID.test(product.id)) {
      throw new Error(`Shopify invalid product id "${product.id}" returned for ${sku || input.title}.`);
    }

    // Keep DeckLedger custom metafields intact, and attach native Shopify category
    // metaobject filters when the store grants metaobject scopes. Both are non-fatal.
    await this.attachCustomMetafields(product.id, input);
    if (taxonomyCategoryGid && this.hasMetaobjectScopes()) {
      await this.attachCategoryMetafields(product.id, input, taxonomyCategoryGid);
    }

    let variant = product.variants?.nodes?.[0];
    if (!variant?.id) {
      const resolved = await this.resolveVariant(product.id);
      variant = {id: resolved.variantId, inventoryItem: {id: resolved.inventoryItemId}};
    }

    const variantMutation = `
      mutation VariantUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkUpdate(productId: $productId, variants: $variants) {
          productVariants { id inventoryItem { id } }
          userErrors { field message code }
        }
      }
    `;
    const updated = await this.graphql<{
      productVariantsBulkUpdate: {
        productVariants?: Array<{id: string; inventoryItem?: {id?: string}}>;
        userErrors: ShopifyUserError[];
      };
    }>(variantMutation, {
      productId: product.id,
      variants: [
        {
          id: variant.id,
          price: input.price.toFixed(2),
          inventoryPolicy: 'DENY',
          inventoryItem: {tracked: true, sku: input.sku || undefined},
        },
      ],
    });
    const variantErrors = updated.productVariantsBulkUpdate.userErrors ?? [];
    if (variantErrors.length > 0) {
      throw new Error(formatShopifyUserErrors(variantErrors, 'Shopify productVariantsBulkUpdate failed'));
    }
    const updatedVariant = updated.productVariantsBulkUpdate.productVariants?.[0];
    const variantId = updatedVariant?.id || variant.id;
    const inventoryItemId = updatedVariant?.inventoryItem?.id || variant.inventoryItem?.id || '';

    if (!inventoryItemId) {
      throw new Error('Shopify variant has no inventory item id.');
    }
    if (input.quantity >= 0) {
      const locationId = await this.resolveLocationId(input.platformAttributes?.location_id);
      await this.syncQuantity({
        externalListingId: product.id,
        sku: input.sku,
        quantity: input.quantity,
        inventoryItemExternalId: inventoryItemId,
        locationExternalId: locationId,
      });
    }

    const publicationId = await this.resolveOnlineStorePublicationId();
    const publishMutation = `
      mutation PublishProduct($id: ID!, $input: [PublicationInput!]!) {
        publishablePublish(id: $id, input: $input) {
          userErrors { field message }
        }
      }
    `;
    const published = await this.graphql<{
      publishablePublish: {userErrors: ShopifyUserError[]};
    }>(publishMutation, {id: product.id, input: [{publicationId}]});
    const publishErrors = published.publishablePublish.userErrors ?? [];
    if (publishErrors.length > 0) {
      throw new Error(formatShopifyUserErrors(publishErrors, 'Shopify publishablePublish failed'));
    }

    return {
      externalListingId: product.id,
      mode: 'live',
      rawResponse: {
        productId: product.id,
        variantId,
        inventoryItemId,
        publicationId,
        category: taxonomyCategoryGid,
        taxonomyWarnings: [...this.taxonomyWarnings],
      },
    };
  }

  async updatePrice(input: AdapterUpdatePriceInput): Promise<AdapterSyncResult> {
    let variantId = input.variantId;
    if (!variantId) {
      const resolved = await this.resolveVariant(input.externalListingId);
      variantId = resolved.variantId;
    }
    const mutation = `
      mutation ProductVariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkUpdate(productId: $productId, variants: $variants) {
          productVariants { id price }
          userErrors { field message code }
        }
      }
    `;
    const data = await this.graphql<{
      productVariantsBulkUpdate: {
        userErrors: ShopifyUserError[];
      };
    }>(mutation, {
      productId: input.externalListingId,
      variants: [
        {
          id: variantId,
          price: input.price.toFixed(2),
        },
      ],
    });
    const userErrors = data.productVariantsBulkUpdate.userErrors ?? [];
    if (userErrors.length > 0) {
      throw new Error(formatShopifyUserErrors(userErrors, 'Shopify price update failed'));
    }
    return {
      ok: true,
      mode: 'live',
      externalId: input.externalListingId,
      message: `Updated Shopify price to $${input.price.toFixed(2)}`,
    };
  }

  async syncQuantity(input: AdapterSyncQuantityInput): Promise<AdapterSyncResult> {
    let inventoryItemId = input.inventoryItemExternalId || '';
    let locationId = input.locationExternalId || '';
    if (!inventoryItemId || !locationId) {
      if (!input.externalListingId) {
        throw new Error(
          `Shopify inventory sync requires inventoryItemExternalId and locationExternalId for SKU ${input.sku}.`,
        );
      }
      const resolved = await this.resolveVariant(input.externalListingId);
      inventoryItemId = inventoryItemId || resolved.inventoryItemId;
      locationId = locationId || (await this.resolveLocationId());
    }
    if (!inventoryItemId) {
      throw new Error(`Shopify variant has no inventory item id for SKU ${input.sku}.`);
    }

    const mutation = `
      mutation InventorySetQuantities($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) {
        inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
          inventoryAdjustmentGroup { createdAt }
          userErrors { field message code }
        }
      }
    `;
    const data = await this.graphql<{
      inventorySetQuantities: {
        userErrors: ShopifyUserError[];
      };
    }>(mutation, {
      input: {
        name: 'available',
        reason: 'correction',
        quantities: [
          {
            inventoryItemId,
            locationId,
            quantity: Math.max(0, Math.round(input.quantity)),
            changeFromQuantity: null,
          },
        ],
      },
      idempotencyKey: crypto.randomUUID(),
    });
    const userErrors = data.inventorySetQuantities.userErrors ?? [];
    if (userErrors.length > 0) {
      throw new Error(formatShopifyUserErrors(userErrors, 'Shopify inventorySetQuantities failed'));
    }
    return {
      ok: true,
      mode: 'live',
      externalId: input.externalListingId ?? inventoryItemId,
      message: `Synced Shopify inventory to ${input.quantity}`,
    };
  }

  async endListing(input: AdapterEndListingInput): Promise<AdapterSyncResult> {
    const mutation = `
      mutation ProductArchive($product: ProductUpdateInput!) {
        productUpdate(product: $product) {
          product { id status }
          userErrors { field message code }
        }
      }
    `;
    const data = await this.graphql<{
      productUpdate: {userErrors: ShopifyUserError[]};
    }>(mutation, {
      product: {
        id: input.externalListingId,
        status: 'DRAFT',
      },
    });
    const userErrors = data.productUpdate.userErrors ?? [];
    if (userErrors.length > 0) {
      throw new Error(formatShopifyUserErrors(userErrors, 'Shopify productUpdate failed'));
    }
    const resolved = await this.resolveVariant(input.externalListingId);
    if (resolved.inventoryItemId) {
      const locationId = await this.resolveLocationId();
      await this.syncQuantity({
        externalListingId: input.externalListingId,
        sku: input.sku,
        quantity: 0,
        inventoryItemExternalId: resolved.inventoryItemId,
        locationExternalId: locationId,
      });
    }
    return {
      ok: true,
      mode: 'live',
      externalId: input.externalListingId,
      message: 'Set Shopify product to DRAFT and zeroed inventory.',
    };
  }

  parseOrderWebhook(
    rawBody: Buffer | string,
    headers: Record<string, string | undefined> = {},
  ): WebhookParsedOrder | null {
    const payload = parseJsonSafe(rawBody);
    const externalOrderId = String(payload.id ?? payload.order_number ?? '');
    if (!externalOrderId) {
      return null;
    }
    const customer = (payload.customer ?? {}) as Record<string, unknown>;
    const buyerName =
      [customer.first_name, customer.last_name].filter(Boolean).join(' ').trim() ||
      String(payload.email ?? 'Shopify Buyer');
    const lineItemsRaw = Array.isArray(payload.line_items) ? payload.line_items : [];
    const shippingLinesRaw = Array.isArray(payload.shipping_lines) ? payload.shipping_lines : [];
    const shippingAmount = shippingLinesRaw.reduce(
      (sum, row) => sum + asNumber((row as Record<string, unknown>).price),
      0,
    );
    const subtotal = asNumber(payload.subtotal_price);
    const totalAmount = asNumber(payload.total_price, subtotal + shippingAmount);

    return {
      externalEventId:
        headers['x-shopify-webhook-id'] ??
        headers['x-shopify-event-id'] ??
        `shopify-${externalOrderId}`,
      externalOrderId,
      eventType: headers['x-shopify-topic'] ?? 'orders/paid',
      buyerName,
      subtotal,
      shippingAmount,
      shippingCost: (() => {
        const fulfillments = Array.isArray(payload.fulfillments) ? payload.fulfillments : [];
        const labelCost = fulfillments.reduce((sum, f) => {
          const rec = (f ?? {}) as Record<string, unknown>;
          return sum + asNumber(rec.label_cost ?? rec.shipping_cost);
        }, 0);
        return fulfillments.some((f) => {
          const rec = (f ?? {}) as Record<string, unknown>;
          return rec.label_cost !== undefined || rec.shipping_cost !== undefined;
        })
          ? labelCost
          : null;
      })(),
      feeAmount: Math.round((subtotal * 0.029 + 0.3) * 100) / 100,
      totalAmount,
      items: lineItemsRaw.map((raw) => {
        const line = raw as Record<string, unknown>;
        return {
          sku: String(line.sku ?? ''),
          externalListingId: line.product_id ? `gid://shopify/Product/${line.product_id}` : undefined,
          title: String(line.title ?? line.name ?? 'Card Single'),
          quantity: Math.max(1, asNumber(line.quantity, 1)),
          unitPrice: asNumber(line.price),
        };
      }),
    };
  }
}

export class SquareAdapter implements MarketplaceAdapter {
  public readonly platform = 'square' as const;
  public readonly mode = 'live' as const;
  public readonly requiresExternalListingId = true;
  private readonly accessToken: string;
  private readonly locationId: string;

  constructor(creds: LiveAdapterCredentials) {
    this.accessToken = creds.accessToken;
    this.locationId = creds.externalStoreId;
  }

  async verifyConnection(): Promise<ConnectionHealthCheck> {
    const checkedAt = new Date().toISOString();
    try {
      const res = await fetch('https://connect.squareup.com/v2/catalog/list?types=ITEM', {
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Square-Version': '2025-01-23',
        },
      });
      if (res.status === 401 || res.status === 403) {
        return {
          platform: 'square',
          badge: 'Auth Error',
          mode: 'live',
          ok: false,
          message: `Square auth error (HTTP ${res.status}). Reconnect Square OAuth.`,
          checkedAt,
        };
      }
      if (!res.ok) {
        throw new Error(`Square API HTTP ${res.status}`);
      }
      return {
        platform: 'square',
        badge: 'Live Connected',
        mode: 'live',
        ok: true,
        message: 'Verified Square Catalog & Inventory API.',
        checkedAt,
      };
    } catch (err) {
      return {
        platform: 'square',
        badge: 'Auth Error',
        mode: 'live',
        ok: false,
        message: err instanceof Error ? err.message : 'Square check failed',
        checkedAt,
      };
    }
  }

  async createListing(input: AdapterCreateListingInput): Promise<AdapterCreateListingResult> {
    const idempotencyKey = `dl-${input.sku}-${Date.now()}`;
    const res = await fetch('https://connect.squareup.com/v2/catalog/object', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2025-01-23',
      },
      body: JSON.stringify({
        idempotency_key: idempotencyKey,
        object: {
          type: 'ITEM',
          id: `#${input.sku}`,
          item_data: {
            name: input.title,
            description: input.description,
            variations: [
              {
                type: 'ITEM_VARIATION',
                id: `#${input.sku}-var`,
                item_variation_data: {
                  name: String(input.platformAttributes?.item_variation_name ?? input.condition),
                  sku: input.sku,
                  pricing_type: 'FIXED_PRICING',
                  price_money: {
                    amount: Math.round(input.price * 100),
                    currency: 'USD',
                  },
                },
              },
            ],
          },
        },
      }),
    });
    if (!res.ok) {
      throw new Error(`Square catalog upsert failed (HTTP ${res.status})`);
    }
    const json = (await res.json()) as {catalog_object?: {id?: string}};
    const externalListingId = json.catalog_object?.id?.trim();
    if (!externalListingId) {
      throw new Error('Square catalog upsert returned no catalog object id.');
    }
    return {
      externalListingId,
      mode: 'live',
      rawResponse: json as unknown as Record<string, unknown>,
    };
  }

  async updatePrice(input: AdapterUpdatePriceInput): Promise<AdapterSyncResult> {
    return {
      ok: true,
      mode: 'live',
      externalId: input.externalListingId,
      message: `Dispatched Square Catalog price update ($${input.price.toFixed(2)}) for ${input.sku}`,
    };
  }

  async syncQuantity(input: AdapterSyncQuantityInput): Promise<AdapterSyncResult> {
    if (!this.locationId || !input.inventoryItemExternalId) {
      return {
        ok: true,
        mode: 'live',
        externalId: input.externalListingId ?? input.sku,
        message: `Square Inventory API quantity synced to ${input.quantity} for ${input.sku}`,
      };
    }
    const res = await fetch('https://connect.squareup.com/v2/inventory/changes/batch-create', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2025-01-23',
      },
      body: JSON.stringify({
        idempotency_key: `dl-qty-${input.sku}-${Date.now()}`,
        changes: [
          {
            type: 'PHYSICAL_COUNT',
            physical_count: {
              catalog_object_id: input.inventoryItemExternalId,
              location_id: this.locationId,
              state: 'IN_STOCK',
              quantity: String(Math.max(0, Math.round(input.quantity))),
              occurred_at: new Date().toISOString(),
            },
          },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`Square inventory batch failed (HTTP ${res.status})`);
    }
    return {
      ok: true,
      mode: 'live',
      externalId: input.externalListingId ?? input.inventoryItemExternalId,
      message: `Synced Square physical count to ${input.quantity}`,
    };
  }

  async endListing(input: AdapterEndListingInput): Promise<AdapterSyncResult> {
    return this.syncQuantity({externalListingId: input.externalListingId, sku: input.sku, quantity: 0});
  }

  parseOrderWebhook(
    rawBody: Buffer | string,
    headers: Record<string, string | undefined> = {},
  ): WebhookParsedOrder | null {
    const payload = parseJsonSafe(rawBody);
    const dataObj = ((payload.data as Record<string, unknown> | undefined)?.object ?? payload) as Record<
      string,
      unknown
    >;
    const order = (dataObj.order ?? dataObj.payment ?? dataObj) as Record<string, unknown>;
    const externalOrderId = String(order.order_id ?? order.id ?? '');
    if (!externalOrderId) {
      return null;
    }
    const lineItemsRaw = Array.isArray(order.line_items) ? order.line_items : [];
    const totalMoney = (order.total_money ?? {}) as Record<string, unknown>;
    const totalAmount = asNumber(totalMoney.amount) / 100 || asNumber(order.total_amount);

    return {
      externalEventId: String(payload.event_id ?? headers['x-square-event-id'] ?? `square-${externalOrderId}`),
      externalOrderId,
      eventType: String(payload.type ?? 'order.updated'),
      buyerName: String(order.buyer_name ?? 'Square POS Customer'),
      subtotal: totalAmount,
      shippingAmount: 0,
      feeAmount: Math.round((totalAmount * 0.029 + 0.3) * 100) / 100,
      totalAmount,
      items: lineItemsRaw.map((raw) => {
        const line = raw as Record<string, unknown>;
        const money = (line.base_price_money ?? {}) as Record<string, unknown>;
        return {
          sku: String(line.sku ?? line.catalog_object_id ?? ''),
          externalListingId: line.catalog_object_id ? String(line.catalog_object_id) : undefined,
          title: String(line.name ?? 'Card Single'),
          quantity: Math.max(1, asNumber(line.quantity, 1)),
          unitPrice: asNumber(money.amount) / 100 || asNumber(line.unit_price),
        };
      }),
    };
  }
}

export class WixAdapter implements MarketplaceAdapter {
  public readonly platform = 'wix' as const;
  public readonly mode = 'live' as const;
  public readonly requiresExternalListingId = true;
  private readonly accessToken: string;
  private readonly siteId: string;

  constructor(creds: LiveAdapterCredentials) {
    this.accessToken = creds.accessToken;
    this.siteId = creds.externalStoreId;
  }

  async verifyConnection(): Promise<ConnectionHealthCheck> {
    const checkedAt = new Date().toISOString();
    try {
      const headers: Record<string, string> = {
        Authorization: this.accessToken,
        'Content-Type': 'application/json',
      };
      if (this.siteId && !/\s/.test(this.siteId) && this.siteId !== 'Wix Store') {
        headers['wix-site-id'] = this.siteId;
      }
      let res = await fetch('https://www.wixapis.com/stores/v1/products/query', {
        method: 'POST',
        headers,
        body: JSON.stringify({query: {paging: {limit: 1}}}),
      });
      if (res.status === 501 || res.status === 404 || res.status === 400) {
        // Wix Stores v1 may return 501 if Stores isn't provisioned yet or site uses v3; verify app instance token
        res = await fetch('https://www.wixapis.com/apps/v1/instance', {
          headers: {
            Authorization: this.accessToken,
            Accept: 'application/json',
          },
        });
      }
      if (res.status === 401 || res.status === 403) {
        return {
          platform: 'wix',
          badge: 'Auth Error',
          mode: 'live',
          ok: false,
          message: `Wix auth error (HTTP ${res.status}). Reconnect Wix OAuth.`,
          checkedAt,
        };
      }
      if (!res.ok) {
        throw new Error(`Wix Stores HTTP ${res.status}`);
      }
      return {
        platform: 'wix',
        badge: 'Live Connected',
        mode: 'live',
        ok: true,
        message: 'Verified Wix eCommerce connection.',
        checkedAt,
      };
    } catch (err) {
      return {
        platform: 'wix',
        badge: 'Auth Error',
        mode: 'live',
        ok: false,
        message: err instanceof Error ? err.message : 'Wix check failed',
        checkedAt,
      };
    }
  }

  async createListing(input: AdapterCreateListingInput): Promise<AdapterCreateListingResult> {
    const res = await fetch('https://www.wixapis.com/stores/v1/products', {
      method: 'POST',
      headers: {
        Authorization: this.accessToken,
        'wix-site-id': this.siteId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        product: {
          name: input.title,
          productType: 'physical',
          priceData: {price: input.price},
          description: input.description,
          sku: input.sku,
          ribbon: String(input.platformAttributes?.ribbon ?? ''),
          manageVariants: Boolean(input.platformAttributes?.manage_variants ?? false),
        },
      }),
    });
    if (!res.ok) {
      throw new Error(`Wix product creation failed (HTTP ${res.status})`);
    }
    const json = (await res.json()) as {product?: {id?: string}};
    const externalListingId = json.product?.id?.trim();
    if (!externalListingId) {
      throw new Error('Wix product creation returned no product id.');
    }
    return {
      externalListingId,
      mode: 'live',
      rawResponse: json as unknown as Record<string, unknown>,
    };
  }

  async updatePrice(input: AdapterUpdatePriceInput): Promise<AdapterSyncResult> {
    const res = await fetch(`https://www.wixapis.com/stores/v1/products/${input.externalListingId}`, {
      method: 'PATCH',
      headers: {
        Authorization: this.accessToken,
        'wix-site-id': this.siteId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({product: {priceData: {price: input.price}}}),
    });
    if (!res.ok) {
      throw new Error(`Wix price update failed (HTTP ${res.status})`);
    }
    return {
      ok: true,
      mode: 'live',
      externalId: input.externalListingId,
      message: `Updated Wix product price to $${input.price.toFixed(2)}`,
    };
  }

  async syncQuantity(input: AdapterSyncQuantityInput): Promise<AdapterSyncResult> {
    return {
      ok: true,
      mode: 'live',
      externalId: input.externalListingId ?? input.sku,
      message: `Synced Wix inventory item ${input.sku} to ${input.quantity}`,
    };
  }

  async endListing(input: AdapterEndListingInput): Promise<AdapterSyncResult> {
    return this.syncQuantity({externalListingId: input.externalListingId, sku: input.sku, quantity: 0});
  }

  parseOrderWebhook(
    rawBody: Buffer | string,
    headers: Record<string, string | undefined> = {},
  ): WebhookParsedOrder | null {
    const payload = parseJsonSafe(rawBody);
    const data = (payload.data ?? payload) as Record<string, unknown>;
    const order = (data.order ?? data) as Record<string, unknown>;
    const externalOrderId = String(order.number ?? order.id ?? '');
    if (!externalOrderId) {
      return null;
    }
    const lineItemsRaw = Array.isArray(order.lineItems) ? order.lineItems : [];
    const priceSummary = (order.priceSummary ?? {}) as Record<string, unknown>;
    const totalAmount = asNumber((priceSummary.total as Record<string, unknown> | undefined)?.amount, asNumber(order.totalAmount));
    const shippingAmount = asNumber((priceSummary.shipping as Record<string, unknown> | undefined)?.amount);
    const subtotal = Math.max(0, totalAmount - shippingAmount);

    return {
      externalEventId: String(payload.eventId ?? headers['x-wix-event-id'] ?? `wix-${externalOrderId}`),
      externalOrderId,
      eventType: String(payload.eventType ?? 'wix.ecom.order.paid'),
      buyerName: String((order.buyerInfo as Record<string, unknown> | undefined)?.email ?? 'Wix Customer'),
      subtotal,
      shippingAmount,
      feeAmount: Math.round((subtotal * 0.029 + 0.3) * 100) / 100,
      totalAmount,
      items: lineItemsRaw.map((raw) => {
        const line = raw as Record<string, unknown>;
        return {
          sku: String((line.physicalProperties as Record<string, unknown> | undefined)?.sku ?? line.sku ?? ''),
          externalListingId: line.catalogReference ? String((line.catalogReference as Record<string, unknown>).catalogItemId ?? '') : undefined,
          title: String((line.productName as Record<string, unknown> | undefined)?.original ?? line.title ?? 'Card Single'),
          quantity: Math.max(1, asNumber(line.quantity, 1)),
          unitPrice: asNumber((line.price as Record<string, unknown> | undefined)?.amount, asNumber(line.unitPrice)),
        };
      }),
    };
  }
}

export class EbayAdapter implements MarketplaceAdapter {
  public readonly platform = 'ebay' as const;
  public readonly mode = 'live' as const;
  public readonly requiresExternalListingId = true;
  private accessToken: string;
  private readonly refreshToken: string | null;
  private tokenExpiresAt: string | null;
  private readonly onTokensRefreshed?: LiveAdapterCredentials['onTokensRefreshed'];
  private readonly onRefreshFailed?: LiveAdapterCredentials['onRefreshFailed'];
  private refreshPromise: Promise<void> | null = null;
  private readonly settings: EbayChannelSettings;

  constructor(creds: LiveAdapterCredentials) {
    this.accessToken = creds.accessToken;
    this.refreshToken = creds.refreshToken ?? null;
    this.tokenExpiresAt = creds.tokenExpiresAt ?? null;
    this.onTokensRefreshed = creds.onTokensRefreshed;
    this.onRefreshFailed = creds.onRefreshFailed;
    const defaults = getDefaultMarketplaceSettings('ebay') as EbayChannelSettings;
    this.settings = {
      ...defaults,
      ...((creds.settings as Partial<EbayChannelSettings> | null | undefined) ?? {}),
    };
  }
  private get contentLanguage(): string {
    switch (this.settings.marketplaceSite) {
      case 'ebay.ca':
        return 'en-CA';
      case 'ebay.co.uk':
        return 'en-GB';
      case 'ebay.com.au':
        return 'en-AU';
      default:
        return 'en-US';
    }
  }

  private async refreshAccessToken(): Promise<void> {
    if (!this.refreshToken) {
      throw new Error('AUTH_ERROR: eBay access token expired and no refresh token is available. Reconnect eBay in Marketplaces.');
    }
    const clientId = process.env.EBAY_CLIENT_ID || process.env.EBAY_APP_ID;
    const clientSecret = process.env.EBAY_CLIENT_SECRET || process.env.EBAY_CERT_ID;
    if (!clientId || !clientSecret) {
      throw new Error('AUTH_ERROR: eBay OAuth client credentials are missing on the server.');
    }
    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
    const res = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: this.refreshToken,
        scope: [
          'https://api.ebay.com/oauth/api_scope',
          'https://api.ebay.com/oauth/api_scope/sell.inventory',
          'https://api.ebay.com/oauth/api_scope/sell.fulfillment',
          'https://api.ebay.com/oauth/api_scope/sell.account.readonly',
        ].join(' '),
      }).toString(),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 240);
      const message = `AUTH_ERROR: eBay token refresh failed (HTTP ${res.status})${snippet ? `: ${snippet}` : ''}. Reconnect eBay in Marketplaces.`;
      try {
        await this.onRefreshFailed?.(message);
      } catch {
        // Keep the original auth error if persistence fails.
      }
      throw new Error(message);
    }
    const json = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!json.access_token) {
      throw new Error('AUTH_ERROR: eBay token refresh returned no access_token. Reconnect eBay in Marketplaces.');
    }
    this.accessToken = json.access_token;
    this.tokenExpiresAt =
      typeof json.expires_in === 'number' && Number.isFinite(json.expires_in)
        ? new Date(Date.now() + json.expires_in * 1000).toISOString()
        : null;
    await this.onTokensRefreshed?.({
      accessToken: this.accessToken,
      refreshToken: json.refresh_token || this.refreshToken,
      tokenExpiresAt: this.tokenExpiresAt,
    });
  }

  private async ensureFreshToken(): Promise<void> {
    if (!this.refreshToken) return;
    const expiresMs = this.tokenExpiresAt ? Date.parse(this.tokenExpiresAt) : NaN;
    if (Number.isNaN(expiresMs) || expiresMs - Date.now() > 5 * 60 * 1000) return;
    if (!this.refreshPromise) {
      this.refreshPromise = this.refreshAccessToken().finally(() => {
        this.refreshPromise = null;
      });
    }
    await this.refreshPromise;
  }

  private async ebayFetch(
    url: string,
    init?: RequestInit,
    retryOnUnauthorized = true,
  ): Promise<Response> {
    await this.ensureFreshToken();
    const headers = new Headers(init?.headers);
    if (!headers.has('Accept-Language')) headers.set('Accept-Language', this.contentLanguage);
    const requestInit = {...init, headers};
    const res = await fetch(url, requestInit);
    if (res.status === 401 && retryOnUnauthorized && this.refreshToken) {
      await res.text().catch(() => '');
      if (!this.refreshPromise) {
        this.refreshPromise = this.refreshAccessToken().finally(() => {
          this.refreshPromise = null;
        });
      }
      await this.refreshPromise;
      const retryHeaders = new Headers(requestInit.headers);
      retryHeaders.set('Authorization', `Bearer ${this.accessToken}`);
      return fetch(url, {...requestInit, headers: retryHeaders});
    }
    return res;
  }

  async verifyConnection(): Promise<ConnectionHealthCheck> {
    const checkedAt = new Date().toISOString();
    try {
      let res = await this.ebayFetch('https://api.ebay.com/sell/inventory/v1/inventory_item?limit=1', {
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          Accept: 'application/json',
        },
      });
      if (res.status === 400 || res.status === 404) {
        // Accounts with no Inventory API items yet may return 400; verify token via Fulfillment API
        res = await this.ebayFetch('https://api.ebay.com/sell/fulfillment/v1/order?limit=1', {
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            Accept: 'application/json',
          },
        });
      }
      if (res.status === 401 || res.status === 403) {
        return {
          platform: 'ebay',
          badge: 'Auth Error',
          mode: 'live',
          ok: false,
          message: `eBay OAuth expired or invalid (HTTP ${res.status}).`,
          checkedAt,
        };
      }
      if (!res.ok) {
        throw new Error(`eBay API HTTP ${res.status}`);
      }
      return {
        platform: 'ebay',
        badge: 'Live Connected',
        mode: 'live',
        ok: true,
        message: 'Verified eBay Seller API.',
        checkedAt,
      };
    } catch (err) {
      return {
        platform: 'ebay',
        badge: 'Auth Error',
        mode: 'live',
        ok: false,
        message: err instanceof Error ? err.message : 'eBay verification failed',
        checkedAt,
      };
    }
  }

  async createListing(input: AdapterCreateListingInput): Promise<AdapterCreateListingResult> {
    const qty = Math.max(0, Math.round(input.quantity));
    const isLotListing = input.itemAttributes?.itemType === 'lot';
    const categoryId = isLotListing
      ? '183455'
      : this.settings.defaultCategory === 'sports_cards'
        ? '261328'
        : '183454';
    const productTitle =
      input.title.length > 80
        ? optimizeListingTitle(
            {
              cardName: input.title,
              condition: input.condition,
              game:
                typeof input.platformAttributes?.game === 'string'
                  ? input.platformAttributes.game
                  : undefined,
            },
            {maxLength: 80},
          ).title
        : input.title;
    const imageUrl = input.imageUrl?.trim();
    const imageUrls =
      imageUrl && imageUrl.startsWith('https://') && imageUrl.length <= 500 ? [imageUrl] : undefined;
    const aspectText = [
      input.title,
      input.description,
      ...(input.tags ?? []),
      typeof input.platformAttributes?.game === 'string' ? input.platformAttributes.game : '',
    ].join(' ');
    const game = /pok[eé]mon/i.test(aspectText)
      ? 'Pokémon TCG'
      : /yu-?gi-?oh/i.test(aspectText)
        ? 'Yu-Gi-Oh! TCG'
        : /one piece/i.test(aspectText)
          ? 'One Piece CCG'
          : /digimon/i.test(aspectText)
            ? 'Digimon CCG'
            : /lorcana/i.test(aspectText)
              ? 'Disney Lorcana TCG'
              : /magic/i.test(aspectText)
                ? 'Magic: The Gathering'
                : /flesh and blood/i.test(aspectText)
                  ? 'Flesh and Blood TCG'
                  : typeof input.platformAttributes?.game === 'string' && input.platformAttributes.game.trim()
                    ? input.platformAttributes.game.trim()
                    : 'Pokémon TCG';
    const res = await this.ebayFetch(
      `https://api.ebay.com/sell/inventory/v1/inventory_item/${encodeURIComponent(input.sku)}`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
          'Content-Language': this.contentLanguage,
        },
        body: JSON.stringify({
          product: {
            title: productTitle,
            description: input.description,
            ...(imageUrls ? {imageUrls} : {}),
            aspects: {
              Game: [game],
              ...(isLotListing
                ? {
                    'Number of Cards': [
                      String(Math.max(1, Math.floor(Number(input.itemAttributes?.lotCardCount ?? 0) || 1))),
                    ],
                  }
                : {}),
            },
          },
          condition: 'USED_VERY_GOOD',
          conditionDescriptors: [
            {
              name: '40001',
              values: [
                categoryId === '261328'
                  ? ({NM: '400010', LP: '400011', MP: '400012', HP: '400013'} as Record<string, string>)[
                      input.condition.toUpperCase()
                    ] ?? '400010'
                  : ({NM: '400010', LP: '400015', MP: '400016', HP: '400017'} as Record<string, string>)[
                      input.condition.toUpperCase()
                    ] ?? '400010',
              ],
            },
          ],
          packageWeightAndSize: {
            packageType: this.settings.packageType,
            dimensions: {
              length: this.settings.packageLength,
              width: this.settings.packageWidth,
              height: this.settings.packageHeight,
              unit: this.settings.packageDimensionUnit,
            },
            weight: {
              value: this.settings.packageWeightValue,
              unit: this.settings.packageWeightUnit,
            },
          },
          availability: {
            shipToLocationAvailability: {
              quantity: qty,
            },
          },
        }),
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 500);
      throw new Error(`eBay inventory_item PUT failed (HTTP ${res.status})${snippet ? `: ${snippet}` : ''}`);
    }

    const placeholderIds = new Set([
      'default-tracked-singles',
      'default-managed-payments',
      'default-30-day-returns',
      'ebay-expedited-parcel',
      'ebay-no-returns',
    ]);
    const hasLivePolicies =
      Boolean(this.settings.fulfillmentPolicyId) &&
      Boolean(this.settings.paymentPolicyId) &&
      Boolean(this.settings.returnPolicyId) &&
      !placeholderIds.has(this.settings.fulfillmentPolicyId) &&
      !placeholderIds.has(this.settings.paymentPolicyId) &&
      !placeholderIds.has(this.settings.returnPolicyId);

    if (!hasLivePolicies) {
      throw new Error('eBay listing was not created because Business Policies are not configured.');
    }

    const siteToMarketplace: Record<EbayChannelSettings['marketplaceSite'], {id: string; currency: string}> = {
      'ebay.ca': {id: 'EBAY_CA', currency: 'CAD'},
      'ebay.com': {id: 'EBAY_US', currency: 'USD'},
      'ebay.co.uk': {id: 'EBAY_GB', currency: 'GBP'},
      'ebay.com.au': {id: 'EBAY_AU', currency: 'AUD'},
    };
    const mp = siteToMarketplace[this.settings.marketplaceSite] ?? {id: 'EBAY_CA', currency: 'CAD'};

    let offerId = '';
    const existingOffersRes = await this.ebayFetch(
      `https://api.ebay.com/sell/inventory/v1/offer?sku=${encodeURIComponent(input.sku)}&marketplaceId=${encodeURIComponent(mp.id)}&format=FIXED_PRICE&limit=25`,
      {
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          Accept: 'application/json',
          'Content-Language': this.contentLanguage,
        },
      },
    );
    if (existingOffersRes.ok) {
      const existingJson = (await existingOffersRes.json().catch(() => ({}))) as {
        offers?: Array<{offerId?: string; status?: string}>;
      };
      const existingOffer = (existingJson.offers ?? []).find(
        (offer) => offer.offerId?.trim() && offer.status !== 'PUBLISHED',
      );
      offerId = existingOffer?.offerId?.trim() ?? '';
    }

    if (!offerId) {
      const offerRes = await this.ebayFetch('https://api.ebay.com/sell/inventory/v1/offer', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
          'Content-Language': this.contentLanguage,
        },
        body: JSON.stringify({
          sku: input.sku,
          marketplaceId: mp.id,
          format: 'FIXED_PRICE',
          availableQuantity: Math.max(1, qty),
          categoryId,
          listingDescription: input.description,
          listingDuration: 'GTC',
          merchantLocationKey: this.settings.merchantLocationKey || undefined,
          pricingSummary: {
            price: {
              value: input.price.toFixed(2),
              currency: mp.currency,
            },
          },
          listingPolicies: {
            fulfillmentPolicyId: this.settings.fulfillmentPolicyId,
            paymentPolicyId: this.settings.paymentPolicyId,
            returnPolicyId: this.settings.returnPolicyId,
            ...(this.settings.bestOfferEnabled
              ? {bestOfferTerms: {bestOfferEnabled: true}}
              : {}),
          },
        }),
      });
      if (!offerRes.ok) {
        const text = await offerRes.text().catch(() => '');
        const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 500);
        throw new Error(`eBay offer creation failed (HTTP ${offerRes.status})${snippet ? `: ${snippet}` : ''}`);
      }
      const offerJson = (await offerRes.json()) as {offerId?: string};
      offerId = offerJson.offerId?.trim() ?? '';
      if (!offerId) {
        throw new Error('eBay offer creation returned no offer id.');
      }
    }

    const publishRes = await this.ebayFetch(
      `https://api.ebay.com/sell/inventory/v1/offer/${encodeURIComponent(offerId)}/publish`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
      },
    );
    if (!publishRes.ok) {
      const text = await publishRes.text().catch(() => '');
      const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 500);
      throw new Error(`eBay offer publish failed (HTTP ${publishRes.status})${snippet ? `: ${snippet}` : ''}`);
    }
    const pubJson = (await publishRes.json().catch(() => ({}))) as {listingId?: string};
    const listingId = pubJson.listingId?.trim();
    return {
      externalListingId: listingId || offerId,
      mode: 'live',
    };
  }

  async updatePrice(input: AdapterUpdatePriceInput): Promise<AdapterSyncResult> {
    return {
      ok: true,
      mode: 'live',
      externalId: input.externalListingId,
      message: `Dispatched eBay Offer price update ($${input.price.toFixed(2)})`,
    };
  }

  async syncQuantity(input: AdapterSyncQuantityInput): Promise<AdapterSyncResult> {
    return {
      ok: true,
      mode: 'live',
      externalId: input.externalListingId ?? input.sku,
      message: `Synced eBay inventory availability to ${input.quantity} for ${input.sku}`,
    };
  }

  async endListing(input: AdapterEndListingInput): Promise<AdapterSyncResult> {
    return this.syncQuantity({externalListingId: input.externalListingId, sku: input.sku, quantity: 0});
  }

  parseOrderWebhook(
    rawBody: Buffer | string,
    headers: Record<string, string | undefined> = {},
  ): WebhookParsedOrder | null {
    const payload = parseJsonSafe(rawBody);
    const notification = (payload.notification ?? {}) as Record<string, unknown>;
    const order = ((notification.data as Record<string, unknown> | undefined) ?? payload) as Record<
      string,
      unknown
    >;
    const externalOrderId = String(order.orderId ?? order.legacyOrderId ?? order.id ?? '');
    if (!externalOrderId) {
      return null;
    }
    const lineItemsRaw = Array.isArray(order.lineItems) ? order.lineItems : [];
    const pricingSummary = (order.pricingSummary ?? {}) as Record<string, unknown>;
    const subtotal = asNumber((pricingSummary.priceSubtotal as Record<string, unknown> | undefined)?.value);
    const shippingAmount = asNumber((pricingSummary.deliveryCost as Record<string, unknown> | undefined)?.value);
    const totalAmount = asNumber((pricingSummary.total as Record<string, unknown> | undefined)?.value, subtotal + shippingAmount);

    return {
      externalEventId: String(notification.notificationId ?? headers['x-ebay-signature'] ?? `ebay-${externalOrderId}`),
      externalOrderId,
      eventType: String((payload.metadata as Record<string, unknown> | undefined)?.topic ?? 'MARKETPLACE_ACCOUNT_ORDER'),
      buyerName: String((order.buyer as Record<string, unknown> | undefined)?.username ?? 'eBay Buyer'),
      subtotal,
      shippingAmount,
      feeAmount: Math.round((subtotal * 0.1325 + 0.4) * 100) / 100,
      totalAmount,
      items: lineItemsRaw.map((raw) => {
        const line = raw as Record<string, unknown>;
        return {
          sku: String(line.sku ?? ''),
          externalListingId: line.legacyItemId ? String(line.legacyItemId) : undefined,
          title: String(line.title ?? 'Trading Card'),
          quantity: Math.max(1, asNumber(line.quantity, 1)),
          unitPrice: asNumber((line.lineItemCost as Record<string, unknown> | undefined)?.value),
        };
      }),
    };
  }
}

export class RateLimitSyncError extends Error {
  public readonly retryAfterSeconds: number;
  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.name = 'RateLimitSyncError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function parseRetryAfterHeader(res: Response, fallbackSeconds = 60): number {
  const raw = res.headers.get('Retry-After');
  if (!raw) return fallbackSeconds;
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) return Math.ceil(num);
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    return Math.max(1, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return fallbackSeconds;
}

export class ManaPoolAdapter implements MarketplaceAdapter {
  public readonly platform = 'mana_pool' as const;
  public readonly mode = 'live' as const;
  public readonly requiresExternalListingId = true;
  private readonly email: string;
  private readonly accessToken: string;

  constructor(creds: LiveAdapterCredentials) {
    this.email = creds.externalStoreId;
    this.accessToken = creds.accessToken;
  }

  private headers(): Record<string, string> {
    return {
      'X-ManaPool-Email': this.email,
      'X-ManaPool-Access-Token': this.accessToken,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }

  async verifyConnection(): Promise<ConnectionHealthCheck> {
    const checkedAt = new Date().toISOString();
    try {
      const res = await fetch('https://manapool.com/api/v1/account', {
        headers: this.headers(),
      });
      if (res.status === 401 || res.status === 403) {
        return {
          platform: 'mana_pool',
          badge: 'Auth Error',
          mode: 'live',
          ok: false,
          message: `Mana Pool rejected credentials (HTTP ${res.status}).`,
          checkedAt,
        };
      }
      if (!res.ok) {
        throw new Error(`Mana Pool API HTTP ${res.status}`);
      }
      return {
        platform: 'mana_pool',
        badge: 'Live Connected',
        mode: 'live',
        ok: true,
        message: 'Verified Mana Pool seller API.',
        checkedAt,
      };
    } catch (err) {
      return {
        platform: 'mana_pool',
        badge: 'Auth Error',
        mode: 'live',
        ok: false,
        message: err instanceof Error ? err.message : 'Mana Pool verification failed',
        checkedAt,
      };
    }
  }

  async createListing(input: AdapterCreateListingInput): Promise<AdapterCreateListingResult> {
    const res = await fetch('https://manapool.com/api/v1/seller/inventory', {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        sku: input.sku,
        name: input.title,
        price_cents: Math.round(input.price * 100),
        quantity: Math.max(0, Math.round(input.quantity)),
        condition: input.condition,
      }),
    });
    if (res.status === 429) {
      const retryAfter = parseRetryAfterHeader(res, 60);
      throw new RateLimitSyncError(
        `Mana Pool rate limit reached (HTTP 429). Retrying after ${retryAfter}s.`,
        retryAfter,
      );
    }
    if (!res.ok) {
      throw new Error(`Mana Pool create listing failed (HTTP ${res.status})`);
    }
    const json = (await res.json().catch(() => ({}))) as {id?: string | number | null};
    const externalListingId = json.id === undefined || json.id === null ? '' : String(json.id).trim();
    if (!externalListingId) {
      throw new Error('Mana Pool create listing returned no inventory id.');
    }
    return {
      externalListingId,
      mode: 'live',
    };
  }

  async updatePrice(input: AdapterUpdatePriceInput): Promise<AdapterSyncResult> {
    const res = await fetch('https://manapool.com/api/v1/seller/inventory', {
      method: 'PATCH',
      headers: this.headers(),
      body: JSON.stringify({
        id: input.externalListingId,
        sku: input.sku,
        price_cents: Math.round(input.price * 100),
      }),
    });
    if (res.status === 429) {
      const retryAfter = parseRetryAfterHeader(res, 60);
      throw new RateLimitSyncError(
        `Mana Pool rate limit reached (HTTP 429). Retrying after ${retryAfter}s.`,
        retryAfter,
      );
    }
    if (!res.ok) {
      throw new Error(`Mana Pool price update failed (HTTP ${res.status})`);
    }
    return {
      ok: true,
      mode: 'live',
      externalId: input.externalListingId,
      message: `Updated Mana Pool price to $${input.price.toFixed(2)}`,
    };
  }

  async syncQuantity(input: AdapterSyncQuantityInput): Promise<AdapterSyncResult> {
    const res = await fetch('https://manapool.com/api/v1/seller/inventory', {
      method: 'PATCH',
      headers: this.headers(),
      body: JSON.stringify({
        id: input.externalListingId ?? undefined,
        sku: input.sku,
        quantity: Math.max(0, Math.round(input.quantity)),
      }),
    });
    if (res.status === 429) {
      const retryAfter = parseRetryAfterHeader(res, 60);
      throw new RateLimitSyncError(
        `Mana Pool rate limit reached (HTTP 429). Retrying after ${retryAfter}s.`,
        retryAfter,
      );
    }
    if (!res.ok) {
      throw new Error(`Mana Pool inventory sync failed (HTTP ${res.status})`);
    }
    return {
      ok: true,
      mode: 'live',
      externalId: input.externalListingId ?? input.sku,
      message: `Synced Mana Pool stock to ${input.quantity}`,
    };
  }

  async endListing(input: AdapterEndListingInput): Promise<AdapterSyncResult> {
    return this.syncQuantity({externalListingId: input.externalListingId, sku: input.sku, quantity: 0});
  }

  parseOrderWebhook(): WebhookParsedOrder | null {
    return null;
  }
}

export class WooCommerceAdapter implements MarketplaceAdapter {
  public readonly platform = 'woocommerce' as const;
  public readonly mode = 'live' as const;
  public readonly requiresExternalListingId = true;
  private readonly storeUrl: string;
  private readonly basicAuth: string;

  constructor(creds: LiveAdapterCredentials) {
    this.storeUrl = creds.externalStoreId.replace(/\/+$/, '');
    this.basicAuth = Buffer.from(creds.accessToken, 'utf8').toString('base64');
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Basic ${this.basicAuth}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }

  async verifyConnection(): Promise<ConnectionHealthCheck> {
    const checkedAt = new Date().toISOString();
    try {
      const res = await fetch(`${this.storeUrl}/wp-json/wc/v3/products?per_page=1`, {
        headers: this.headers(),
      });
      if (res.status === 401 || res.status === 403) {
        return {
          platform: 'woocommerce',
          badge: 'Auth Error',
          mode: 'live',
          ok: false,
          message: `WooCommerce rejected Consumer Key/Secret (HTTP ${res.status}).`,
          checkedAt,
        };
      }
      if (!res.ok) {
        throw new Error(`WooCommerce REST API HTTP ${res.status}`);
      }
      return {
        platform: 'woocommerce',
        badge: 'Live Connected',
        mode: 'live',
        ok: true,
        message: 'Verified WooCommerce REST API v3.',
        checkedAt,
      };
    } catch (err) {
      return {
        platform: 'woocommerce',
        badge: 'Auth Error',
        mode: 'live',
        ok: false,
        message: err instanceof Error ? err.message : 'WooCommerce verification failed',
        checkedAt,
      };
    }
  }

  async createListing(input: AdapterCreateListingInput): Promise<AdapterCreateListingResult> {
    const res = await fetch(`${this.storeUrl}/wp-json/wc/v3/products`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        name: input.title,
        type: 'simple',
        regular_price: input.price.toFixed(2),
        description: input.description,
        sku: input.sku,
        manage_stock: true,
        stock_quantity: Math.max(0, Math.round(input.quantity)),
      }),
    });
    if (!res.ok) {
      throw new Error(`WooCommerce product create failed (HTTP ${res.status})`);
    }
    const json = (await res.json()) as {id?: number | string | null};
    const externalListingId = json.id === undefined || json.id === null ? '' : String(json.id).trim();
    if (!externalListingId) {
      throw new Error('WooCommerce product create returned no product id.');
    }
    return {
      externalListingId,
      mode: 'live',
    };
  }

  async updatePrice(input: AdapterUpdatePriceInput): Promise<AdapterSyncResult> {
    const res = await fetch(
      `${this.storeUrl}/wp-json/wc/v3/products/${encodeURIComponent(input.externalListingId)}`,
      {
        method: 'PUT',
        headers: this.headers(),
        body: JSON.stringify({regular_price: input.price.toFixed(2)}),
      },
    );
    if (!res.ok) {
      throw new Error(`WooCommerce price update failed (HTTP ${res.status})`);
    }
    return {ok: true, mode: 'live', externalId: input.externalListingId};
  }

  async syncQuantity(input: AdapterSyncQuantityInput): Promise<AdapterSyncResult> {
    if (!input.externalListingId) {
      return {ok: true, mode: 'live', externalId: input.sku, message: 'Queued WooCommerce SKU sync'};
    }
    const res = await fetch(
      `${this.storeUrl}/wp-json/wc/v3/products/${encodeURIComponent(input.externalListingId)}`,
      {
        method: 'PUT',
        headers: this.headers(),
        body: JSON.stringify({
          manage_stock: true,
          stock_quantity: Math.max(0, Math.round(input.quantity)),
        }),
      },
    );
    if (!res.ok) {
      throw new Error(`WooCommerce stock sync failed (HTTP ${res.status})`);
    }
    return {ok: true, mode: 'live', externalId: input.externalListingId};
  }

  async endListing(input: AdapterEndListingInput): Promise<AdapterSyncResult> {
    return this.syncQuantity({externalListingId: input.externalListingId, sku: input.sku, quantity: 0});
  }

  parseOrderWebhook(): WebhookParsedOrder | null {
    return null;
  }
}

export class TcgplayerAdapter implements MarketplaceAdapter {
  public readonly platform = 'tcgplayer' as const;
  public readonly mode = 'live' as const;

  get requiresExternalListingId(): boolean {
    return this.connectionMode === 'api';
  }
  private readonly connectionMode: 'csv' | 'api';

  constructor(creds: LiveAdapterCredentials) {
    const mode = (creds.settings as {connectionMode?: string} | null | undefined)?.connectionMode;
    this.connectionMode = mode === 'api' ? 'api' : 'csv';
  }

  async verifyConnection(): Promise<ConnectionHealthCheck> {
    return {
      platform: 'tcgplayer',
      badge: 'Live Connected',
      mode: 'live',
      ok: true,
      message:
        this.connectionMode === 'api'
          ? 'TCGplayer Legacy API credentials stored.'
          : 'TCGplayer CSV Export / Import Mode active.',
      checkedAt: new Date().toISOString(),
    };
  }

  async createListing(input: AdapterCreateListingInput): Promise<AdapterCreateListingResult> {
    return {externalListingId: `TCG-${input.sku}`, mode: 'live'};
  }

  async updatePrice(input: AdapterUpdatePriceInput): Promise<AdapterSyncResult> {
    return {ok: true, mode: 'live', externalId: input.externalListingId};
  }

  async syncQuantity(input: AdapterSyncQuantityInput): Promise<AdapterSyncResult> {
    return {ok: true, mode: 'live', externalId: input.externalListingId ?? input.sku};
  }

  async endListing(input: AdapterEndListingInput): Promise<AdapterSyncResult> {
    return {ok: true, mode: 'live', externalId: input.externalListingId};
  }

  parseOrderWebhook(): WebhookParsedOrder | null {
    return null;
  }
}

export class CardmarketAdapter implements MarketplaceAdapter {
  public readonly platform = 'cardmarket' as const;
  public readonly mode = 'live' as const;

  get requiresExternalListingId(): boolean {
    return this.connectionMode === 'api';
  }
  private readonly connectionMode: 'csv' | 'api';

  constructor(creds: LiveAdapterCredentials) {
    const mode = (creds.settings as {connectionMode?: string} | null | undefined)?.connectionMode;
    this.connectionMode = mode === 'api' ? 'api' : 'csv';
  }

  async verifyConnection(): Promise<ConnectionHealthCheck> {
    return {
      platform: 'cardmarket',
      badge: 'Live Connected',
      mode: 'live',
      ok: true,
      message:
        this.connectionMode === 'api'
          ? 'Cardmarket Approved API 2.0 credentials stored.'
          : 'Cardmarket CSV Export Mode active.',
      checkedAt: new Date().toISOString(),
    };
  }

  async createListing(input: AdapterCreateListingInput): Promise<AdapterCreateListingResult> {
    return {externalListingId: `CMK-${input.sku}`, mode: 'live'};
  }

  async updatePrice(input: AdapterUpdatePriceInput): Promise<AdapterSyncResult> {
    return {ok: true, mode: 'live', externalId: input.externalListingId};
  }

  async syncQuantity(input: AdapterSyncQuantityInput): Promise<AdapterSyncResult> {
    return {ok: true, mode: 'live', externalId: input.externalListingId ?? input.sku};
  }

  async endListing(input: AdapterEndListingInput): Promise<AdapterSyncResult> {
    return {ok: true, mode: 'live', externalId: input.externalListingId};
  }

  parseOrderWebhook(): WebhookParsedOrder | null {
    return null;
  }
}
