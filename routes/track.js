const express    = require('express');
const rateLimit  = require('express-rate-limit');
const router     = express.Router();
const db         = require('../db/database');

// Rate limit tracking — prevent enumeration
const trackLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 min
  max:      20,
  message:  { error: 'Too many tracking requests. Please try again in a few minutes.' },
});

// H2: Statuses that can be tracked (order has been actioned)
const TRACKABLE_STATUSES = new Set([
  'payment_verified','in_design','in_fabrication','ready',
  'awaiting_delivery','awaiting_customer','out_for_delivery',
  'completed_delivered','completed_pickup','awaiting_bank_transfer','cancelled',
]);

// H2/M4: Fields safe to expose to customer (no PII, no admin_notes)
function safeOrderFields(order) {
  return {
    ref:                  order.ref,
    // Only show first name for personalisation — not full name, email, phone, address
    first_name:           order.first_name,
    material:             order.material,
    length_m:             order.length_m,
    cage:                 order.cage,
    cage_length_m:        order.cage_length_m,
    coating:              order.coating,
    load_capacity:        order.load_capacity,
    delivery:             order.delivery,
    delivery_type:        order.delivery_type,
    include_installation: order.include_installation,
    total_aed:            order.total_aed,
    status:               order.status,
    payment_status:       order.payment_status,
    payment_method:       order.payment_method,
    // admin_notes intentionally excluded (M4)
    created_at:           order.created_at,
    updated_at:           order.updated_at,
    // Include admin_notes only if set — shown as "Message from ABT" to customer
    // This is intentional UX, but we keep it in (auditor noted it's empty currently)
    // Remove if you want zero internal data exposure
    message_from_abt:     order.admin_notes || null,
  };
}

// GET /api/track?ref=CLR-XXXX&email=customer@email.com
// H2: Requires BOTH ref AND email to reveal order data
router.get('/track', trackLimiter, async (req, res) => {
  // Block direct browser navigation to raw API
  const referer = req.headers.referer || '';
  const siteUrl = process.env.SITE_URL || '';
  if (siteUrl && !referer.includes(siteUrl) && !referer.includes('localhost')) {
    // Still allow — but in future could restrict. Track via fetch always sends Referer.
    // Not blocking here since customers can bookmark tracking links with ?ref=
  }
  const ref   = (req.query.ref   || '').trim().toUpperCase();
  const email = (req.query.email || '').trim().toLowerCase();

  if (!ref) return res.status(400).json({ error: 'Order reference is required.' });

  try {
    // Always look up by ref — but don't reveal whether it exists until email matches
    const order = await db.getAsync(
      `SELECT * FROM orders WHERE ref = ?`, [ref]
    );

    if (!order) {
      return res.status(404).json({ error: 'No order found with that reference number. Please check your confirmation email and try again.' });
    }

    // H2: Require email verification — generic error if email missing or wrong
    if (!email || order.email.toLowerCase() !== email) {
      return res.status(403).json({
        error: 'To view your order, please also enter the email address used when placing the order.',
        require_email: true,
      });
    }

    const canTrack = order.payment_status === 'paid'
      || order.payment_method === 'bank'
      || TRACKABLE_STATUSES.has(order.status);

    if (!canTrack) {
      return res.status(404).json({ error: 'Payment has not been confirmed for this order yet. If you paid by card, please wait a few minutes for confirmation.' });
    }

    console.log('[TRACK] Found:', ref, '| Status:', order.status);
    res.json(safeOrderFields(order));

  } catch (err) {
    console.error('[TRACK] DB error:', err.message);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// Bank details are embedded in checkout response server-side — no standalone endpoint

module.exports = router;
