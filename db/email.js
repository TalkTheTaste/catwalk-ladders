const { Resend } = require('resend');

const STATUS_LABELS = {
  awaiting_payment: 'Awaiting Payment',
  payment_verified: 'Payment Verified',
  in_production:    'In Production',
  out_for_delivery: 'Out for Delivery',
  completed:        'Completed',
  cancelled:        'Cancelled',
};

function getClient() {
  if (!process.env.RESEND_API_KEY) {
    throw new Error('RESEND_API_KEY is not set in .env');
  }
  return new Resend(process.env.RESEND_API_KEY);
}

async function verifyTransporter() {
  if (!process.env.RESEND_API_KEY) {
    console.error('[EMAIL] ✗ RESEND_API_KEY not set in .env');
    return false;
  }
  try {
    // Light check — just instantiate client, Resend has no verify() method
    getClient();
    console.log('[EMAIL] ✓ Resend client ready. API key is set.');
    return true;
  } catch (err) {
    console.error('[EMAIL] ✗ Resend setup error:', err.message);
    return false;
  }
}

const FROM = process.env.EMAIL_FROM || 'CustomLadders by ABT <orders@talkthetaste.xyz>';

async function sendAdminNotification(order) {
  console.log('[EMAIL] Sending admin notification for order:', order.ref);
  const resend = getClient();
  const to     = process.env.NOTIFY_EMAIL || 'tttalkthetech@gmail.com';
  const cageTxt = order.cage ? `Yes — ${parseFloat(order.cage_length_m).toFixed(1)}m` : 'No';

  const { data, error } = await resend.emails.send({
    from:    FROM,
    to:      [to],
    subject: `New Order — ${order.ref} | CustomLadders by ABT`,
    html: `
<div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:600px;margin:0 auto;background:#f7f5f0;padding:28px 16px">
  <div style="background:#0c0c0b;border-radius:14px;padding:24px 28px;margin-bottom:16px">
    <p style="margin:0 0 4px;font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:rgba(255,255,255,.3)">New order received</p>
    <h1 style="margin:0 0 6px;font-size:22px;color:#f5d060;font-weight:500">${order.ref}</h1>
    <p style="margin:0;font-size:13px;color:rgba(255,255,255,.4)">${new Date().toLocaleString('en-AE',{timeZone:'Asia/Dubai'})} GST</p>
  </div>
  <div style="background:#fff;border-radius:12px;padding:22px 24px;margin-bottom:12px;border:1px solid #e5e1d8">
    <p style="margin:0 0 14px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#9ca3af">Customer</p>
    <table style="width:100%;font-size:14px;border-collapse:collapse">
      <tr><td style="padding:5px 0;color:#6b7280;width:38%">Name</td><td style="padding:5px 0;font-weight:500">${order.first_name} ${order.last_name}</td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Email</td><td style="padding:5px 0;font-weight:500"><a href="mailto:${order.email}" style="color:#0c0c0b">${order.email}</a></td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Phone</td><td style="padding:5px 0;font-weight:500"><a href="tel:${order.phone}" style="color:#0c0c0b">${order.phone}</a></td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Address</td><td style="padding:5px 0;font-weight:500">${order.address}</td></tr>
      ${order.notes ? `<tr><td style="padding:5px 0;color:#6b7280">Notes</td><td style="padding:5px 0">${order.notes}</td></tr>` : ''}
    </table>
  </div>
  <div style="background:#fff;border-radius:12px;padding:22px 24px;margin-bottom:12px;border:1px solid #e5e1d8">
    <p style="margin:0 0 14px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#9ca3af">Ladder Configuration</p>
    <table style="width:100%;font-size:14px;border-collapse:collapse">
      <tr><td style="padding:5px 0;color:#6b7280;width:38%">Material</td><td style="padding:5px 0;font-weight:500">${order.material}</td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Length</td><td style="padding:5px 0;font-weight:500">${parseFloat(order.length_m).toFixed(1)}m × 0.6m</td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Load capacity</td><td style="padding:5px 0;font-weight:500">${order.load_capacity}</td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Safety cage</td><td style="padding:5px 0;font-weight:500">${cageTxt}</td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Coating</td><td style="padding:5px 0;font-weight:500">${order.coating}</td></tr>
    </table>
  </div>
  <div style="background:#0c0c0b;border-radius:12px;padding:18px 24px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center">
    <span style="font-size:13px;color:rgba(255,255,255,.4)">Order total</span>
    <span style="font-size:26px;font-weight:500;color:#f5d060">AED ${parseFloat(order.total_aed).toLocaleString('en-AE',{minimumFractionDigits:2})}</span>
  </div>
  <div style="background:#f0fdf4;border:1px solid rgba(21,128,61,.2);border-radius:10px;padding:12px 16px;font-size:13px;color:#15803d">
    ✓ Order placed. Review and begin production once payment is confirmed.
  </div>
  <p style="text-align:center;font-size:12px;color:#9ca3af;margin-top:20px">CustomLadders by ABT · contact@albesharaengineering.com · +971 4 341 5464</p>
</div>`,
  });

  if (error) {
    console.error('[EMAIL] ✗ Admin notification failed:', error);
    throw new Error(error.message || JSON.stringify(error));
  }
  console.log('[EMAIL] ✓ Admin notification sent. ID:', data?.id);
}

async function sendCustomerConfirmation(order) {
  console.log('[EMAIL] Sending customer confirmation to:', order.email);
  const resend  = getClient();
  const cageTxt = order.cage ? `Yes — ${parseFloat(order.cage_length_m).toFixed(1)}m` : 'No';

  const { data, error } = await resend.emails.send({
    from:    FROM,
    to:      [order.email],
    subject: `Order Confirmed — ${order.ref} | CustomLadders by ABT`,
    html: `
<div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:600px;margin:0 auto;background:#f7f5f0;padding:28px 16px">
  <div style="background:#0c0c0b;border-radius:14px;padding:24px 28px;margin-bottom:16px">
    <p style="margin:0 0 4px;font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:rgba(255,255,255,.3)">Order confirmed</p>
    <h1 style="margin:0 0 6px;font-size:22px;color:#fff;font-weight:400">Thank you, ${order.first_name}</h1>
    <p style="margin:0;font-size:13px;color:rgba(255,255,255,.4)">Reference: <span style="color:#f5d060;font-family:monospace">${order.ref}</span></p>
  </div>
  <div style="background:#fff;border-radius:12px;padding:22px 24px;margin-bottom:12px;border:1px solid #e5e1d8">
    <p style="margin:0 0 14px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#9ca3af">Your Order</p>
    <table style="width:100%;font-size:14px;border-collapse:collapse">
      <tr><td style="padding:5px 0;color:#6b7280;width:38%">Material</td><td style="padding:5px 0;font-weight:500">${order.material}</td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Dimensions</td><td style="padding:5px 0;font-weight:500">${parseFloat(order.length_m).toFixed(1)}m × 0.6m</td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Safety cage</td><td style="padding:5px 0;font-weight:500">${cageTxt}</td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Coating</td><td style="padding:5px 0;font-weight:500">${order.coating}</td></tr>
      <tr style="border-top:1px solid #e5e1d8">
        <td style="padding:12px 0 4px;font-weight:600;font-size:15px">Total</td>
        <td style="padding:12px 0 4px;font-weight:600;font-size:15px">AED ${parseFloat(order.total_aed).toLocaleString('en-AE',{minimumFractionDigits:2})}</td>
      </tr>
    </table>
  </div>
  <div style="background:#f0fdf4;border:1px solid rgba(21,128,61,.2);border-radius:12px;padding:16px 20px;margin-bottom:12px;text-align:center">
      <p style="font-size:13px;color:#15803d;margin-bottom:10px;font-weight:500">🔍 Track your order anytime</p>
      <a href="${process.env.SITE_URL || "https://lemonchiffon-lemur-848583.hostingersite.com"}/track?ref=${order.ref}"
         style="display:inline-block;padding:10px 22px;background:#0c0c0b;color:#fff;border-radius:8px;font-size:14px;font-weight:500;text-decoration:none">View order status →</a>
      <p style="font-size:12px;color:#6b7280;margin-top:10px">Your reference: <span style="font-family:monospace;font-weight:600">${order.ref}</span></p>
    </div>
  ${buildInvoiceHTML(order)}
    <div style="background:#fff;border-radius:12px;padding:22px 24px;margin-bottom:12px;border:1px solid #e5e1d8">
    <p style="margin:0 0 16px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#9ca3af">What happens next</p>
    <div style="display:flex;gap:14px;margin-bottom:14px;align-items:flex-start">
      <div style="width:24px;height:24px;border-radius:50%;background:#f0fdf4;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:12px;color:#15803d;font-weight:600">✓</div>
      <div><strong style="font-size:14px;display:block;margin-bottom:2px">Order received</strong><span style="font-size:13px;color:#6b7280">Your order has been submitted and our team has been notified.</span></div>
    </div>
    <div style="display:flex;gap:14px;margin-bottom:14px;align-items:flex-start">
      <div style="width:24px;height:24px;border-radius:50%;background:#fffbeb;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:12px">🔧</div>
      <div><strong style="font-size:14px;display:block;margin-bottom:2px">Fabrication begins</strong><span style="font-size:13px;color:#6b7280">Our team will begin manufacturing your ladder and contact you with updates.</span></div>
    </div>
    <div style="display:flex;gap:14px;align-items:flex-start">
      <div style="width:24px;height:24px;border-radius:50%;background:#f5f5f4;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:12px">🚚</div>
      <div><strong style="font-size:14px;display:block;margin-bottom:2px">Delivery</strong><span style="font-size:13px;color:#6b7280">We'll contact you at ${order.phone} to arrange delivery to: ${order.address}</span></div>
    </div>
  </div>
  <p style="text-align:center;font-size:13px;color:#6b7280">Questions? <a href="mailto:contact@albesharaengineering.com" style="color:#0c0c0b">contact@albesharaengineering.com</a> · +971 4 341 5464</p>
  <p style="text-align:center;font-size:12px;color:#9ca3af;margin-top:6px">CustomLadders by ABT · ABT Steel Contracting LLC · Dubai, UAE</p>
</div>`,
  });

  if (error) {
    console.error('[EMAIL] ✗ Customer confirmation failed:', error);
    throw new Error(error.message || JSON.stringify(error));
  }
  console.log('[EMAIL] ✓ Customer confirmation sent. ID:', data?.id);
}

async function sendCancellationEmail(order) {
  console.log('[EMAIL] Sending cancellation to:', order.email);
  const resend = getClient();

  const { data, error } = await resend.emails.send({
    from:    FROM,
    to:      [order.email],
    subject: `Order Cancelled — ${order.ref} | CustomLadders by ABT`,
    html: `
<div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:600px;margin:0 auto;background:#f7f5f0;padding:28px 16px">
  <div style="background:#0c0c0b;border-radius:14px;padding:24px 28px;margin-bottom:16px">
    <p style="margin:0 0 4px;font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:rgba(255,255,255,.3)">Order update</p>
    <h1 style="margin:0;font-size:22px;color:#fff;font-weight:400">Order Cancelled</h1>
    <p style="margin:8px 0 0;font-size:13px;color:rgba(255,255,255,.4)">Ref: <span style="color:#f5d060;font-family:monospace">${order.ref}</span></p>
  </div>
  <div style="background:#fff;border-radius:12px;padding:22px 24px;border:1px solid #e5e1d8">
    <p style="font-size:14px;color:#374151;line-height:1.7">Hi ${order.first_name}, your order <strong>${order.ref}</strong> has been cancelled. If a payment was made, a full refund will be processed within 5–10 business days.</p>
    <p style="font-size:14px;color:#374151;margin-top:12px">Contact us if you believe this is an error or want to place a new order.</p>
  </div>
  <p style="text-align:center;font-size:13px;color:#6b7280;margin-top:20px"><a href="mailto:contact@albesharaengineering.com" style="color:#0c0c0b">contact@albesharaengineering.com</a> · +971 4 341 5464</p>
</div>`,
  });

  if (error) {
    console.error('[EMAIL] ✗ Cancellation email failed:', error);
    throw new Error(error.message || JSON.stringify(error));
  }
  console.log('[EMAIL] ✓ Cancellation email sent. ID:', data?.id);
}


async function sendWhatsAppNotification(order) {
  const phone = process.env.CALLMEBOT_PHONE;
  const apiKey = process.env.CALLMEBOT_KEY;

  if (!phone || !apiKey) {
    console.log('[WHATSAPP] Skipping — CALLMEBOT_PHONE or CALLMEBOT_KEY not set');
    return;
  }

  const cageTxt = order.cage ? `Yes (${parseFloat(order.cage_length_m).toFixed(1)}m)` : 'No';
  const deliveryTxt = order.delivery ? 'Delivery & install' : 'Pickup';

  const msg = [
    `🔔 New Order — CustomLadders by ABT`,
    `Ref: ${order.ref}`,
    `Customer: ${order.first_name} ${order.last_name}`,
    `Phone: ${order.phone}`,
    `Material: ${order.material} ${parseFloat(order.length_m).toFixed(1)}m`,
    `Cage: ${cageTxt} | Coating: ${order.coating}`,
    `Delivery: ${deliveryTxt}`,
    `Total: AED ${parseFloat(order.total_aed).toLocaleString('en-AE', {minimumFractionDigits:2})}`,
    `Address: ${order.address}`,
  ].join('\n');

  const encoded = encodeURIComponent(msg);
  const url = `https://api.callmebot.com/whatsapp.php?phone=${phone}&text=${encoded}&apikey=${apiKey}`;

  console.log('[WHATSAPP] Sending notification for order:', order.ref);

  try {
    const https = require('https');
    await new Promise((resolve, reject) => {
      https.get(url, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          console.log('[WHATSAPP] Response:', data.trim().slice(0, 120));
          resolve(data);
        });
      }).on('error', reject);
    });
    console.log('[WHATSAPP] ✓ WhatsApp notification sent');
  } catch (err) {
    console.error('[WHATSAPP] ✗ Failed:', err.message);
    // Don't throw — WhatsApp failure shouldn't break the order flow
  }
}


async function sendBankTransferEmail(order, bank) {
  console.log('[EMAIL] Sending bank transfer instructions to:', order.email);
  const resend = getClient();
  const cageTxt = order.cage ? `Yes — ${parseFloat(order.cage_length_m).toFixed(1)}m` : 'No';

  const { data, error } = await resend.emails.send({
    from: FROM,
    to: [order.email],
    subject: `Bank Transfer Instructions — ${order.ref} | CustomLadders by ABT`,
    html: `
<div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:600px;margin:0 auto;background:#f7f5f0;padding:28px 16px">
  <div style="background:#0c0c0b;border-radius:14px;padding:24px 28px;margin-bottom:16px">
    <p style="margin:0 0 4px;font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:rgba(255,255,255,.3)">Bank Transfer Order</p>
    <h1 style="margin:0 0 6px;font-size:22px;color:#fff;font-weight:400">Hi ${order.first_name}, your order is pending</h1>
    <p style="margin:0;font-size:13px;color:rgba(255,255,255,.4)">Reference: <span style="color:#f5d060;font-family:monospace">${order.ref}</span></p>
  </div>

  <div style="background:#fff8e1;border:1px solid rgba(200,150,12,.3);border-radius:12px;padding:18px 22px;margin-bottom:12px">
    <p style="margin:0 0 10px;font-size:14px;font-weight:600;color:#92400e">⏳ Your order is pending bank transfer confirmation</p>
    <p style="margin:0;font-size:13px;color:#78350f;line-height:1.7">Once we confirm receipt of your bank transfer, your order status will be updated to <strong>Order Placed</strong> and fabrication will begin. You will receive a confirmation email at that point.</p>
  </div>

  <div style="background:#fff;border-radius:12px;padding:22px 24px;margin-bottom:12px;border:1px solid #e5e1d8">
    <p style="margin:0 0 14px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#9ca3af">Bank Transfer Details</p>
    <table style="width:100%;font-size:14px;border-collapse:collapse">
      <tr><td style="padding:6px 0;color:#6b7280;width:40%">Account Title</td><td style="padding:6px 0;font-weight:600;color:#0c0c0b">${bank.account_title}</td></tr>
      <tr><td style="padding:6px 0;color:#6b7280">IBAN</td><td style="padding:6px 0;font-weight:600;font-family:monospace;color:#0c0c0b">${bank.iban}</td></tr>
      <tr><td style="padding:6px 0;color:#6b7280">Account Number</td><td style="padding:6px 0;font-family:monospace;font-weight:600;color:#0c0c0b">${bank.account_number}</td></tr>
      <tr><td style="padding:6px 0;color:#6b7280">BIC / SWIFT</td><td style="padding:6px 0;font-family:monospace;font-weight:600;color:#0c0c0b">${bank.bic_swift}</td></tr>
      <tr><td style="padding:6px 0;color:#6b7280">Bank</td><td style="padding:6px 0;font-weight:500;color:#0c0c0b">${bank.bank}</td></tr>
    </table>
    <div style="margin-top:14px;padding:12px 14px;background:#f0fdf4;border:1px solid rgba(21,128,61,.2);border-radius:8px;font-size:13px;color:#15803d">
      ✅ <strong>Important:</strong> Please use your order reference <span style="font-family:monospace;font-weight:700">${order.ref}</span> as the payment reference/description so we can match your transfer.
    </div>
    <div style="margin-top:10px;padding:12px 14px;background:#fef2f2;border:1px solid rgba(220,38,38,.15);border-radius:8px;font-size:13px;color:#7f1d1d;line-height:1.6">
      ⚠️ ABT Steel Contracting LLC is not responsible for incorrect beneficiary details entered at your bank. Please double-check all details before proceeding. If you have any issues, contact your bank directly.
    </div>
  </div>

  <div style="background:#fff;border-radius:12px;padding:22px 24px;margin-bottom:12px;border:1px solid #e5e1d8">
    <p style="margin:0 0 14px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#9ca3af">Your Order Summary</p>
    <table style="width:100%;font-size:14px;border-collapse:collapse">
      <tr><td style="padding:5px 0;color:#6b7280;width:38%">Material</td><td style="padding:5px 0;font-weight:500">${order.material}</td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Dimensions</td><td style="padding:5px 0;font-weight:500">${parseFloat(order.length_m).toFixed(1)}m × 0.6m</td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Safety cage</td><td style="padding:5px 0;font-weight:500">${cageTxt}</td></tr>
      <tr><td style="padding:5px 0;color:#6b7280">Coating</td><td style="padding:5px 0;font-weight:500">${order.coating}</td></tr>
      <tr style="border-top:1px solid #e5e1d8">
        <td style="padding:12px 0 4px;font-weight:600;font-size:15px">Total to transfer</td>
        <td style="padding:12px 0 4px;font-weight:700;font-size:16px;color:#0c0c0b">AED ${parseFloat(order.total_aed).toLocaleString('en-AE',{minimumFractionDigits:2})}</td>
      </tr>
    </table>
  </div>

  <div style="background:#f0fdf4;border:1px solid rgba(21,128,61,.2);border-radius:12px;padding:16px 20px;margin-bottom:12px;text-align:center">
    <p style="font-size:13px;color:#15803d;margin-bottom:10px;font-weight:500">🔍 Track your order status anytime</p>
    <a href="${process.env.SITE_URL || 'https://lemonchiffon-lemur-848583.hostingersite.com'}/track?ref=${order.ref}"
       style="display:inline-block;padding:10px 22px;background:#0c0c0b;color:#fff;border-radius:8px;font-size:14px;font-weight:500;text-decoration:none">View order status →</a>
    <p style="font-size:12px;color:#6b7280;margin-top:10px">Your reference: <span style="font-family:monospace;font-weight:600">${order.ref}</span></p>
  </div>

  <div style="margin-top:16px;padding:12px 16px;background:#f5f5f4;border-radius:10px;font-size:12px;color:#9ca3af;text-align:center;line-height:1.6">
    This is an automated email — please do not reply. For questions, contact us at
    <a href="mailto:contact@albesharaengineering.com" style="color:#6b7280">contact@albesharaengineering.com</a> · +971 4 341 5464
  </div>
  <p style="text-align:center;font-size:12px;color:#9ca3af;margin-top:12px">CustomLadders by ABT · ABT Steel Contracting LLC · Dubai, UAE</p>
</div>`,
  });

  if (error) {
    console.error('[EMAIL] ✗ Bank transfer email failed:', error);
    throw new Error(error.message || JSON.stringify(error));
  }
  console.log('[EMAIL] ✓ Bank transfer email sent. ID:', data?.id);
}



// ── INVOICE HELPER ─────────────────────────────────────────────
function buildInvoiceHTML(order) {
  const pricing  = require('./pricing').get();
  const L        = parseFloat(order.length_m);
  const cageLen  = order.cage_length_m ? parseFloat(order.cage_length_m) : 0;
  const total    = parseFloat(order.total_aed);
  const subtotal = Math.round(total / 1.05 * 100) / 100;
  const vat      = Math.round((total - subtotal) * 100) / 100;
  const today    = new Date().toLocaleDateString('en-AE', { timeZone: 'Asia/Dubai', day:'2-digit', month:'long', year:'numeric' });

  // Compute actual line items
  const P    = pricing;
  const mat  = P.materials[Object.keys(P.materials).find(k=>P.materials[k].name===order.material)] || { rate:0, cage:0 };
  const coat = Object.values(P.coatings).find(c=>order.coating.startsWith(c.name.split(' ')[0])) || { rate:0 };

  const lines = [];
  const matAmt = Math.round(mat.rate * L * 100) / 100;
  lines.push({ desc: `Custom Industrial Ladder — ${order.material}`, sub: `${L.toFixed(1)}m × 0.6m &nbsp;|&nbsp; Load: ${order.load_capacity}`, amt: matAmt });

  if (order.cage) {
    const cageAmt = Math.round((mat.cage||0) * cageLen * 100) / 100;
    lines.push({ desc: `Safety Cage`, sub: `${cageLen.toFixed(1)}m length`, amt: cageAmt });
  }

  const coatRate = coat.rate || 0;
  const coatAmt  = Math.round(coatRate * L * 100) / 100;
  if (coatAmt > 0) {
    lines.push({ desc: `Surface Coating — ${order.coating}`, sub: `${coatRate} AED/m × ${L.toFixed(1)}m`, amt: coatAmt });
  }

  if (order.delivery) {
    const delivType = order.delivery_type || 'dubai_sharjah';
    const delivRate = P.delivery[delivType] || 0;
    const delivLabel = delivType === 'dubai_sharjah' ? 'Dubai / Sharjah' : 'Other Emirate';
    if (delivRate > 0) lines.push({ desc: `Delivery — ${delivLabel}`, sub: '', amt: delivRate });
  }

  if (order.include_installation) {
    lines.push({ desc: 'Installation at Site', sub: '', amt: P.delivery.installation || 1000 });
  }

  if (order.load_report) {
    lines.push({ desc: 'Verified Load Calculation Report', sub: 'Stamped engineering document', amt: 500 });
  }

  const lineRows = lines.map(l => `
      <tr>
        <td style="padding:10px 14px;font-size:13px;border-bottom:1px solid #f0ede8">
          <strong style="color:#0c0c0b">${l.desc}</strong>
          ${l.sub ? `<br><span style="color:#9ca3af;font-size:12px">${l.sub}</span>` : ''}
        </td>
        <td style="padding:10px 14px;text-align:right;font-family:'Courier New',monospace;font-size:13px;font-weight:500;border-bottom:1px solid #f0ede8;white-space:nowrap">
          ${l.amt > 0 ? l.amt.toLocaleString('en-AE',{minimumFractionDigits:2}) : '—'}
        </td>
      </tr>`).join('');

  const payMethod = order.payment_method === 'bank' ? 'Bank Transfer — ADCB' : 'Online Payment (Card)';

  return `
<div style="background:#fff;border-radius:0;padding:0;margin-bottom:20px;font-family:'Helvetica Neue',Arial,sans-serif">
  <!-- Invoice wrapper -->
  <div style="border:2px solid #0c0c0b;border-radius:12px;overflow:hidden">
    <!-- Header bar -->
    <div style="background:#0c0c0b;padding:20px 28px;display:flex;justify-content:space-between;align-items:flex-end">
      <div>
        <div style="font-size:11px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:rgba(255,255,255,.4);margin-bottom:6px">Tax Invoice</div>
        <div style="font-size:22px;font-weight:700;color:#f5d060;letter-spacing:-0.02em;font-family:monospace">${order.ref}</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:13px;color:rgba(255,255,255,.5)">Date: ${today}</div>
        <div style="font-size:13px;color:rgba(255,255,255,.5);margin-top:2px">Payment: ${payMethod}</div>
      </div>
    </div>
    <!-- Two-column: supplier + customer -->
    <div style="display:grid;grid-template-columns:1fr 1fr;border-bottom:1px solid #e5e1d8">
      <div style="padding:20px 28px;border-right:1px solid #e5e1d8">
        <div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.1em;color:#9ca3af;margin-bottom:10px">From</div>
        <div style="font-size:14px;font-weight:600;color:#0c0c0b">ABT Steel Contracting LLC</div>
        <div style="font-size:13px;color:#6b7280;margin-top:4px">CustomLadders by ABT</div>
        <div style="font-size:13px;color:#6b7280">Dubai, United Arab Emirates</div>
        <div style="font-size:13px;color:#6b7280">contact@albesharaengineering.com</div>
      </div>
      <div style="padding:20px 28px">
        <div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.1em;color:#9ca3af;margin-bottom:10px">Bill to</div>
        <div style="font-size:14px;font-weight:600;color:#0c0c0b">${order.first_name} ${order.last_name}</div>
        <div style="font-size:13px;color:#6b7280;margin-top:4px">${order.email}</div>
        <div style="font-size:13px;color:#6b7280">${order.phone}</div>
        <div style="font-size:13px;color:#6b7280">${order.address}</div>
      </div>
    </div>
    <!-- Line items -->
    <table style="width:100%;border-collapse:collapse">
      <thead>
        <tr style="background:#f7f5f0">
          <th style="padding:10px 14px;text-align:left;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.07em;color:#9ca3af;border-bottom:1px solid #e5e1d8">Description</th>
          <th style="padding:10px 14px;text-align:right;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.07em;color:#9ca3af;border-bottom:1px solid #e5e1d8;white-space:nowrap">Amount (AED)</th>
        </tr>
      </thead>
      <tbody>${lineRows}</tbody>
      <tfoot>
        <tr style="background:#f7f5f0">
          <td style="padding:10px 14px;font-size:13px;color:#6b7280;border-top:1px solid #e5e1d8">Subtotal (excl. VAT 5%)</td>
          <td style="padding:10px 14px;text-align:right;font-family:'Courier New',monospace;font-size:13px;font-weight:500;border-top:1px solid #e5e1d8">${subtotal.toLocaleString('en-AE',{minimumFractionDigits:2})}</td>
        </tr>
        <tr style="background:#f7f5f0">
          <td style="padding:10px 14px;font-size:13px;color:#6b7280">VAT (5%)</td>
          <td style="padding:10px 14px;text-align:right;font-family:'Courier New',monospace;font-size:13px;font-weight:500">${vat.toLocaleString('en-AE',{minimumFractionDigits:2})}</td>
        </tr>
        <tr style="background:#0c0c0b">
          <td style="padding:14px;font-size:15px;font-weight:700;color:#fff">Total Due (AED)</td>
          <td style="padding:14px;text-align:right;font-family:'Courier New',monospace;font-size:20px;font-weight:700;color:#f5d060">${total.toLocaleString('en-AE',{minimumFractionDigits:2})}</td>
        </tr>
      </tfoot>
    </table>
    <!-- Footer -->
    <div style="padding:14px 28px;background:#f7f5f0;border-top:1px solid #e5e1d8;font-size:12px;color:#9ca3af;line-height:1.6">
      This is an official tax invoice issued by ABT Steel Contracting LLC, Dubai, UAE. All prices in AED. VAT is 5% as per UAE FTA regulations.
    </div>
  </div>
</div>`;
}


// ── STATUS UPDATE EMAIL ─────────────────────────────────────────
const STATUS_NAMES = {
  payment_verified:    'Order Placed',
  in_design:           'In Design',
  in_fabrication:      'In Fabrication',
  ready:               'Ready for Collection/Delivery',
  awaiting_delivery:   'Awaiting Delivery',
  awaiting_customer:   'Awaiting Your Input',
  out_for_delivery:    'Out for Delivery',
  completed_delivered: 'Delivered & Completed',
  completed_pickup:    'Picked Up — Complete',
  cancelled:           'Cancelled',
};

const STATUS_ICONS = {
  payment_verified:'✅',in_design:'📐',in_fabrication:'🔧',ready:'✔',
  awaiting_delivery:'📦',awaiting_customer:'💬',out_for_delivery:'🚚',
  completed_delivered:'🎉',completed_pickup:'🤝',cancelled:'✕',
};

const STATUS_COLORS = {
  payment_verified:'#3B82F6',in_design:'#8B5CF6',in_fabrication:'#7C3AED',
  ready:'#059669',awaiting_delivery:'#F97316',awaiting_customer:'#EF4444',
  out_for_delivery:'#0EA5E9',completed_delivered:'#10B981',completed_pickup:'#10B981',cancelled:'#DC2626',
};

async function sendStatusUpdateEmail(order, newStatus, adminNotes) {
  const label  = STATUS_NAMES[newStatus] || newStatus;
  const icon   = STATUS_ICONS[newStatus] || '📋';
  const color  = STATUS_COLORS[newStatus] || '#6b7280';
  const siteUrl = process.env.SITE_URL || 'https://lemonchiffon-lemur-848583.hostingersite.com';

  console.log(`[EMAIL] Sending status update (${newStatus}) to:`, order.email);
  const resend = getClient();

  const { data, error } = await resend.emails.send({
    from:    FROM,
    to:      [order.email],
    subject: `${icon} Order Update — ${order.ref} | CustomLadders by ABT`,
    html: `
<div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:600px;margin:0 auto;background:#f7f5f0;padding:28px 16px">
  <div style="background:#0c0c0b;border-radius:14px;padding:24px 28px;margin-bottom:14px">
    <p style="margin:0 0 4px;font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:rgba(255,255,255,.3)">Order status update</p>
    <h1 style="margin:0 0 6px;font-size:22px;color:#fff;font-weight:400">Hi ${order.first_name},</h1>
    <p style="margin:0;font-size:13px;color:rgba(255,255,255,.4)">Your order <span style="font-family:monospace;color:#f5d060">${order.ref}</span> has been updated.</p>
  </div>

  <div style="background:#fff;border-radius:12px;padding:22px 24px;margin-bottom:14px;border:1px solid #e5e1d8;text-align:center">
    <div style="font-size:36px;margin-bottom:12px">${icon}</div>
    <div style="display:inline-block;background:${color}18;border:1px solid ${color}44;color:${color};padding:8px 20px;border-radius:999px;font-size:14px;font-weight:500;margin-bottom:16px">${label}</div>
    ${adminNotes ? `<div style="background:#f7f5f0;border-radius:10px;padding:14px 16px;margin-top:8px;font-size:14px;color:#374151;line-height:1.65;text-align:left"><strong style="display:block;margin-bottom:4px;color:#0c0c0b;font-size:12px;text-transform:uppercase;letter-spacing:0.08em">Message from ABT</strong>${adminNotes}</div>` : ''}
  </div>

  <div style="text-align:center;margin-bottom:14px">
    <a href="${siteUrl}/track?ref=${order.ref}"
       style="display:inline-block;padding:12px 28px;background:#0c0c0b;color:#fff;border-radius:10px;font-size:15px;font-weight:500;text-decoration:none">Track your order →</a>
    <p style="font-size:12px;color:#9ca3af;margin-top:10px">Reference: <span style="font-family:monospace">${order.ref}</span></p>
  </div>

  <div style="margin-top:16px;padding:12px 16px;background:#f5f5f4;border-radius:10px;font-size:12px;color:#9ca3af;text-align:center;line-height:1.6">
    Questions? Contact us at <a href="mailto:contact@albesharaengineering.com" style="color:#6b7280">contact@albesharaengineering.com</a> · +971 4 341 5464
  </div>
  <p style="text-align:center;font-size:12px;color:#9ca3af;margin-top:12px">CustomLadders by ABT · ABT Steel Contracting LLC · Dubai, UAE</p>
</div>`,
  });

  if (error) {
    console.error('[EMAIL] ✗ Status update email failed:', error);
    throw new Error(error.message || JSON.stringify(error));
  }
  console.log('[EMAIL] ✓ Status update email sent. ID:', data?.id);
}

module.exports = { sendAdminNotification, sendCustomerConfirmation, sendBankTransferEmail, sendCancellationEmail, sendWhatsAppNotification, sendStatusUpdateEmail, verifyTransporter, STATUS_LABELS };