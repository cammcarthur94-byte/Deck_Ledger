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
} from '@/src/lib/marketplaces/adapters';
import {decryptSecret} from '@/src/lib/marketplaces/crypto';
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
    const reason = 'Missing MARKETPLACE_ENCRYPTION_KEY on server; falling back to Simulated.';
    return {
      adapter: new SimulatedAdapter(platform, reason),
      badge: 'Missing Key',
      isLiveReady: false,
      reason,
    };
  }

  const missingPlatformEnv = REQUIRED_ENV_BY_PLATFORM[platform].filter((envName) => !process.env[envName]);
  if (missingPlatformEnv.length > 0) {
    const reason = `Missing server env keys: ${missingPlatformEnv.join(', ')}`;
    return {
      adapter: new SimulatedAdapter(platform, reason),
      badge: 'Missing Key',
      isLiveReady: false,
      reason,
    };
  }

  if (!connection.encrypted_access_token) {
    const reason = `Live mode selected for ${platform}, but no encrypted OAuth token is stored.`;
    return {
      adapter: new SimulatedAdapter(platform, reason),
      badge: 'Missing Key',
      isLiveReady: false,
      reason,
    };
  }

  let accessToken: string;
  try {
    accessToken = decryptSecret(connection.encrypted_access_token, keyValue);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unable to decrypt stored access token';
    return {
      adapter: new SimulatedAdapter(platform, reason),
      badge: 'Auth Error',
      isLiveReady: false,
      reason,
    };
  }

  const creds = {
    accessToken,
    externalStoreId: connection.external_store_id || connection.account_label || '',
    settings: connection.settings ?? null,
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
