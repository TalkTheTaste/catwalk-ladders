import { requireAdmin } from '../_lib.js';

const STATUSES = {
  awaiting_payment:       { label: 'Awaiting Payment',        color: '#F59E0B' },
  awaiting_bank_transfer: { label: 'Awaiting Bank Transfer',  color: '#D97706' },
  payment_verified:       { label: 'Order Placed',            color: '#3B82F6' },
  in_design:              { label: 'In Design',               color: '#8B5CF6' },
  in_fabrication:         { label: 'In Fabrication',          color: '#7C3AED' },
  ready:                  { label: 'Ready',                   color: '#059669' },
  awaiting_delivery:      { label: 'Awaiting Delivery',       color: '#F97316' },
  awaiting_customer:      { label: 'Awaiting Customer Input', color: '#EF4444' },
  out_for_delivery:       { label: 'Out for Delivery',        color: '#0EA5E9' },
  completed_delivered:    { label: 'Delivered & Completed',   color: '#10B981' },
  completed_pickup:       { label: 'Picked Up by Customer',   color: '#10B981' },
  cancelled:              { label: 'Cancelled',               color: '#DC2626' },
};

function nav(active) {
  return `<nav><div class="ni">
    <a href="/admin" class="nl">Catwalks <em>&amp; Ladders</em> Admin</a>
    <div class="nav-links">
      <a href="/admin" class="nav-link${active === 'orders' ? ' active' : ''}">Orders</a>
      <a href="/admin/pricing" class="nav-link${active === 'pricing' ? ' active' : ''}">Pricing</a>
      <form method="POST" action="/admin/logout" style="margin:0"><button type="submit" class="lo">Sign out</button></form>
    </div>
  </div></nav>`;
}

const CSS = `*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Geist',system-ui,sans-serif;background:#f7f5f0}
nav{background:#0c0c0b;padding:0 24px}
.ni{max-width:1400px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;height:52px}
.nl{font-size:17px;font-weight:500;color:#f7f5f0;text-decoration:none}.nl em{color:#f5d060;font-style:normal}
.nav-links{display:flex;align-items:center;gap:8px}
.nav-link{font-size:13px;color:rgba(255,255,255,.5);text-decoration:none;padding:6px 12px;border-radius:6px}
.nav-link:hover,.nav-link.active{color:#fff;background:rgba(255,255,255,.08)}
.lo{font-size:13px;color:rgba(255,255,255,.5);background:none;border:1px solid rgba(255,255,255,.1);padding:6px 14px;border-radius:8px;cursor:pointer}
.main{max-width:1400px;margin:0 auto;padding:28px 24px}
.pt{font-size:22px;font-weight:500;margin-bottom:22px}
.sg{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-bottom:24px}
.sc{background:#fff;border:1px solid #e5e1d8;border-radius:12px;padding:16px}
.sv{font-size:24px;font-weight:500}
.sl{font-size:12px;color:#9ca3af;margin-top:4px}
.filters{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px}
select,input[type=text]{padding:9px 14px;border:1.5px solid #e5e1d8;border-radius:10px;font-size:14px;background:#fff}
.fb{padding:9px 20px;background:#0c0c0b;color:#f7f5f0;border:none;border-radius:10px;font-size:14px;cursor:pointer}
.tw{background:#fff;border:1px solid #e5e1d8;border-radius:14px;overflow:hidden}
table{width:100%;border-collapse:collapse}
thead{background:#f7f5f0;border-bottom:1px solid #e5e1d8}
th{padding:10px 16px;text-align:left;font-size:11px;font-weight:600;text-transform:uppercase;color:#9ca3af}
td{padding:13px 16px;border-bottom:1px solid #f5f5f4;font-size:14px}
tbody tr:hover{background:#fafaf9;cursor:pointer}
.badge{display:inline-flex;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:500}
.empty{text-align:center;padding:60px;color:#9ca3af}
#export-menu a{display:block;padding:11px 16px;font-size:14px;color:#0c0c0b;text-decoration:none;border-bottom:1px solid #f5f5f4}`;

export async function onRequestGet({ request, env }) {
  const isAdmin = await requireAdmin(request, env);
  if (!isAdmin) return Response.redirect(new URL('/admin/login', request.url), 302);

  const url = new URL(request.url);
  const status = url.searchParams.get('status') || 'all';
  const search = url.searchParams.get('search') || '';
  const page = Math.max(1, parseInt(url.searchParams.get('page')) || 1);
  const perPage = 20;

  let where = '1=1';
  const params = [];
  if (status !== 'all') { where += ' AND status=?'; params.push(status); }
  if (search) {
    where += ' AND (ref LIKE ? OR email LIKE ? OR first_name LIKE ? OR last_name LIKE ?)';
    const q = `%${search}%`; params.push(q, q, q, q);
  }

  const total = (await env.DB.prepare(`SELECT COUNT(*) as c FROM orders WHERE ${where}`).bind(...params).first()).c;
  const orders = await env.DB.prepare(`SELECT * FROM orders WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .bind(...params, perPage, (page - 1) * perPage).all();
  const stats = await env.DB.prepare(`SELECT COUNT(*) as total,
    SUM(CASE WHEN payment_status='paid' THEN 1 ELSE 0 END) as paid,
    SUM(CASE WHEN status IN('in_design','in_fabrication','ready') THEN 1 ELSE 0 END) as active,
    SUM(CASE WHEN status IN('out_for_delivery','awaiting_delivery') THEN 1 ELSE 0 END) as delivery,
    SUM(CASE WHEN status IN('completed_delivered','completed_pickup') THEN 1 ELSE 0 END) as completed,
    SUM(CASE WHEN payment_status='paid' THEN total_aed ELSE 0 END) as revenue
    FROM orders`).first();

  const statusOpts = [['all', 'All orders'], ...Object.entries(STATUSES).map(([k, v]) => [k, v.label])];
  const rows = orders.results.map(o => {
    const s = STATUSES[o.status] || { label: o.status, color: '#9ca3af' };
    return `<tr onclick="location.href='/admin/order/${o.ref}'">
      <td><code>${o.ref}</code></td>
      <td>${o.first_name} ${o.last_name}<br><span style="font-size:12px;color:#9ca3af">${o.email}</span></td>
      <td>${o.material}<br><span style="color:#9ca3af;font-size:12px">${o.product_type || 'ladder'}</span></td>
      <td style="font-family:monospace">AED ${parseFloat(o.total_aed).toFixed(2)}</td>
      <td><span class="badge" style="background:${s.color}20;color:${s.color}">${s.label}</span></td>
      <td style="color:#9ca3af;font-size:12px">${o.created_at.slice(0, 10)}</td>
    </tr>`;
  }).join('');

  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Orders — Admin</title>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600&display=swap" rel="stylesheet"><style>${CSS}</style></head><body>
${nav('orders')}
<div class="main">
  <div class="pt">Orders</div>
  <div class="sg">
    <div class="sc"><div class="sv">${stats.total || 0}</div><div class="sl">Total orders</div></div>
    <div class="sc"><div class="sv" style="color:#3B82F6">${stats.paid || 0}</div><div class="sl">Paid</div></div>
    <div class="sc"><div class="sv" style="color:#8B5CF6">${stats.active || 0}</div><div class="sl">In production</div></div>
    <div class="sc"><div class="sv" style="color:#F97316">${stats.delivery || 0}</div><div class="sl">Delivery</div></div>
    <div class="sc"><div class="sv" style="color:#10B981">${stats.completed || 0}</div><div class="sl">Completed</div></div>
    <div class="sc"><div class="sv" style="color:#c8960c">AED ${Math.round(stats.revenue || 0).toLocaleString()}</div><div class="sl">Revenue</div></div>
  </div>
  <div style="position:relative;display:inline-block;margin-bottom:14px">
    <button onclick="document.getElementById('export-menu').style.display=document.getElementById('export-menu').style.display==='block'?'none':'block'" style="padding:9px 16px;background:#fff;border:1.5px solid #e5e1d8;border-radius:10px;font-size:14px;cursor:pointer">⬇ Export CSV ▾</button>
    <div id="export-menu" style="display:none;position:absolute;top:calc(100% + 6px);background:#fff;border:1.5px solid #e5e1d8;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.1);min-width:180px;z-index:10">
      <a href="/admin/export/csv?filter=all">All orders</a>
      <a href="/admin/export/csv?filter=paid">Paid orders</a>
      <a href="/admin/export/csv?filter=completed">Completed</a>
      <a href="/admin/export/csv?filter=pending" style="border-bottom:none">In progress</a>
    </div>
  </div>
  <form method="GET" action="/admin"><div class="filters">
    <select name="status" onchange="this.form.submit()">${statusOpts.map(([v, l]) => `<option value="${v}" ${status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <input type="text" name="search" placeholder="Name, email or reference…" value="${search}" style="flex:1;min-width:180px">
    <button type="submit" class="fb">Search</button>
  </div></form>
  <div class="tw">${orders.results.length === 0 ? '<div class="empty">No orders found</div>' : `<table><thead><tr><th>Reference</th><th>Customer</th><th>Product</th><th>Total</th><th>Status</th><th>Date</th></tr></thead><tbody>${rows}</tbody></table>`}</div>
</div>
</body></html>`;

  return new Response(html, { headers: { 'Content-Type': 'text/html' } });
}
