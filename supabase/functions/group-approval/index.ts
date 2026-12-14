import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const jsonResponse = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const constantTimeEquals = (left: string, right: string) => {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return difference === 0;
};

const hashClientAddress = async (address: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(address));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  const approvalPassword = Deno.env.get('APPROVAL_PASSWORD');
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!approvalPassword || !supabaseUrl || !serviceRoleKey) {
    return jsonResponse(503, { error: 'Approval service is not configured.' });
  }
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let body: {
    action?: string;
    groupId?: string;
    remarks?: string;
    reason?: string;
    password?: string;
    approver?: { name?: string; role?: string };
  };
  try {
    body = await request.json();
  } catch {
    return jsonResponse(400, { error: 'A valid JSON request is required.' });
  }

  if (
    typeof body.groupId !== 'string'
    || !body.groupId
    || !['approve', 'reject'].includes(body.action ?? '')
    || typeof body.password !== 'string'
  ) {
    return jsonResponse(400, { error: 'A group and valid action are required.' });
  }

  const clientAddress = request.headers.get('cf-connecting-ip')
    ?? request.headers.get('x-real-ip')
    ?? request.headers.get('x-forwarded-for')?.split(',')[0].trim()
    ?? crypto.randomUUID();
  const { data: allowed, error: rateLimitError } = await supabase.rpc('check_approval_rate_limit', {
    p_client_hash: await hashClientAddress(clientAddress),
    p_max_attempts: 5,
    p_window_seconds: 900,
  });
  if (rateLimitError) {
    return jsonResponse(503, { error: 'Approval security checks are unavailable.' });
  }
  if (!allowed) {
    return jsonResponse(429, { error: 'Too many attempts. Try again in 15 minutes.' });
  }

  if (!constantTimeEquals(body.password ?? '', approvalPassword)) {
    return jsonResponse(401, { error: 'The approval password is incorrect.' });
  }

  const { data: row, error: readError } = await supabase
    .from('groups')
    .select('id,status,document')
    .eq('id', body.groupId)
    .maybeSingle();

  if (readError) return jsonResponse(500, { error: 'Could not load the project application.' });
  if (!row) return jsonResponse(404, { error: 'Project application not found.' });
  if (row.status !== 'pending-approval') {
    return jsonResponse(409, { error: 'This application is no longer pending approval.' });
  }

  const now = new Date().toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const approverName = body.approver?.name?.trim() || 'Authorized Administrator';
  const approverRole = body.approver?.role?.trim() || 'Administrator';
  const approved = body.action === 'approve';
  const group = {
    ...row.document,
    status: approved ? 'in-progress' : 'rejected',
    currentlyInLab: false,
    approval: {
      ...(row.document.approval ?? {}),
      ...(approved
        ? {
            approvedBy: approverName,
            approvedRole: approverRole,
            approvedAt: now,
            remarks: body.remarks?.trim() || 'Approved for laboratory prototyping.',
          }
        : {
            rejectedBy: approverName,
            rejectedRole: approverRole,
            rejectedAt: now,
            rejectionReason: body.reason?.trim() || 'The project proposal was declined.',
          }),
    },
  };

  const { data: updatedRow, error: updateError } = await supabase
    .from('groups')
    .update({ status: group.status, document: group })
    .eq('id', body.groupId)
    .eq('status', 'pending-approval')
    .select('id')
    .maybeSingle();
  if (updateError) return jsonResponse(500, { error: 'Could not update the project application.' });
  if (!updatedRow) return jsonResponse(409, { error: 'This application was already reviewed.' });

  return jsonResponse(200, { group });
});
