const express = require('express');
const router  = express.Router();
const { sendAdminNotification, sendCustomerConfirmation } = require('../db/email');
const { notifyNewOrder } = require('../db/whatsapp');

router.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  if (process.env.USE_STRIPE !== 'true') {
    return res.json({ received: true, note: 'Mock mode — webhook ignored' });
  }

  const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
  const sig    = req.headers['stripe-signature'];
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
    console.log('[WEBHOOK] Event:', event.type);
  } catch (err) {
    console.error('[WEBHOOK] Signature error:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    if (session.payment_status === 'paid') {
      const db = require('../db/database');
      try {
        await db.runAsync(
          `UPDATE orders SET payment_status='paid', stripe_pi_id=?, status='payment_verified', updated_at=datetime('now') WHERE stripe_session_id=?`,
          [session.payment_intent, session.id]
        );
        const order = await db.getAsync('SELECT * FROM orders WHERE stripe_session_id=?', [session.id]);
        if (order) {
          console.log('[WEBHOOK] ✓ Order paid:', order.ref);
          Promise.allSettled([
            sendAdminNotification(order),
            sendCustomerConfirmation(order),
            notifyNewOrder(order),
          ]).then(rs => {
            ['Admin email','Customer email','WhatsApp'].forEach((lbl,i) => {
              if (rs[i].status==='rejected') console.error(`[WEBHOOK] ${lbl} failed:`, rs[i].reason?.message);
              else console.log(`[WEBHOOK] ✓ ${lbl} sent`);
            });
          });
        }
      } catch (err) {
        console.error('[WEBHOOK] DB error:', err.message);
      }
    }
  }
  res.json({ received: true });
});

module.exports = router;
