import {createClient, type SupabaseClient} from '@supabase/supabase-js';

export function getServiceSupabase(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return null;
  }
  return createClient(url, serviceKey, {
    auth: {persistSession: false, autoRefreshToken: false},
  });
}

export async function authorizeOrgMemberRequest(params: {
  supabase: SupabaseClient;
  authHeader: string | undefined;
  orgId: string;
}): Promise<
  {ok: true; userId: string; role: string} | {ok: false; status: number; error: string}
> {
  const token = params.authHeader?.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return {ok: false, status: 401, error: 'Missing Authorization Bearer token.'};
  }
  const {data: userData, error: userError} = await params.supabase.auth.getUser(token);
  if (userError || !userData.user) {
    return {ok: false, status: 401, error: 'Invalid or expired session token.'};
  }
  const {data: member, error: memberErr} = await params.supabase
    .from('org_members')
    .select('role')
    .eq('org_id', params.orgId)
    .eq('user_id', userData.user.id)
    .maybeSingle();

  if (memberErr || !member) {
    return {ok: false, status: 403, error: 'User does not belong to this organization.'};
  }
  return {ok: true, userId: userData.user.id, role: (member as {role: string}).role};
}

export async function authorizeOrgAdminRequest(params: {
  supabase: SupabaseClient;
  authHeader: string | undefined;
  orgId: string;
}): Promise<{ok: true; userId: string} | {ok: false; status: number; error: string}> {
  const memberAuth = await authorizeOrgMemberRequest(params);
  if (!memberAuth.ok) {
    return memberAuth;
  }
  if (memberAuth.role !== 'owner' && memberAuth.role !== 'admin') {
    return {ok: false, status: 403, error: 'Owner or admin role required.'};
  }
  return {ok: true, userId: memberAuth.userId};
}

export async function resolveAuthenticatedOrg(
  req: {
    headers?: {authorization?: string | string[]};
    body?: unknown;
    query?: Record<string, unknown>;
  },
  supabase: SupabaseClient,
): Promise<
  | {ok: true; orgId: string; userId: string; email: string | null}
  | {ok: false; status: number; error: string}
> {
  const rawAuth = req.headers?.authorization;
  const authHeader = typeof rawAuth === 'string' ? rawAuth : undefined;
  const token = authHeader?.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return {ok: false, status: 401, error: 'Missing Authorization Bearer token.'};
  }

  const bodyOrgId =
    req.body && typeof req.body === 'object' && typeof (req.body as {orgId?: unknown}).orgId === 'string'
      ? (req.body as {orgId: string}).orgId.trim()
      : '';
  const queryOrgId =
    req.query && typeof req.query.orgId === 'string' ? req.query.orgId.trim() : '';
  const requestedOrgId = bodyOrgId || queryOrgId;

  const {data: userData, error: userErr} = await supabase.auth.getUser(token);
  if (userErr || !userData.user) {
    return {ok: false, status: 401, error: 'Invalid or expired session token.'};
  }

  if (requestedOrgId) {
    const memberAuth = await authorizeOrgMemberRequest({
      supabase,
      authHeader,
      orgId: requestedOrgId,
    });
    if (!memberAuth.ok) {
      return memberAuth;
    }
    return {
      ok: true,
      orgId: requestedOrgId,
      userId: userData.user.id,
      email: userData.user.email ?? null,
    };
  }

  const {data: members, error: memberErr} = await supabase
    .from('org_members')
    .select('org_id')
    .eq('user_id', userData.user.id)
    .limit(2);

  const list = (members ?? []) as Array<{org_id: string}>;
  if (memberErr || list.length === 0) {
    return {ok: false, status: 403, error: 'User does not belong to an organization.'};
  }
  if (list.length > 1) {
    return {ok: false, status: 400, error: 'orgId is required for multi-organization accounts.'};
  }

  return {
    ok: true,
    orgId: list[0].org_id,
    userId: userData.user.id,
    email: userData.user.email ?? null,
  };
}
