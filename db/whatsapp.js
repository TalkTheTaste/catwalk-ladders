// ── WHATSAPP NOTIFICATIONS via CallMeBot ─────────────────────────
const https = require('https');

async function sendWhatsApp(message) {
  const phone = process.env.CALLMEBOT_PHONE;
  const key   = process.env.CALLMEBOT_KEY;

  if (!phone || !key) {
    console.log('[WHATSAPP] Skipping — CALLMEBOT_PHONE or CALLMEBOT_KEY not set in .env');
    return;
  }

  const url = `https://api.callmebot.com/whatsapp.php?phone=${phone}&text=${encodeURIComponent(message)}&apikey=${key}`;
  console.log('[WHATSAPP] Sending notification...');

  try {
    await new Promise((resolve, reject) => {
      https.get(url, (res) => {
        let body = '';
        res.on('data', d => body += d);
        res.on('end', () => {
          console.log('[WHATSAPP] ✓ Sent. Response:', body.trim().slice(0, 120));
          resolve();
        });
      }).on('error', reject);
    });
  } catch (err) {
    console.error('[WHATSAPP] ✗ Failed:', err.message);
    // Never throw — WhatsApp failure should never block checkout
  }
}

async function notifyNewOrder(order) {
  const cage     = order.cage ? `Yes (${parseFloat(order.cage_length_m).toFixed(1)}m)` : 'No';
  const delivery = order.delivery ? 'Delivery & installation' : 'Pickup from warehouse';
  const payment  = order.payment_method === 'bank' ? '🏦 Bank Transfer (pending)' : '💳 Online Payment';
  const notes    = order.notes ? order.notes : 'None';

  const msg = [
    `🔔 *New Order — CustomLadders by ABT*`,
    `📋 Ref: ${order.ref}`,
    ``,
    `👤 ${order.first_name} ${order.last_name}`,
    `📞 ${order.phone}`,
    `📧 ${order.email}`,
    `📍 ${order.address}`,
    ``,
    `🔧 Material: ${order.material}`,
    `📏 Length: ${parseFloat(order.length_m).toFixed(1)}m × 0.6m`,
    `🛡 Cage: ${cage}`,
    `🎨 Coating: ${order.coating}`,
    `🚚 Delivery: ${delivery}`,
    `📝 Notes: ${notes}`,
    ``,
    `💰 Total: AED ${parseFloat(order.total_aed).toLocaleString('en-AE', { minimumFractionDigits: 2 })}`,
    `💳 Payment: ${payment}`,
  ].join('\n');

  await sendWhatsApp(msg);
}

module.exports = { sendWhatsApp, notifyNewOrder };
