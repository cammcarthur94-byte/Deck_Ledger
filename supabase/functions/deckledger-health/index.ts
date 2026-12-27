// Supabase Edge Function: deckledger-health
// Deploy after review with: npx supabase functions deploy deckledger-health --yes

import {createClient} from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {headers: corsHeaders});
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return new Response(
      JSON.stringify({ok: false, message: 'Sign in required to invoke deckledger-health.'}),
      {
        status: 401,
        headers: {...corsHeaders, 'Content-Type': 'application/json'},
      },
    );
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const supabaseKey =
    Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY') ?? '';

  const client = createClient(supabaseUrl, supabaseKey, {
    global: {headers: {Authorization: authHeader}},
  });

  const {
    data: {user},
    error,
  } = await client.auth.getUser();

  if (error || !user) {
    return new Response(
      JSON.stringify({ok: false, message: 'Could not verify your Supabase session.'}),
      {
        status: 401,
        headers: {...corsHeaders, 'Content-Type': 'application/json'},
      },
    );
  }

  return new Response(
    JSON.stringify({
      ok: true,
      projectRef: 'omuufuvriipyabhtfihu',
      authenticated: true,
      userId: user.id,
      email: user.email ?? null,
      timestamp: new Date().toISOString(),
      message: `Edge Function connected for ${user.email ?? 'signed-in user'}.`,
    }),
    {
      status: 200,
      headers: {...corsHeaders, 'Content-Type': 'application/json'},
    },
  );
});
