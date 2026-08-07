import { requireAdmin } from '../../_lib.js';

export async function onRequestGet({ request, env }) {
  const isAdmin = await requireAdmin(request, env);
  if (!isAdmin) return Response.redirect(new URL('/admin/login', request.url), 302);

  const url = new URL(request.url);
  const filter = url.searchParams.get('filter') || 'all';

  let where = '1=1';
  if (filter === 'completed') where = "status IN('completed_delivered','completed_pickup')";
  else if (filter === 'paid') where = "payment_status='paid'";
  else if (filter === 'pending') where = "status IN('awaiting_payment','awaiting_bank_transfer','payment_verified','in_design','in_fabrication','ready','awaiting_delivery','out_for_delivery')";

  const { results } = await env.DB.prepare(`SELECT * FROM orders WHERE ${where} ORDER BY created_at DESC`).all();
  const cols = ['ref', 'created_at', 'first_name', 'last_name', 'email', 'phone', 'address', 'product_type',
    'material', 'length_m', 'total_aed', 'payment_method', 'payment_status', 'status', 'admin_notes', 'notes'];

  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [cols.join(','), ...results.map(o => cols.map(c => esc(o[c])).join(','))];

  return new Response(rows.join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv',
      'Content-Disposition': `attachment; filename="orders-${filter}-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
