import { getPricing, sanitize, sanitizeEmail, genRef, sendEmail, sendWhatsApp, corsJson } from '../_lib.js';

export async function onRequestPost({ request, env }) {
  try {
    const form = await request.formData();
    const get = (k, d = '') => (form.get(k) ?? d).toString();

    const P = await getPricing(env.DB);

    const first_name = sanitize(get('first_name'), 80);
    const last_name  = sanitize(get('last_name'), 80);
    const email      = sanitizeEmail(get('email'));
    const phone      = sanitize(get('phone'), 30).replace(/[^0-9+\- ]/g, '');
    const address    = sanitize(get('address'), 300);
    const notes      = sanitize(get('notes'), 500);
    const material   = get('material');
    const length     = parseFloat(get('length'));
    const cage       = get('cage') === 'true';
    const coating    = get('coating');
    const delivery_type = get('delivery_type', 'none');
    const include_installation = get('include_installation') === 'true';
    const payment_method = get('payment_method', 'stripe');
    const client_ref  = get('client_ref');
    const bank_ref    = sanitize(get('bank_ref'), 100);
    const ral_raw     = get('ral_code', 'RAL 9010');
    const ral_code    = sanitize(ral_raw, 20).replace(/[^0-9A-Za-z\s]/g, '') || 'RAL 9010';
    const load_report = get('load_report') === 'true';

    if (!first_name || !last_name || !email || !phone || !address || !material || !length || !coating) {
      return corsJson({ error: 'Missing or invalid required fields.' }, 400);
    }

    const mat = P.materials[material];
    if (!mat) return corsJson({ error: 'Invalid material.' }, 400);
    if (mat.cage === null && cage) {
      return corsJson({ error: 'Safety cage is not available for Aluminium (LD).' }, 400);
    }

    const L = length;
    const hasCage = cage && mat.cage !== null;
    const cageLen = hasCage ? Math.max(0, L - 2) : 0;

    const hasDelivery = delivery_type !== 'none';
    const delivRate   = hasDelivery ? (P.delivery[delivery_type] || 0) : 0;
    const installRate = include_installation ? (P.delivery.installation || 1000) : 0;

    const matCost     = Math.round(mat.rate * L * 100);
    const cageCost     = hasCage ? Math.round(mat.cage * cageLen * 100) : 0;
    const coatRate     = P.coatings[coating]?.rate ?? 0;
    const coatCost     = Math.round(coatRate * L * 100);
    const delivCost    = Math.round(delivRate * 100);
    const installCost  = Math.round(installRate * 100);
    const reportCost   = load_report ? 50000 : 0;
    const subtotalFils = matCost + cageCost + coatCost + delivCost + installCost + reportCost;
    const vatFils       = Math.round(subtotalFils * P.vat_rate);
    const totalAED       = Math.round(subtotalFils + vatFils) / 100;

    const coatName = P.coatings[coating]?.name || coating;
    const coatFull = coating === 'powder' ? `${coatName} (${ral_code})` : coatName;

    const orderRef = (client_ref && /^CLR-[A-Z0-9]+-[A-Z0-9]+$/.test(client_ref))
      ? client_ref : genRef('CLR');

    const isBank = payment_method === 'bank';
    const useStripe = env.USE_STRIPE === 'true';
    const paymentStatus = isBank ? 'pending_bank' : (useStripe ? 'unpaid' : 'paid');
    const status         = isBank ? 'awaiting_bank_transfer' : (useStripe ? 'awaiting_payment' : 'payment_verified');
    const sessionId      = isBank ? `bank_${orderRef}` : (useStripe ? 'pending' : `mock_${orderRef}`);

    await env.DB.prepare(`INSERT INTO orders (
      ref, first_name, last_name, email, phone, address, notes,
      material, length_m, cage, cage_length_m, coating, load_capacity,
      total_aed, stripe_session_id, payment_status, status,
      delivery, delivery_type, include_installation,
      payment_method, bank_ref, ral_code, load_report, product_type
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(orderRef, first_name, last_name, email, phone, address, notes,
        mat.name, L, hasCage ? 1 : 0, cageLen || null, coatFull, mat.load,
        totalAED, sessionId, paymentStatus, status,
        hasDelivery ? 1 : 0, delivery_type, include_installation ? 1 : 0,
        isBank ? 'bank' : 'stripe', bank_ref, ral_code, load_report ? 1 : 0, 'ladder')
      .run();

    const order = await env.DB.prepare('SELECT * FROM orders WHERE ref = ?').bind(orderRef).first();
    const base = env.SITE_URL || new URL(request.url).origin;

    if (isBank) {
      await Promise.allSettled([
        sendEmail(env, { to: email, subject: `Bank Transfer Instructions — ${orderRef}`, html: bankEmailHtml(order, env) }),
        sendWhatsApp(env, `🔔 New Order — ${orderRef}\n${first_name} ${last_name}\n${phone}\nAED ${totalAED.toFixed(2)}\nPayment: Bank Transfer`),
      ]);
      return corsJson({ url: `${base}/success?session_id=bank_${orderRef}&method=bank`, order_ref: orderRef });
    }

    if (useStripe) {
      const stripeRes = await createStripeSession(env, {
        email, orderRef,
        lineItems: [
          { name: `Custom Ladder — ${mat.name} · ${L.toFixed(1)}m × 0.6m`, amount: matCost },
          ...(hasCage ? [{ name: `Safety Cage — ${cageLen.toFixed(1)}m`, amount: cageCost }] : []),
          ...(coatCost > 0 ? [{ name: `${coatFull} Finish`, amount: coatCost }] : []),
          ...(hasDelivery ? [{ name: `Delivery (${delivery_type})`, amount: delivCost }] : []),
          ...(include_installation ? [{ name: 'Installation', amount: installCost }] : []),
          ...(load_report ? [{ name: 'Load Calculation Report', amount: reportCost }] : []),
          { name: 'VAT (5%)', amount: vatFils },
        ],
        successUrl: `${base}/success?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${base}/ladders?cancelled=1`,
      });
      await env.DB.prepare('UPDATE orders SET stripe_session_id=? WHERE ref=?').bind(stripeRes.id, orderRef).run();
      return corsJson({ url: stripeRes.url });
    }

    // Mock mode
    await Promise.allSettled([
      sendEmail(env, { to: email, subject: `Order Confirmed — ${orderRef}`, html: confirmEmailHtml(order, env) }),
      sendWhatsApp(env, `🔔 New Order — ${orderRef}\n${first_name} ${last_name}\n${phone}\nAED ${totalAED.toFixed(2)}`),
    ]);
    return corsJson({ url: `${base}/success?session_id=mock_${orderRef}`, mock: true, order_ref: orderRef });

  } catch (err) {
    console.error('[CHECKOUT] FATAL:', err.message);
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
