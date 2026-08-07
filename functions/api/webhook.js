import { sendEmail, sendWhatsApp } from '../_lib.js';

// Verify Stripe webhook signature using Web Crypto (no Node crypto module)
async function verifyStripeSignature(payload, sigHeader, secret) {
  const parts = Object.fromEntries(sigHeader.split(',').map(p => p.split('=')));
  const signedPayload = `${parts.t}.${payload}`;
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signedPayload));
  const hex = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
  return hex === parts.v1;
}

export async function onRequestPost({ request, env }) {
  if (env.USE_STRIPE !== 'true') {
    return new Response(JSON.stringify({ received: true, note: 'Mock mode' }), { status: 200 });
  }

  const payload = await request.text();
  const sig = request.headers.get('stripe-signature');

  try {
    const valid = await verifyStripeSignature(payload, sig, env.STRIPE_WEBHOOK_SECRET);
    if (!valid) return new Response('Invalid signature', { status: 400 });
  } catch (e) {
    return new Response('Signature verification failed', { status: 400 });
  }

  const event = JSON.parse(payload);

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    if (session.payment_status === 'paid') {
      await env.DB.prepare(
        `UPDATE orders SET payment_status='paid', stripe_pi_id=?, status='payment_verified', updated_at=datetime('now') WHERE stripe_session_id=?`
      ).bind(session.payment_intent, session.id).run();

      const order = await env.DB.prepare('SELECT * FROM orders WHERE stripe_session_id=?').bind(session.id).first();
      if (order) {
        await Promise.allSettled([
          sendEmail(env, {
            to: order.email,
            subject: `Order Confirmed — ${order.ref}`,
            html: `<div style="font-family:sans-serif"><h2>Order Confirmed — ${order.ref}</h2><p>Hi ${order.first_name}, payment received. Total: AED ${order.total_aed}</p><p>Track: ${env.SITE_URL}/track?ref=${order.ref}</p></div>`,
          }),
          sendWhatsApp(env, `✅ Payment confirmed — ${order.ref}\n${order.first_name} ${order.last_name}\nAED ${order.total_aed}`),
        ]);
      }
    }
  }

  return new Response(JSON.stringify({ received: true }), { status: 200 });
}
