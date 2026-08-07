import { getPricing, sanitize, sanitizeEmail, genRef, sendEmail, sendWhatsApp, corsJson } from '../../_lib.js';

export async function onRequestPost({ request, env }) {
  try {
    const form = await request.formData();
    const get = (k, d = '') => (form.get(k) ?? d).toString();

    const first_name = sanitize(get('first_name'), 80);
    const last_name  = sanitize(get('last_name'), 80);
    const email      = sanitizeEmail(get('email'));
    const phone      = sanitize(get('phone'), 30).replace(/[^0-9+\- ]/g, '');
    const address    = sanitize(get('address'), 300);
    const notes      = sanitize(get('notes'), 1000);
    const payment_method = get('payment_method', 'stripe');
    const client_ref = get('client_ref');

    if (!first_name || !last_name || !email || !phone || !address) {
      return corsJson({ error: 'Missing required fields.' }, 400);
    }

    let cwData = {};
    try { cwData = JSON.parse(get('catwalk_data', '{}')); } catch (e) {}

    const totalAED = cwData.total_aed || 0;
    if (!totalAED || totalAED <= 0) return corsJson({ error: 'Invalid order total.' }, 400);

    const orderRef = (client_ref && /^CTW-[A-Z0-9]+-[A-Z0-9]+$/.test(client_ref))
      ? client_ref : genRef('CTW');

    const isBank = payment_method === 'bank';
    const useStripe = env.USE_STRIPE === 'true';
    const paymentStatus = isBank ? 'pending_bank' : (useStripe ? 'unpaid' : 'paid');
    const status         = isBank ? 'awaiting_bank_transfer' : (useStripe ? 'awaiting_payment' : 'payment_verified');
    const sessionId      = isBank ? `bank_${orderRef}` : (useStripe ? 'pending' : `mock_${orderRef}`);

    const gratingNames = { gfrp: 'GFRP Grating (50×50, 40×5mm cast)', gi: 'GI Grating (100×40, 30×4mm serrated)' };
    const matName = gratingNames[cwData.grating] || 'Catwalk Grating';

    const delivType   = cwData.delivery_type || 'none';
    const hasDelivery = delivType !== 'none';
    const hasInstall  = cwData.installation === true;
    const hasReport   = cwData.load_report === true;

    await env.DB.prepare(`INSERT INTO orders (
      ref, first_name, last_name, email, phone, address, notes,
      material, length_m, cage, cage_length_m, coating, load_capacity,
      total_aed, stripe_session_id, payment_status, status,
      delivery, delivery_type, include_installation,
      payment_method, ral_code, load_report, product_type
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(orderRef, first_name, last_name, email, phone, address, notes,
        matName, cwData.length_m || 0, 0, null, 'N/A', 'N/A',
        totalAED, sessionId, paymentStatus, status,
        hasDelivery ? 1 : 0, delivType, hasInstall ? 1 : 0,
        isBank ? 'bank' : 'stripe', 'N/A', hasReport ? 1 : 0, 'catwalk')
      .run();

    const order = await env.DB.prepare('SELECT * FROM orders WHERE ref = ?').bind(orderRef).first();
    const base = env.SITE_URL || new URL(request.url).origin;

    if (isBank) {
      await Promise.allSettled([
        sendEmail(env, { to: email, subject: `Bank Transfer Instructions — ${orderRef}`, html: bankEmailHtml(order, env) }),
        sendWhatsApp(env, `🔔 New Catwalk Order — ${orderRef}\n${first_name} ${last_name}\n${phone}\nAED ${totalAED.toFixed(2)}\nPayment: Bank Transfer`),
      ]);
      return corsJson({ url: `${base}/success?session_id=bank_${orderRef}&method=bank`, order_ref: orderRef });
    }

    if (useStripe) {
      const totalFils = Math.round(totalAED * 100);
      const vatFils   = Math.round(totalFils / 1.05 * 0.05);
      const subtotalFils = totalFils - vatFils;
      const stripeRes = await createStripeSession(env, {
        email, orderRef,
        lineItems: [
          { name: `Catwalk System — ${matName}`, amount: subtotalFils },
          { name: 'VAT (5%)', amount: vatFils },
        ],
        successUrl: `${base}/success?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${base}/catwalks?cancelled=1`,
      });
      await env.DB.prepare('UPDATE orders SET stripe_session_id=? WHERE ref=?').bind(stripeRes.id, orderRef).run();
      return corsJson({ url: stripeRes.url });
    }

    await Promise.allSettled([
      sendEmail(env, { to: email, subject: `Order Confirmed — ${orderRef}`, html: confirmEmailHtml(order, env) }),
      sendWhatsApp(env, `🔔 New Catwalk Order — ${orderRef}\n${first_name} ${last_name}\nAED ${totalAED.toFixed(2)}`),
    ]);
    return corsJson({ url: `${base}/success?session_id=mock_${orderRef}`, mock: true, order_ref: orderRef });

  } catch (err) {
    console.error('[CATWALK] FATAL:', err.message);
    return corsJson({ error: 'Server error. Please try again.' }, 500);
  }
}

async function createStripeSession(env, { email, orderRef, lineItems, successUrl, cancelUrl }) {
  const params = new URLSearchParams();
  params.append('mode', 'payment');
  params.append('customer_email', email);
  params.append('success_url', successUrl);
  params.append('cancel_url', cancelUrl);
  params.append('metadata[order_ref]', orderRef);
  lineItems.forEach((li, i) => {
    params.append(`line_items[${i}][price_data][currency]`, 'aed');
    params.append(`line_items[${i}][price_data][product_data][name]`, li.name);
    params.append(`line_items[${i}][price_data][unit_amount]`, String(li.amount));
    params.append(`line_items[${i}][quantity]`, '1');
  });
  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${env.STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  });
  if (!res.ok) throw new Error('Stripe session creation failed: ' + await res.text());
  return res.json();
}

function bankEmailHtml(order, env) {
  return `<div style="font-family:sans-serif;max-width:600px;margin:0 auto">
    <h2>Bank Transfer Instructions — ${order.ref}</h2>
    <p>Hi ${order.first_name}, your order is pending bank transfer confirmation.</p>
    <p><strong>Account:</strong> ${env.BANK_ACCOUNT_TITLE || 'ABT STEEL CONTRACTING LLC'}<br>
    <strong>IBAN:</strong> ${env.BANK_IBAN || 'AE530030010393487244001'}<br>
    <strong>Bank:</strong> ${env.BANK_NAME || 'ABU DHABI COMMERCIAL BANK'}</p>
    <p>Use <strong>${order.ref}</strong> as your payment reference.</p>
    <p>Total: <strong>AED ${order.total_aed}</strong></p>
  </div>`;
}
function confirmEmailHtml(order, env) {
  return `<div style="font-family:sans-serif;max-width:600px;margin:0 auto">
    <h2>Order Confirmed — ${order.ref}</h2>
    <p>Hi ${order.first_name}, thank you for your order.</p>
    <p>Total: <strong>AED ${order.total_aed}</strong></p>
    <p>Track your order: <a href="${env.SITE_URL}/track?ref=${order.ref}">${env.SITE_URL}/track?ref=${order.ref}</a></p>
  </div>`;
}
