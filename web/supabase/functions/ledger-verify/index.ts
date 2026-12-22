// Reconcile only the authenticated staff member's branch. No service role.
import { differences } from '../../../src/ledger-verification.mjs';
import { assembleLedger } from '../../../src/ledger-download.mjs';
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { normalizeLedger } from '../../../src/materials.mjs';
import { trimHistory } from '../../../src/history-window.mjs';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-psl-branch',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers });
  if (request.method !== 'POST') return reply(405, { error: 'Use POST.' });
  const authorization = request.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return reply(401, { error: 'Sign in first.' });
  let body: { shopId?: unknown; cutoff?: unknown; known?: unknown };
  try {
    body = await request.json();
  } catch {
    return reply(400, { error: 'Invalid request.' });
  }
  if (typeof body.shopId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.shopId))
    return reply(400, { error: 'Invalid business.' });
  if (
    !Array.isArray(body.known) ||
    body.known.length > 30000 ||
    body.known.some((key) => typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key))
  )
    return reply(400, { error: 'Invalid summary.' });
  if (
    body.cutoff != null &&
    (typeof body.cutoff !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(body.cutoff) ||
      Number.isNaN(Date.parse(body.cutoff)))
  )
    return reply(400, { error: 'Invalid history window.' });
  const branch = request.headers.get('x-psl-branch');
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization, ...(branch ? { 'x-psl-branch': branch } : {}) } },
    auth: { persistSession: false },
  });
  try {
    const data = await assembleLedger(async (part: string | null, since: string | null) => {
      const request = client.rpc('get_ledger_changes', { p_shop: body.shopId, p_since: since, p_slim: true });
      if (part) request.setHeader('x-psl-part', part);
      const { data, error } = await request;
      if (error) throw Error(error.message);
      return data;
    });
    const copy = normalizeLedger(data.ledger);
    const ledger = typeof body.cutoff === 'string' ? trimHistory(copy, body.cutoff).ledger : copy;
    return reply(200, await differences(ledger, body.known, data.cursor));
  } catch {
    return reply(503, { error: 'Could not verify this workspace. Try again later.' });
  }
});
