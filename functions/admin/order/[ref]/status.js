import { requireAdmin, sendEmail } from '../../../_lib.js';

export async function onRequestPost({ params, request, env }) {
  const isAdmin = await requireAdmin(request, env);
  if (!isAdmin) return Response.redirect(new URL('/admin/login', request.url), 302);

  const form = await request.formData();
  const status = form.get('status');
  const admin_notes = form.get('admin_notes') || '';

  const order = await env.DB.prepare('SELECT * FROM orders WHERE ref=?').bind(params.ref).first();
  if (!order) return new Response('Not found', { status: 404 });

  await env.DB.prepare(`UPDATE orders SET status=?, admin_notes=?, updated_at=datetime('now') WHERE ref=?`)
    .bind(status, admin_notes, params.ref).run();

  if (status !== order.status && status !== 'awaiting_payment') {
    const label = status.replace(/_/g, ' ');
    await sendEmail(env, {
      to: order.email,
      subject: `Order Update — ${order.ref}`,
      html: `<div style="font-family:sans-serif"><h2>Order Update</h2><p>Hi ${order.first_name}, your order ${order.ref} status is now: <strong>${label}</strong></p>${admin_notes ? `<p>${admin_notes}</p>` : ''}<p><a href="${env.SITE_URL}/track?ref=${order.ref}">Track your order</a></p></div>`,
    }).catch(() => {});
  }

  return Response.redirect(new URL(`/admin/order/${params.ref}`, request.url), 302);
}
