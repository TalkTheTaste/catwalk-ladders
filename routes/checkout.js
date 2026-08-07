const express = require('express');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const router  = express.Router();
const db      = require('../db/database');
const pricing = require('../db/pricing');
const { sendAdminNotification, sendCustomerConfirmation, sendBankTransferEmail } = require('../db/email');
const { notifyNewOrder } = require('../db/whatsapp');

const USE_STRIPE = process.env.USE_STRIPE === 'true';

// H1: Sanitize string — strip HTML tags, limit length, trim whitespace
function sanitize(val, maxLen = 200) {
  if (typeof val !== 'string') return '';
  return val
    .replace(/<[^>]*>/g, '')           // strip HTML tags
    .replace(/[<>'"`;]/g, '')          // strip dangerous chars
    .trim()
    .slice(0, maxLen);
}

function sanitizeEmail(val) {
  const s = sanitize(val, 254);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : '';
}

// ── File upload setup ──
const UPLOADS_DIR = path.join(__dirname, '../uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename:    (req, file, cb) => {
    const ext  = path.extname(file.originalname);
    const name = 'proof_' + Date.now() + '_' + Math.random().toString(36).slice(2,7) + ext;
    cb(null, name);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: (req, file, cb) => {
    const ok = /\.(png|jpg|jpeg|webp|pdf)$/i.test(file.originalname);
    cb(ok ? null : new Error('Only PNG, JPEG, WEBP, PDF allowed'), ok);
  },
});

function getBankDetails() {
  return {
    account_title:  process.env.BANK_ACCOUNT_TITLE  || 'ABT STEEL CONTRACTING LLC',
    iban:           process.env.BANK_IBAN            || 'AE530030010393487244001',
    account_number: process.env.BANK_ACCOUNT_NUMBER  || '10393487244001',
    bic_swift:      process.env.BANK_BIC_SWIFT       || 'ADCBAEAAXXX',
    bank:           process.env.BANK_NAME            || 'ABU DHABI COMMERCIAL BANK',
  };
}

router.post('/checkout', upload.single('screenshot'), async (req, res) => {
  console.log('\n─────────────────────────────────────────');
  console.log('[CHECKOUT] New order at', new Date().toISOString());

  try {
    const P = pricing.get();
    const {
      first_name: fn_raw, last_name: ln_raw, email: em_raw, phone: ph_raw,
      address: ad_raw, notes: nt_raw,
      material, length, cage, coating,
      delivery_type = 'none',
      include_installation = 'false',
      payment_method = 'stripe',
      client_ref = '',
      bank_ref: br_raw = '',
      ral_code: ral_raw = 'RAL 9010',
      load_report = 'false',
    } = req.body;

    // H1: Sanitize all user inputs
    const first_name = sanitize(fn_raw, 80);
    const last_name  = sanitize(ln_raw, 80);
    const email      = sanitizeEmail(em_raw);
    const phone      = sanitize(ph_raw, 30).replace(/[^0-9+\- ]/g, '');
    const address    = sanitize(ad_raw, 300);
    const notes      = sanitize(nt_raw, 500);
    const bank_ref   = sanitize(br_raw, 100);
    const ral_code   = sanitize(ral_raw, 20).replace(/[^0-9A-Za-z\s]/g,'') || 'RAL 9010';

    if (!first_name || !last_name || !email || !phone || !address || !material || !length || !coating) {
      return res.status(400).json({ error: 'Missing or invalid required fields.' });
    }

    // C3: Server-side cage validation — Aluminium LD cannot have cage
    const mat = P.materials[material];
    if (!mat) return res.status(400).json({ error: 'Invalid material.' });
    if (mat.cage === null && (cage === 'true' || cage === true)) {
      return res.status(400).json({ error: 'Safety cage is not available for Aluminium (LD). Please deselect cage and try again.' });
    }

    const L          = parseFloat(length);
    const hasCage    = (cage === 'true' || cage === true) && mat.cage !== null;
    const cageLen    = hasCage ? Math.max(0, L - 2) : 0;

    // Delivery & installation
    const delivType        = delivery_type; // none | dubai_sharjah | other_emirate
    const hasDelivery      = delivType !== 'none';
    const delivRate        = hasDelivery ? P.delivery[delivType] : 0;
    const hasInstallation  = include_installation === 'true' || include_installation === true;
    const hasLoadReport    = load_report === 'true' || load_report === true;
    const reportCost       = hasLoadReport ? 50000 : 0; // 500 AED in fils
    const installRate      = hasInstallation ? P.delivery.installation : 0;

    // Costs in fils (× 100)
    const matCost       = Math.round(mat.rate * L * 100);
    const cageCost      = hasCage ? Math.round(mat.cage * cageLen * 100) : 0;
    const coatRate      = P.coatings[coating]?.rate ?? 0;
    const coatCost      = Math.round(coatRate * L * 100);
    const delivCost     = hasDelivery ? delivRate * 100 : 0;
    const installCost   = hasInstallation ? installRate * 100 : 0;
    const subtotalFils  = matCost + cageCost + coatCost + delivCost + installCost + reportCost;
    const vatFils       = Math.round(subtotalFils * P.vat_rate);
    const totalFils     = subtotalFils + vatFils;
    const totalAED      = Math.round(totalFils) / 100; // M5: Always 2dp consistent

    const coatName = P.coatings[coating]?.name || coating;
    const coatFull = coating === 'powder' && ral_code ? `${coatName} (${ral_code.trim()||'RAL 9010'})` : coatName;
    const orderRef = (client_ref && /^CLR-[A-Z0-9]+-[A-Z0-9]+$/.test(client_ref))
      ? client_ref
      : 'CLR-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2,5).toUpperCase();

    console.log('[CHECKOUT] Ref:', orderRef, '| Total: AED', totalAED, '| Method:', payment_method);

    const isBankTransfer       = payment_method === 'bank';
    const initialPaymentStatus = isBankTransfer ? 'pending_bank' : (USE_STRIPE ? 'unpaid' : 'paid');
    const initialStatus        = isBankTransfer ? 'awaiting_bank_transfer' : (USE_STRIPE ? 'awaiting_payment' : 'payment_verified');
    const sessionId            = isBankTransfer ? 'bank_' + orderRef : (USE_STRIPE ? 'pending' : 'mock_' + orderRef);

    // Screenshot filename if uploaded
    const screenshotFile = req.file ? req.file.filename : '';
    const screenshotOrig = req.file ? req.file.originalname : '';

    await db.runAsync(
      `INSERT INTO orders (
        ref, first_name, last_name, email, phone, address, notes,
        material, length_m, cage, cage_length_m, coating, load_capacity,
        total_aed, stripe_session_id, payment_status, status,
        delivery, delivery_type, include_installation,
        payment_method, bank_ref, bank_screenshot_note, screenshot_file,
        ral_code, load_report
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        orderRef, first_name, last_name, email, phone, address, notes || '',
        mat.name, L, hasCage ? 1 : 0, cageLen || null,
        coatFull, mat.load, totalAED,
        sessionId, initialPaymentStatus, initialStatus,
        hasDelivery ? 1 : 0,
        delivType,
        hasInstallation ? 1 : 0,
        isBankTransfer ? 'bank' : 'stripe',
        bank_ref || '',
        screenshotOrig ? `File uploaded: ${screenshotOrig}` : '',
        screenshotFile,
        ral_code || 'RAL 9010',
        hasLoadReport ? 1 : 0,
      ]
    );
    console.log('[DB] Order saved:', orderRef);

    const order = await db.getAsync('SELECT * FROM orders WHERE ref = ?', [orderRef]);

    if (isBankTransfer) {
      Promise.allSettled([
        sendBankTransferEmail(order, getBankDetails()),
        sendAdminNotification(order),
        notifyNewOrder(order),
      ]).then(results => {
        ['Customer bank email', 'Admin notification', 'WhatsApp'].forEach((lbl, i) => {
          if (results[i].status === 'fulfilled') console.log(`[NOTIFY] ✓ ${lbl} sent`);
          else console.error(`[NOTIFY] ✗ ${lbl} FAILED:`, results[i].reason?.message);
        });
      });
      const base = process.env.SITE_URL || `${req.protocol}://${req.get('host')}`;
      return res.json({ url: `${base}/success?session_id=bank_${orderRef}&method=bank`, method: 'bank', order_ref: orderRef, bank_details: getBankDetails() });
    }

    if (USE_STRIPE) {
      const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
      const lineItems = [
        { price_data: { currency:'aed', product_data:{ name:`Custom Ladder — ${mat.name} · ${L.toFixed(1)}m × 0.6m` }, unit_amount: matCost }, quantity:1 },
      ];
      if (hasCage && cageCost > 0) lineItems.push({ price_data:{ currency:'aed', product_data:{ name:`Safety Cage — ${cageLen.toFixed(1)}m` }, unit_amount:cageCost }, quantity:1 });
      if (coatCost > 0) lineItems.push({ price_data:{ currency:'aed', product_data:{ name:`${coatName} Finish` }, unit_amount:coatCost }, quantity:1 });
      if (hasDelivery) lineItems.push({ price_data:{ currency:'aed', product_data:{ name:`Delivery (${delivType === 'dubai_sharjah' ? 'Dubai/Sharjah' : 'Other Emirate'})` }, unit_amount:delivCost }, quantity:1 });
      if (hasInstallation) lineItems.push({ price_data:{ currency:'aed', product_data:{ name:'Installation' }, unit_amount:installCost }, quantity:1 });
      // VAT as separate line item — no automatic tax on Stripe side to avoid double-VAT
      lineItems.push({ price_data:{ currency:'aed', product_data:{ name:'VAT (5%)' }, unit_amount:vatFils }, quantity:1 });

      const base = process.env.SITE_URL || `${req.protocol}://${req.get('host')}`;
      const session = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        mode: 'payment',
        line_items: lineItems,
        customer_email: email,
        metadata: { order_ref: orderRef },
        success_url: `${base}/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url:  `${base}/?cancelled=1`,
      });
      await db.runAsync('UPDATE orders SET stripe_session_id=? WHERE ref=?', [session.id, orderRef]);
      return res.json({ url: session.url });
    }

    // Mock mode
    Promise.allSettled([
      sendAdminNotification(order),
      sendCustomerConfirmation(order),
      notifyNewOrder(order),
    ]).then(results => {
      ['Admin email', 'Customer email', 'WhatsApp'].forEach((lbl, i) => {
        if (results[i].status === 'fulfilled') console.log(`[NOTIFY] ✓ ${lbl} sent`);
        else console.error(`[NOTIFY] ✗ ${lbl} FAILED:`, results[i].reason?.message);
      });
    });

    const base = process.env.SITE_URL || `${req.protocol}://${req.get('host')}`;
    return res.json({ url: `${base}/success?session_id=mock_${orderRef}`, mock: true, order_ref: orderRef });

  } catch (err) {
    console.error('[CHECKOUT] FATAL:', err.message, err.stack);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// GET /api/pricing — for frontend configurator
router.get('/pricing', (req, res) => {
  res.json(pricing.get());
});

// ── CATWALK CHECKOUT ──
router.post('/checkout/catwalk', upload.single('screenshot'), async (req, res) => {
  console.log('\n─────────────────────────────────────────');
  console.log('[CATWALK] New order at', new Date().toISOString());
  try {
    const P = pricing.get();
    const {
      first_name: fn_raw, last_name: ln_raw, email: em_raw, phone: ph_raw,
      address: ad_raw, notes: nt_raw,
      catwalk_data: cw_raw,
      payment_method = 'stripe',
      client_ref = '',
    } = req.body;

    const first_name = sanitize(fn_raw, 80);
    const last_name  = sanitize(ln_raw, 80);
    const email      = sanitizeEmail(em_raw);
    const phone      = sanitize(ph_raw, 30).replace(/[^0-9+\- ]/g, '');
    const address    = sanitize(ad_raw, 300);
    const notes      = sanitize(nt_raw, 1000);

    if (!first_name || !last_name || !email || !phone || !address) {
      return res.status(400).json({ error: 'Missing required fields.' });
    }

    let cwData = {};
    try { cwData = JSON.parse(cw_raw || '{}'); } catch(e) {}

    const totalAED = cwData.total_aed || 0;
    if (!totalAED || totalAED <= 0) return res.status(400).json({ error: 'Invalid order total.' });

    const orderRef = (client_ref && /^CLR-[A-Z0-9]+-[A-Z0-9]+$/.test(client_ref))
      ? client_ref
      : 'CTW-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2,5).toUpperCase();

    console.log('[CATWALK] Ref:', orderRef, '| Total: AED', totalAED);

    const isBankTransfer       = payment_method === 'bank';
    const USE_STRIPE           = process.env.USE_STRIPE === 'true';
    const initialPaymentStatus = isBankTransfer ? 'pending_bank' : (USE_STRIPE ? 'unpaid' : 'paid');
    const initialStatus        = isBankTransfer ? 'awaiting_bank_transfer' : (USE_STRIPE ? 'awaiting_payment' : 'payment_verified');
    const sessionId            = isBankTransfer ? 'bank_' + orderRef : (USE_STRIPE ? 'pending' : 'mock_' + orderRef);

    const gratingNames = { gfrp:'GFRP Grating (50×50, 40×5mm cast)', gi:'GI Grating (100×40, 30×4mm serrated)' };
    const matName = gratingNames[cwData.grating] || 'Catwalk Grating';

    const cwDelivType    = cwData.delivery_type || 'none';
    const cwHasDelivery  = cwDelivType !== 'none';
    const cwHasInstall   = cwData.installation === true || cwData.installation === 'true';
    const cwHasReport    = cwData.load_report === true || cwData.load_report === 'true';

    await db.runAsync(
      `INSERT INTO orders (
        ref, first_name, last_name, email, phone, address, notes,
        material, length_m, cage, cage_length_m, coating, load_capacity,
        total_aed, stripe_session_id, payment_status, status,
        delivery, delivery_type, include_installation,
        payment_method, bank_ref, bank_screenshot_note, screenshot_file,
        ral_code, load_report
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        orderRef, first_name, last_name, email, phone, address, notes,
        matName, cwData.length_m || 0, 0, null, 'N/A', 'N/A',
        totalAED,
        sessionId, initialPaymentStatus, initialStatus,
        cwHasDelivery ? 1 : 0, cwDelivType, cwHasInstall ? 1 : 0,
        isBankTransfer ? 'bank' : 'stripe',
        '', '', '',
        'N/A', cwHasReport ? 1 : 0,
      ]
    );
    console.log('[CATWALK] Order saved:', orderRef);

    const order = await db.getAsync('SELECT * FROM orders WHERE ref = ?', [orderRef]);

    const base = process.env.SITE_URL || `${req.protocol}://${req.get('host')}`;

    if (isBankTransfer) {
      const { sendBankTransferEmail, sendAdminNotification } = require('../db/email');
      const { notifyNewOrder } = require('../db/whatsapp');
      const bankDetails = getBankDetails();
      Promise.allSettled([
        sendBankTransferEmail(order, bankDetails),
        sendAdminNotification(order),
        notifyNewOrder(order),
      ]).then(() => {});
      return res.json({ url: `${base}/success?session_id=bank_${orderRef}&method=bank`, method:'bank', order_ref:orderRef });
    }

    if (USE_STRIPE) {
      const stripe    = require('stripe')(process.env.STRIPE_SECRET_KEY);
      const totalFils = Math.round(totalAED * 100);
      const vatFils   = Math.round(totalFils / 1.05 * 0.05);
      const subtotalFils = totalFils - vatFils;
      const session = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        mode:                 'payment',
        line_items: [
          { price_data:{ currency:'aed', product_data:{ name:`Catwalk System — ${matName}`, description:`${(cwData.length_m||0).toFixed(1)}m × 900mm | Lifeline: ${cwData.lifeline?'Yes':'No'} | Handrail: ${cwData.handrail?'Yes':'No'} | Delivery: ${cwDelivType!=='none'?cwDelivType:'Pickup'} | Install: ${cwHasInstall?'Yes':'No'} | Load report: ${cwHasReport?'Yes':'No'}` }, unit_amount:subtotalFils }, quantity:1 },
          { price_data:{ currency:'aed', product_data:{ name:'VAT (5%)' }, unit_amount:vatFils }, quantity:1 },
        ],
        customer_email:    email,
        metadata:          { order_ref: orderRef },
        success_url:       `${base}/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url:        `${base}/catwalks?cancelled=1`,
      });
      await db.runAsync('UPDATE orders SET stripe_session_id=? WHERE ref=?', [session.id, orderRef]);
      return res.json({ url: session.url });
    }

    // Mock mode
    const { sendAdminNotification, sendCustomerConfirmation } = require('../db/email');
    const { notifyNewOrder } = require('../db/whatsapp');
    Promise.allSettled([sendAdminNotification(order), sendCustomerConfirmation(order), notifyNewOrder(order)]).then(() => {});
    return res.json({ url: `${base}/success?session_id=mock_${orderRef}`, mock:true, order_ref:orderRef });

  } catch(err) {
    console.error('[CATWALK] FATAL:', err.message);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

function getBankDetails() {
  return {
    account_title:  process.env.BANK_ACCOUNT_TITLE  || 'ABT STEEL CONTRACTING LLC',
    iban:           process.env.BANK_IBAN            || 'AE530030010393487244001',
    account_number: process.env.BANK_ACCOUNT_NUMBER  || '10393487244001',
    bic_swift:      process.env.BANK_BIC_SWIFT       || 'ADCBAEAAXXX',
    bank:           process.env.BANK_NAME            || 'ABU DHABI COMMERCIAL BANK',
  };
}


module.exports = router;
