import { requireAdmin } from '../../_lib.js';

const STATUSES = {
  awaiting_payment: 'Awaiting Payment', awaiting_bank_transfer: 'Awaiting Bank Transfer',
  payment_verified: 'Order Placed', in_design: 'In Design', in_fabrication: 'In Fabrication',
  ready: 'Ready', awaiting_delivery: 'Awaiting Delivery', awaiting_customer: 'Awaiting Customer Input',
  out_for_delivery: 'Out for Delivery', completed_delivered: 'Delivered & Completed',
  completed_pickup: 'Picked Up by Customer', cancelled: 'Cancelled',
};

export async function onRequestGet({ params, request, env }) {
  const isAdmin = await requireAdmin(request, env);
  if (!isAdmin) return Response.redirect(new URL('/admin/login', request.url), 302);

  const order = await env.DB.prepare('SELECT * FROM orders WHERE ref=?').bind(params.ref).first();
  if (!order) return new Response('Not found', { status: 404 });

  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${order.ref} — Admin</title>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:'Geist',sans-serif;background:#f7f5f0}
nav{background:#0c0c0b;padding:0 24px}.ni{max-width:1100px;margin:0 auto;display:flex;align-items:center;height:52px;gap:14px}
.nb{font-size:14px;color:rgba(255,255,255,.5);text-decoration:none}.nc{font-size:14px;color:#fff;font-family:monospace}
.main{max-width:1100px;margin:0 auto;padding:28px 24px;display:grid;grid-template-columns:1fr 360px;gap:20px}
@media(max-width:800px){.main{grid-template-columns:1fr}}
.card{background:#fff;border:1px solid #e5e1d8;border-radius:14px;padding:22px;margin-bottom:16px}
.ch{font-size:11px;font-weight:600;text-transform:uppercase;color:#9ca3af;margin-bottom:14px}
.dr{display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid #f5f5f4;font-size:14px}
.dk{color:#6b7280}.dv{font-weight:500;text-align:right}
.tb{font-size:28px;font-weight:500;font-family:monospace;margin-bottom:10px}
.badge{display:inline-block;padding:6px 12px;border-radius:999px;font-size:12px;font-weight:500}
.ff{margin-bottom:12px}.ff label{display:block;font-size:12px;color:#6b7280;margin-bottom:5px}
.ff select,.ff textarea{width:100%;padding:10px 13px;border:1.5px solid #e5e1d8;border-radius:10px;font-size:14px}
.ff textarea{min-height:90px}
.ub{width:100%;padding:13px;background:#0c0c0b;color:#f7f5f0;border:none;border-radius:10px;font-size:15px;cursor:pointer}</style>
</head><body>
<nav><div class="ni"><a href="/admin" class="nb">← Orders</a><span style="color:rgba(255,255,255,.2)">/</span><span class="nc">${order.ref}</span></div></nav>
<div class="main">
  <div>
    <div class="card"><div class="ch">Customer</div>
      <div class="dr"><span class="dk">Name</span><span class="dv">${order.first_name} ${order.last_name}</span></div>
      <div class="dr"><span class="dk">Email</span><span class="dv">${order.email}</span></div>
      <div class="dr"><span class="dk">Phone</span><span class="dv">${order.phone}</span></div>
      <div class="dr"><span class="dk">Address</span><span class="dv">${order.address}</span></div>
      ${order.notes ? `<div class="dr"><span class="dk">Notes</span><span class="dv">${order.notes}</span></div>` : ''}
    </div>
    <div class="card"><div class="ch">Product</div>
      <div class="dr"><span class="dk">Type</span><span class="dv">${order.product_type || 'ladder'}</span></div>
      <div class="dr"><span class="dk">Material</span><span class="dv">${order.material}</span></div>
      <div class="dr"><span class="dk">Dimensions</span><span class="dv">${parseFloat(order.length_m).toFixed(1)}m</span></div>
      <div class="dr"><span class="dk">Delivery</span><span class="dv">${order.delivery ? order.delivery_type : 'Pickup'}</span></div>
      <div class="dr"><span class="dk">Installation</span><span class="dv">${order.include_installation ? 'Yes' : 'No'}</span></div>
      ${order.load_report ? `<div class="dr"><span class="dk">Load report</span><span class="dv" style="color:#15803d">✓ Included</span></div>` : ''}
    </div>
  </div>
  <div>
    <div class="card">
      <div class="ch">Order total</div>
      <div class="tb">AED ${parseFloat(order.total_aed).toFixed(2)}</div>
      <span class="badge" style="background:#3B82F620;color:#3B82F6">${STATUSES[order.status] || order.status}</span>
    </div>
    <div class="card">
      <div class="ch">Update status</div>
      <form method="POST" action="/admin/order/${order.ref}/status">
        <div class="ff"><label>Status</label>
          <select name="status">${Object.entries(STATUSES).map(([k, v]) => `<option value="${k}" ${order.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        </div>
        <div class="ff"><label>Message to customer</label>
          <textarea name="admin_notes">${order.admin_notes || ''}</textarea>
        </div>
        <button type="submit" class="ub">Update order</button>
      </form>
    </div>
  </div>
</div></body></html>`;

  return new Response(html, { headers: { 'Content-Type': 'text/html' } });
}
