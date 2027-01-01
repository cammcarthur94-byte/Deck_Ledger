import {
  CardmarketAdapter,
  EbayAdapter,
  ManaPoolAdapter,
  ShopifyAdapter,
  SimulatedAdapter,
  SquareAdapter,
  TcgplayerAdapter,
  WixAdapter,
  WooCommerceAdapter,
  type LiveAdapterCredentials,
} from '@/src/lib/marketplaces/adapters';
import {decryptSecret, encryptSecret} from '@/src/lib/marketplaces/crypto';
import {getServiceSupabase} from '@/src/lib/marketplaces/serverClient';
import type {MarketplaceAdapter} from '@/src/lib/marketplaces/types';
import type {ConnectionHealthLabel, MarketplacePlatform} from '@/src/types/domain';

export interface ServerConnectionRecord {
  id: string;
  org_id: string;
  platform: MarketplacePlatform;
  account_label: string;
  external_store_id: string | null;
  status: 'connected' | 'disconnected' | 'error' | 'syncing';
  mode: 'live' | 'simulated';
  encrypted_access_token?: string | null;
  encrypted_refresh_token?: string | null;
  encrypted_webhook_secret?: string | null;
  token_expires_at?: string | null;
  settings?: Record<string, unknown> | null;
}

export interface AdapterResolutionResult {
  adapter: MarketplaceAdapter;
  badge: ConnectionHealthLabel;
  isLiveReady: boolean;
  reason: string;
}

const REQUIRED_ENV_BY_PLATFORM: Record<MarketplacePlatform, string[]> = {
  shopify: [],
  ebay: [],
  square: [],
  wix: [],
  mana_pool: [],
  woocommerce: [],
  tcgplayer: [],
  cardmarket: [],
};

export function resolveMarketplaceAdapter(
  connection: ServerConnectionRecord | null | undefined,
  encryptionKey?: string | null,
): AdapterResolutionResult {
  const platform: MarketplacePlatform = connection?.platform ?? 'shopify';

  if (!connection || connection.mode !== 'live') {
    const reason =
      connection?.status === 'disconnected'
        ? `${platform} is disconnected; using Simulated sandbox adapter.`
        : `${platform} is running in Simulated sandbox mode.`;
    return {
      adapter: new SimulatedAdapter(platform, reason),
      badge: 'Simulated',
      isLiveReady: false,
      reason,
    };
  }

  const keyValue = (encryptionKey ?? process.env.MARKETPLACE_ENCRYPTION_KEY ?? '').trim();
  if (!keyValue) {
    throw new Error(
      `Live ${platform} connection ${connection.id} cannot be resolved: MARKETPLACE_ENCRYPTION_KEY is missing on the server.`,
    );
  }

  const missingPlatformEnv = REQUIRED_ENV_BY_PLATFORM[platform].filter((envName) => !process.env[envName]);
  if (missingPlatformEnv.length > 0) {
    throw new Error(
      `Live ${platform} connection ${connection.id} is missing server env keys: ${missingPlatformEnv.join(', ')}.`,
    );
  }

  if (platform === 'shopify' && !connection.external_store_id?.trim()) {
    throw new Error(
      `Live shopify connection ${connection.id} is missing shop_domain (external_store_id). Reconnect it in Marketplaces.`,
    );
  }

  if (!connection.encrypted_access_token) {
    throw new Error(
      `Live ${platform} connection ${connection.id} is missing access_token_encrypted (encrypted_access_token). Reconnect it in Marketplaces.`,
    );
  }

  let accessToken: string;
  try {
    accessToken = decryptSecret(connection.encrypted_access_token, keyValue);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unable to decrypt stored access token';
    throw new Error(
      `Live ${platform} connection ${connection.id} has an unreadable access token: ${reason}`,
    );
  }

  let refreshToken: string | null = null;
  if ((platform === 'shopify' || platform === 'ebay') && connection.encrypted_refresh_token) {
    try {
      refreshToken = decryptSecret(connection.encrypted_refresh_token, keyValue);
    } catch {
      refreshToken = null;
    }
  }

  const persistRefreshedTokens: LiveAdapterCredentials['onTokensRefreshed'] = async (tokens) => {
    const supabase = getServiceSupabase();
    if (!supabase) {
      throw new Error(`Supabase service client unavailable; cannot persist refreshed ${platform} tokens.`);
    }
    const patch: Record<string, unknown> = {
      encrypted_access_token: encryptSecret(tokens.accessToken, keyValue),
      token_expires_at: tokens.tokenExpiresAt,
      updated_at: new Date().toISOString(),
    };
    if (tokens.refreshToken) {
      patch.encrypted_refresh_token = encryptSecret(tokens.refreshToken, keyValue);
    }
    const {error} = await supabase
      .from('marketplace_connections')
      .update(patch)
      .eq('id', connection.id);
    if (error) {
      throw new Error(`Failed to persist refreshed ${platform} tokens: ${error.message}`);
    }
  };

  const markNeedsReconnect: LiveAdapterCredentials['onRefreshFailed'] = async () => {
    const supabase = getServiceSupabase();
    if (!supabase) return;
    await supabase
      .from('marketplace_connections')
      .update({status: 'error', updated_at: new Date().toISOString()})
      .eq('id', connection.id);
  };

  const persistSettingsPatch: LiveAdapterCredentials['onSettingsUpdated'] = async (patch) => {
    if (platform !== 'shopify') return;
    const supabase = getServiceSupabase();
    if (!supabase) return;
    const merged = {
      ...((connection.settings ?? {}) as Record<string, unknown>),
      ...patch,
    };
    connection.settings = merged;
    await supabase
      .from('marketplace_connections')
      .update({settings: merged, updated_at: new Date().toISOString()})
      .eq('id', connection.id);
  };

  const creds = {
    accessToken,
    externalStoreId: connection.external_store_id || connection.account_label || '',
    settings: connection.settings ?? null,
    refreshToken: platform === 'shopify' || platform === 'ebay' ? refreshToken : null,
    tokenExpiresAt:
      platform === 'shopify' || platform === 'ebay' ? connection.token_expires_at ?? null : null,
    onTokensRefreshed:
      platform === 'shopify' || platform === 'ebay' ? persistRefreshedTokens : undefined,
    onRefreshFailed:
      platform === 'shopify' || platform === 'ebay' ? markNeedsReconnect : undefined,
    onSettingsUpdated: platform === 'shopify' ? persistSettingsPatch : undefined,
  };

  let adapter: MarketplaceAdapter;
  if (platform === 'shopify') {
    adapter = new ShopifyAdapter(creds);
  } else if (platform === 'square') {
    adapter = new SquareAdapter(creds);
  } else if (platform === 'wix') {
    adapter = new WixAdapter(creds);
  } else if (platform === 'mana_pool') {
    adapter = new ManaPoolAdapter(creds);
  } else if (platform === 'woocommerce') {
    adapter = new WooCommerceAdapter(creds);
  } else if (platform === 'tcgplayer') {
    adapter = new TcgplayerAdapter(creds);
  } else if (platform === 'cardmarket') {
    adapter = new CardmarketAdapter(creds);
  } else {
    adapter = new EbayAdapter(creds);
  }

  return {
    adapter,
    badge: 'Live Connected',
    isLiveReady: true,
    reason: `Live ${platform} credentials decrypted and ready.`,
  };
}
