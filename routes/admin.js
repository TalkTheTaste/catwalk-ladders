const express    = require('express');
const path       = require('path');
const https      = require('https');
const rateLimit  = require('express-rate-limit');
const router     = express.Router();

// C1: Rate limiting on login — 5 attempts per 15 min per IP
const loginLimiter = rateLimit({
  windowMs:        15 * 60 * 1000,
  max:             5,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders:   false,
  handler: (req, res) => {
    console.warn('[ADMIN] Login rate limit hit from IP:', req.ip);
    res.status(429).send(loginPage('Too many login attempts. Please wait 15 minutes before trying again.'));
  },
});

// C1: Verify Cloudflare Turnstile token
async function verifyTurnstile(token) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true; // Skip if not configured (dev mode)
  if (!token)  return false;
  return new Promise((resolve) => {
    const body = JSON.stringify({ secret, response: token });
    const req  = https.request({
      hostname: 'challenges.cloudflare.com',
      path:     '/turnstile/v0/siteverify',
      method:   'POST',
      headers:  { 'Content-Type': 'application/json', 'Content-Length': body.length },
    }, (res) => {
      let data = '';
      res.on('data', d => data += d);
      res.on('end', () => {
        try { resolve(JSON.parse(data).success === true); }
        catch(e) { resolve(false); }
      });
    });
    req.on('error', () => resolve(false));
    req.write(body);
    req.end();
  });
}
const db      = require('../db/database');
const pricing = require('../db/pricing');
const { requireAdmin } = require('../middleware/auth');
const { sendCancellationEmail, sendStatusUpdateEmail } = require('../db/email');

const STATUSES = {
  awaiting_payment:       { label:'Awaiting Payment',        color:'#F59E0B' },
  awaiting_bank_transfer: { label:'Awaiting Bank Transfer',  color:'#D97706' },
  payment_verified:       { label:'Order Placed',            color:'#3B82F6' },
  in_design:              { label:'In Design',               color:'#8B5CF6' },
  in_fabrication:         { label:'In Fabrication',          color:'#7C3AED' },
  ready:                  { label:'Ready',                   color:'#059669' },
  awaiting_delivery:      { label:'Awaiting Delivery',       color:'#F97316' },
  awaiting_customer:      { label:'Awaiting Customer Input', color:'#EF4444' },
  out_for_delivery:       { label:'Out for Delivery',        color:'#0EA5E9' },
  completed_delivered:    { label:'Delivered & Completed',   color:'#10B981' },
  completed_pickup:       { label:'Picked Up by Customer',   color:'#10B981' },
  cancelled:              { label:'Cancelled',               color:'#DC2626' },
};

router.get('/login', loginLimiter, (req, res) => {
  if (req.session.isAdmin) return res.redirect('/admin');
  res.send(loginPage());
});
router.post('/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body;
  const turnstileToken = req.body['cf-turnstile-response'];

  // C1: Verify Turnstile CAPTCHA if key is set
  const captchaOk = await verifyTurnstile(turnstileToken);
  if (!captchaOk) {
    return res.send(loginPage('Security check failed. Please try again.'));
  }

  if (username === process.env.ADMIN_USERNAME && password === process.env.ADMIN_PASSWORD) {
    req.session.isAdmin = true;
    req.session.loginTime = Date.now();
    console.log('[ADMIN] Login successful from IP:', req.ip);
    return res.redirect('/admin');
  }
  console.warn('[ADMIN] Failed login attempt from IP:', req.ip);
  res.send(loginPage('Invalid credentials.'));
});
router.post('/logout', requireAdmin, (req, res) => { req.session.destroy(); res.redirect('/admin/login'); });

// ── DASHBOARD ──
router.get('/', requireAdmin, async (req, res) => {
  const { status, search, page: pStr } = req.query;
  const page = Math.max(1, parseInt(pStr)||1), perPage = 20, offset = (page-1)*perPage;
  let where = '1=1'; const params = [];
  if (status && status !== 'all') { where += ' AND status=?'; params.push(status); }
  if (search) {
    where += ' AND (ref LIKE ? OR email LIKE ? OR first_name LIKE ? OR last_name LIKE ?)';
    const q = `%${search}%`; params.push(q,q,q,q);
  }
  try {
    const total  = (await db.getAsync(`SELECT COUNT(*) as c FROM orders WHERE ${where}`, params)).c;
    const orders = await db.allAsync(`SELECT * FROM orders WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, [...params, perPage, offset]);
    const stats  = await db.getAsync(`SELECT COUNT(*) as total,
      SUM(CASE WHEN payment_status='paid' THEN 1 ELSE 0 END) as paid,
      SUM(CASE WHEN status IN('in_design','in_fabrication','ready') THEN 1 ELSE 0 END) as active,
      SUM(CASE WHEN status IN('out_for_delivery','awaiting_delivery') THEN 1 ELSE 0 END) as delivery,
      SUM(CASE WHEN status IN('completed_delivered','completed_pickup') THEN 1 ELSE 0 END) as completed,
      SUM(CASE WHEN payment_status='paid' THEN total_aed ELSE 0 END) as revenue
      FROM orders`);
    res.send(dashboardPage(orders, stats, { status, search, page, perPage, total }));
  } catch(err) { res.status(500).send('Error: '+err.message); }
});

// ── ORDER DETAIL ──
router.get('/order/:ref', requireAdmin, async (req, res) => {
  try {
    const order = await db.getAsync('SELECT * FROM orders WHERE ref=?', [req.params.ref]);
    if (!order) return res.status(404).send('<h1>Not found</h1>');
    res.send(orderDetailPage(order));
  } catch(err) { res.status(500).send('DB error'); }
});

// ── STATUS UPDATE ──
router.post('/order/:ref/status', requireAdmin, async (req, res) => {
  const { status, admin_notes } = req.body;
  if (!STATUSES[status]) return res.status(400).send('Invalid status');
  try {
    const order = await db.getAsync('SELECT * FROM orders WHERE ref=?', [req.params.ref]);
    if (!order) return res.status(404).send('Not found');
    await db.runAsync(`UPDATE orders SET status=?, admin_notes=?, updated_at=datetime('now') WHERE ref=?`,
      [status, admin_notes||'', req.params.ref]);

    const updatedOrder = await db.getAsync('SELECT * FROM orders WHERE ref=?', [req.params.ref]);

    // Send customer email for meaningful status changes (not awaiting_payment)
    const NOTIFY_STATUSES = ['payment_verified','in_design','in_fabrication','ready',
      'awaiting_delivery','awaiting_customer','out_for_delivery',
      'completed_delivered','completed_pickup','cancelled'];

    if (status !== order.status && NOTIFY_STATUSES.includes(status)) {
      if (status === 'cancelled') {
        sendCancellationEmail(updatedOrder).catch(e => console.error('[ADMIN] Cancel email:', e.message));
      } else {
        sendStatusUpdateEmail(updatedOrder, status, admin_notes||'').catch(e => console.error('[ADMIN] Status email:', e.message));
      }
    }

    res.redirect('/admin/order/'+req.params.ref);
  } catch(err) { res.status(500).send('Error: '+err.message); }
});

// ── PRICING MANAGEMENT ──
router.get('/pricing', requireAdmin, (req, res) => {
  res.send(pricingPage(pricing.get()));
});

router.post('/pricing', requireAdmin, (req, res) => {
  try {
    const current = pricing.get();
    const b = req.body;
    const updated = {
      materials: {
        galv:  { ...current.materials.galv,  rate: parseFloat(b.galv_rate)||current.materials.galv.rate,   cage: parseFloat(b.galv_cage)||current.materials.galv.cage },
        ss:    { ...current.materials.ss,    rate: parseFloat(b.ss_rate)||current.materials.ss.rate,       cage: parseFloat(b.ss_cage)||current.materials.ss.cage },
        al_ld: { ...current.materials.al_ld, rate: parseFloat(b.al_ld_rate)||current.materials.al_ld.rate },
        al_hd: { ...current.materials.al_hd, rate: parseFloat(b.al_hd_rate)||current.materials.al_hd.rate, cage: parseFloat(b.al_hd_cage)||current.materials.al_hd.cage },
      },
      coatings: {
        raw:    { ...current.coatings.raw    },
        powder: { ...current.coatings.powder, rate: parseFloat(b.powder_rate)||current.coatings.powder.rate },
        epoxy:  { ...current.coatings.epoxy,  rate: parseFloat(b.epoxy_rate)||current.coatings.epoxy.rate  },
      },
      delivery: {
        dubai_sharjah: parseFloat(b.delivery_dubai)||current.delivery.dubai_sharjah,
        other_emirate: parseFloat(b.delivery_other)||current.delivery.other_emirate,
        installation:  parseFloat(b.delivery_install)||current.delivery.installation,
      },
      vat_rate: current.vat_rate,
    };
    pricing.save(updated);
    res.redirect('/admin/pricing?saved=1');
  } catch(e) { res.status(500).send('Save error: '+e.message); }
});

router.post('/pricing/reset', requireAdmin, (req, res) => {
  const p = path.join(__dirname, '../db/pricing.json');
  try { require('fs').unlinkSync(p); } catch(e){}
  res.redirect('/admin/pricing?reset=1');
});

// ── SCREENSHOT DOWNLOAD (admin-only, no public /uploads access) ──
router.get('/order/:ref/screenshot', requireAdmin, async (req, res) => {
  try {
    const order = await db.getAsync('SELECT screenshot_file FROM orders WHERE ref=?', [req.params.ref]);
    if (!order || !order.screenshot_file) return res.status(404).send('No screenshot on file');
    const file = path.join(__dirname, '../uploads', order.screenshot_file);
    if (!require('fs').existsSync(file)) return res.status(404).send('File not found on disk');
    // Serve with content-disposition to force download, not render
    res.setHeader('Content-Disposition', 'attachment; filename="' + order.screenshot_file + '"');
    res.sendFile(file);
  } catch(e) { res.status(500).send('Error'); }
});

// ── Serve any upload file (admin-only) ──
router.get('/uploads/:filename', requireAdmin, (req, res) => {
  const fs   = require('fs');
  const file = path.join(__dirname, '../uploads', path.basename(req.params.filename));
  if (!fs.existsSync(file)) return res.status(404).send('Not found');
  res.setHeader('Content-Disposition', 'attachment; filename="' + path.basename(file) + '"');
  res.sendFile(file);
});


// ── CSV EXPORT ──
router.get('/export/csv', requireAdmin, async (req, res) => {
  try {
    const { filter = 'all' } = req.query;
    let where = '1=1';
    if (filter === 'completed') where = "status IN('completed_delivered','completed_pickup')";
    else if (filter === 'paid') where = "payment_status = 'paid'";
    else if (filter === 'pending') where = "status IN('awaiting_payment','awaiting_bank_transfer','payment_verified','in_design','in_fabrication','ready','awaiting_delivery','out_for_delivery')";

    const orders = await db.allAsync(`SELECT * FROM orders WHERE ${where} ORDER BY created_at DESC`);
    const cols   = ['ref','created_at','first_name','last_name','email','phone','address','material',
                    'length_m','cage','cage_length_m','coating','load_capacity','delivery','delivery_type',
                    'include_installation','load_report','ral_code','total_aed',
                    'payment_method','payment_status','status','bank_ref','admin_notes','notes'];

    const esc = v => (v === null || v === undefined) ? '' : `"${String(v).replace(/"/g,'""')}"`;
    const rows = [cols.join(','), ...orders.map(o => cols.map(c => esc(o[c])).join(','))];

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="customladders-' + filter + '-' + new Date().toISOString().slice(0,10) + '.csv"');
    res.send(rows.join('\r\n'));
  } catch(e) { res.status(500).send('Export error: '+e.message); }
});

// ── DELETE ORDER ──
router.post('/order/:ref/delete', requireAdmin, async (req, res) => {
  try {
    const order = await db.getAsync('SELECT screenshot_file FROM orders WHERE ref=?', [req.params.ref]);
    if (!order) return res.status(404).send('Not found');
    // Delete screenshot if exists
    if (order.screenshot_file) {
      const file = path.join(__dirname, '../uploads', order.screenshot_file);
      try { require('fs').unlinkSync(file); } catch(e) {}
    }
    await db.runAsync('DELETE FROM orders WHERE ref=?', [req.params.ref]);
    res.redirect('/admin?deleted=1');
  } catch(e) { res.status(500).send('Delete error: '+e.message); }
});

// ═══════════════════════════════════════════════════════════════
// HTML templates
// ═══════════════════════════════════════════════════════════════

const CSS = `*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Geist',system-ui,sans-serif;background:#f7f5f0;-webkit-font-smoothing:antialiased}
@import url('https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap');
nav{background:#0c0c0b;padding:0 24px;position:sticky;top:0;z-index:100}
.ni{max-width:1400px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;height:52px}
.nl{font-size:17px;font-weight:500;color:#f7f5f0;text-decoration:none;letter-spacing:-0.02em}
.nl em{color:#f5d060;font-style:normal}
.nav-links{display:flex;align-items:center;gap:8px}
.nav-link{font-size:13px;color:rgba(255,255,255,.5);text-decoration:none;padding:6px 12px;border-radius:6px;transition:all .15s}
.nav-link:hover,.nav-link.active{color:#fff;background:rgba(255,255,255,.08)}
.lo{font-size:13px;color:rgba(255,255,255,.5);background:none;border:1px solid rgba(255,255,255,.1);padding:6px 14px;border-radius:8px;cursor:pointer;font-family:inherit;transition:all .15s}
.lo:hover{color:#fff;border-color:rgba(255,255,255,.3)}
.main{max-width:1400px;margin:0 auto;padding:28px 24px}
.pt{font-size:22px;font-weight:500;letter-spacing:-0.02em;margin-bottom:22px}
.sg{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-bottom:24px}
.sc{background:#fff;border:1px solid #e5e1d8;border-radius:12px;padding:16px}
.sv{font-size:24px;font-weight:500;letter-spacing:-0.02em;line-height:1}
.sl{font-size:12px;color:#9ca3af;margin-top:4px}
.filters{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px}
select,input[type=text],input[type=number]{padding:9px 14px;border:1.5px solid #e5e1d8;border-radius:10px;font-family:inherit;font-size:14px;background:#fff;color:#0c0c0b;outline:none;-webkit-appearance:none}
select:focus,input:focus{border-color:#0c0c0b}
.fb,.btn{padding:9px 20px;background:#0c0c0b;color:#f7f5f0;border:none;border-radius:10px;font-family:inherit;font-size:14px;cursor:pointer;text-decoration:none;display:inline-block;transition:background .12s}
.fb:hover,.btn:hover{background:#1e1e1c}
.btn-red{background:#dc2626}.btn-red:hover{background:#b91c1c}
.btn-gold{background:#c8960c;color:#0c0c0b}.btn-gold:hover{background:#e8b020}
.tw{background:#fff;border:1px solid #e5e1d8;border-radius:14px;overflow:hidden}
table{width:100%;border-collapse:collapse}
thead{background:#f7f5f0;border-bottom:1px solid #e5e1d8}
th{padding:10px 16px;text-align:left;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.07em;color:#9ca3af}
td{padding:13px 16px;border-bottom:1px solid #f5f5f4;font-size:14px;vertical-align:middle}
tr:last-child td{border-bottom:none}
tbody tr:hover{background:#fafaf9;cursor:pointer}
.empty{text-align:center;padding:60px;color:#9ca3af}
.card{background:#fff;border:1px solid #e5e1d8;border-radius:14px;padding:22px;margin-bottom:16px}
.ch{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#9ca3af;margin-bottom:14px}
.dr{display:flex;justify-content:space-between;align-items:baseline;padding:7px 0;border-bottom:1px solid #f5f5f4;font-size:14px;gap:12px}
.dr:last-child{border-bottom:none}.dk{color:#6b7280;flex-shrink:0}.dv{font-weight:500;text-align:right;word-break:break-word}
.badge{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:500}
.ff{margin-bottom:14px}.ff label{display:block;font-size:12px;font-weight:500;color:#6b7280;margin-bottom:5px}
.ff select,.ff textarea,.ff input[type=text],.ff input[type=number]{width:100%}
.ff textarea{padding:10px 13px;border:1.5px solid #e5e1d8;border-radius:10px;font-family:inherit;font-size:14px;background:#fff;outline:none;resize:vertical;min-height:80px;-webkit-appearance:none}
.ub{width:100%;padding:13px;background:#0c0c0b;color:#f7f5f0;border:none;border-radius:10px;font-family:inherit;font-size:15px;font-weight:500;cursor:pointer}
.ub:hover{background:#1e1e1c}
.pg{display:grid;grid-template-columns:1fr 360px;gap:20px;align-items:start}
@media(max-width:800px){.pg{grid-template-columns:1fr}}
.alert{padding:12px 16px;border-radius:10px;font-size:13px;margin-bottom:16px}
.alert-green{background:#f0fdf4;border:1px solid rgba(21,128,61,.2);color:#15803d}
.price-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}`;

function navHTML(active='') {
  return `<nav><div class="ni">
    <a href="/admin" class="nl">Custom<em>Ladders</em> Admin</a>
    <div class="nav-links">
      <a href="/admin" class="nav-link${active==='orders'?' active':''}">Orders</a>
      <a href="/admin/pricing" class="nav-link${active==='pricing'?' active':''}">Pricing</a>
      <form method="POST" action="/admin/logout" style="margin:0"><button type="submit" class="lo">Sign out</button></form>
    </div>
  </div></nav>`;
}

function wrap(title, content, active='') {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>${navHTML(active)}${content}</body></html>`;
}

function loginPage(error='') {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin Login</title>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600&display=swap" rel="stylesheet">
<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:'Geist',sans-serif;background:#0c0c0b;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px}
.card{background:#f7f5f0;border-radius:20px;padding:40px;width:100%;max-width:400px;box-shadow:0 32px 80px rgba(0,0,0,.4)}
.logo{font-size:22px;font-weight:500;margin-bottom:4px;letter-spacing:-0.02em;color:#0c0c0b}.logo em{color:#c8960c;font-style:normal}
.by{font-size:12px;color:#9ca3af;margin-bottom:32px}
.field{margin-bottom:14px}.field label{display:block;font-size:12px;font-weight:500;color:#6b7280;margin-bottom:6px}
.field input{width:100%;padding:11px 14px;border:1.5px solid #e5e1d8;border-radius:10px;font-family:'Geist',sans-serif;font-size:14px;outline:none}
.field input:focus{border-color:#0c0c0b}
.btn{width:100%;padding:13px;background:#0c0c0b;color:#f7f5f0;border:none;border-radius:10px;font-family:'Geist',sans-serif;font-size:15px;font-weight:500;cursor:pointer;margin-top:8px}
.err{background:#fef2f2;border:1px solid rgba(220,38,38,.2);border-radius:8px;padding:10px 14px;font-size:13px;color:#dc2626;margin-bottom:16px}</style>
</head><body><div class="card">
<div class="logo">Custom<em>Ladders</em> Admin</div><div class="by">ABT Steel Contracting LLC</div>
${error?`<div class="err">${error}</div>`:''}
<form method="POST" action="/admin/login">
<div class="field"><label>Username</label><input type="text" name="username" required autocomplete="username"></div>
<div class="field"><label>Password</label><input type="password" name="password" required autocomplete="current-password"></div>
${process.env.TURNSTILE_SITE_KEY ? `
      <div class="cf-turnstile" data-sitekey="${process.env.TURNSTILE_SITE_KEY}" data-theme="light" style="margin-bottom:14px"></div>
      <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>` : ''}
      <button type="submit" class="btn">Sign in →</button></form></div></body></html>`;
}

function dashboardPage(orders, stats, { status, search, page, perPage, total }) {
  const totalPages = Math.ceil(total/perPage);
  const statusOpts = [['all','All orders'],...Object.entries(STATUSES).map(([k,v])=>[k,v.label])];
  const rows = orders.map(o => {
    const s = STATUSES[o.status]||{label:o.status,color:'#9ca3af'};
    return `<tr onclick="location.href='/admin/order/${o.ref}'">
      <td><code style="font-size:12px;font-family:monospace">${o.ref}</code></td>
      <td>${o.first_name} ${o.last_name}<br><span style="font-size:12px;color:#9ca3af">${o.email}</span></td>
      <td style="font-size:13px">${o.material}<br><span style="color:#9ca3af;font-size:12px">${parseFloat(o.length_m).toFixed(1)}m${o.cage?' · Cage':''}</span></td>
      <td style="font-family:monospace;font-size:13px">AED ${parseFloat(o.total_aed).toLocaleString('en-AE',{minimumFractionDigits:2})}</td>
      <td><span class="badge" style="background:${s.color}20;color:${s.color};border:1px solid ${s.color}40">${s.label}</span></td>
      <td style="color:#9ca3af;font-size:12px">${o.created_at.slice(0,10)}</td>
    </tr>`;
  }).join('');

  const content = `<div class="main">
  <div class="pt">Orders</div>
  <div class="sg">
    <div class="sc"><div class="sv">${stats.total||0}</div><div class="sl">Total orders</div></div>
    <div class="sc"><div class="sv" style="color:#3B82F6">${stats.paid||0}</div><div class="sl">Paid</div></div>
    <div class="sc"><div class="sv" style="color:#8B5CF6">${stats.active||0}</div><div class="sl">In production</div></div>
    <div class="sc"><div class="sv" style="color:#F97316">${stats.delivery||0}</div><div class="sl">Delivery</div></div>
    <div class="sc"><div class="sv" style="color:#10B981">${stats.completed||0}</div><div class="sl">Completed</div></div>
    <div class="sc"><div class="sv" style="color:#c8960c">AED ${Math.round(stats.revenue||0).toLocaleString()}</div><div class="sl">Revenue</div></div>
  </div>
  <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px">
    <div style="position:relative;display:inline-block" id="export-wrap">
      <button onclick="toggleExport()" style="display:flex;align-items:center;gap:8px;padding:9px 16px;background:#fff;border:1.5px solid #e5e1d8;border-radius:10px;font-family:inherit;font-size:14px;cursor:pointer;color:#0c0c0b" id="export-btn">
        ⬇ Export CSV <span style="font-size:10px;margin-left:2px">▾</span>
      </button>
      <div id="export-menu" style="display:none;position:absolute;top:calc(100% + 6px);left:0;background:#fff;border:1.5px solid #e5e1d8;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.1);z-index:200;min-width:200px;overflow:hidden">
        <a href="/admin/export/csv?filter=all"       onclick="closeExport()" style="display:block;padding:11px 16px;font-size:14px;color:#0c0c0b;text-decoration:none;border-bottom:1px solid #f5f5f4" onmouseover="this.style.background='#f7f5f0'" onmouseout="this.style.background='#fff'">All orders</a>
        <a href="/admin/export/csv?filter=paid"      onclick="closeExport()" style="display:block;padding:11px 16px;font-size:14px;color:#0c0c0b;text-decoration:none;border-bottom:1px solid #f5f5f4" onmouseover="this.style.background='#f7f5f0'" onmouseout="this.style.background='#fff'">Paid orders</a>
        <a href="/admin/export/csv?filter=completed" onclick="closeExport()" style="display:block;padding:11px 16px;font-size:14px;color:#0c0c0b;text-decoration:none;border-bottom:1px solid #f5f5f4" onmouseover="this.style.background='#f7f5f0'" onmouseout="this.style.background='#fff'">Completed orders</a>
        <a href="/admin/export/csv?filter=pending"   onclick="closeExport()" style="display:block;padding:11px 16px;font-size:14px;color:#0c0c0b;text-decoration:none" onmouseover="this.style.background='#f7f5f0'" onmouseout="this.style.background='#fff'">In progress</a>
      </div>
    </div>
  </div>
  <script>
  function toggleExport(){var m=document.getElementById('export-menu');m.style.display=m.style.display==='block'?'none':'block';}
  function closeExport(){document.getElementById('export-menu').style.display='none';}
  document.addEventListener('click',function(e){if(!document.getElementById('export-wrap').contains(e.target))closeExport();});
  </script>
  <form method="GET" action="/admin"><div class="filters">
    <select name="status" onchange="this.form.submit()">${statusOpts.map(([v,l])=>`<option value="${v}" ${(status||'all')===v?'selected':''}>${l}</option>`).join('')}</select>
    <input type="text" name="search" placeholder="Name, email or reference…" value="${search||''}" style="flex:1;min-width:180px">
    <button type="submit" class="fb">Search</button>
  </div></form>
  <div class="tw">${orders.length===0?'<div class="empty">No orders found</div>':`
  <table><thead><tr><th>Reference</th><th>Customer</th><th>Configuration</th><th>Total</th><th>Status</th><th>Date</th></tr></thead>
  <tbody>${rows}</tbody></table>`}</div>
  ${totalPages>1?`<div style="display:flex;gap:8px;margin-top:16px;justify-content:center">${Array.from({length:totalPages},(_,i)=>i+1).map(p=>`<a href="/admin?page=${p}${status?'&status='+status:''}${search?'&search='+search:''}" style="padding:7px 13px;border:1.5px solid ${p===page?'#0c0c0b':'#e5e1d8'};border-radius:8px;background:${p===page?'#0c0c0b':'#fff'};color:${p===page?'#fff':'#0c0c0b'};font-size:13px;text-decoration:none">${p}</a>`).join('')}</div>`:''}
  </div>`;
  return wrap('Orders — Admin', content, 'orders');
}

function orderDetailPage(order) {
  const s = STATUSES[order.status]||{label:order.status,color:'#9ca3af'};
  const cageTxt = order.cage ? `Yes — ${parseFloat(order.cage_length_m).toFixed(1)}m` : 'No';
  const delivTxt = order.include_installation ? 'Delivery + Installation' :
                   order.delivery ? `Delivery (${order.delivery_type === 'dubai_sharjah' ? 'Dubai/Sharjah' : 'Other Emirate'})` : 'Pickup';

  const screenshotHTML = order.screenshot_file
    ? `<a href="/admin/order/${order.ref}/screenshot" target="_blank" class="btn btn-gold" style="margin-top:10px;display:inline-block">⬇ Download Proof of Payment</a>`
    : order.bank_screenshot_note
    ? `<div style="font-size:13px;color:#92400e;background:#fffbeb;border:1px solid rgba(200,150,12,.2);border-radius:8px;padding:12px 14px;margin-top:10px">${order.bank_screenshot_note}</div>`
    : '';

  const content = `<div class="main"><div class="pg">
  <div>
    <div class="card"><div class="ch">Customer</div>
      <div class="dr"><span class="dk">Name</span><span class="dv">${order.first_name} ${order.last_name}</span></div>
      <div class="dr"><span class="dk">Email</span><span class="dv"><a href="mailto:${order.email}" style="color:#0c0c0b">${order.email}</a></span></div>
      <div class="dr"><span class="dk">Phone</span><span class="dv"><a href="tel:${order.phone}" style="color:#0c0c0b">${order.phone}</a></span></div>
      <div class="dr"><span class="dk">Address</span><span class="dv">${order.address}</span></div>
      ${order.notes?`<div class="dr"><span class="dk">Notes</span><span class="dv">${order.notes}</span></div>`:''}
    </div>
    <div class="card"><div class="ch">Ladder Configuration</div>
      <div class="dr"><span class="dk">Material</span><span class="dv">${order.material}</span></div>
      <div class="dr"><span class="dk">Dimensions</span><span class="dv">${parseFloat(order.length_m).toFixed(1)}m × 0.6m</span></div>
      <div class="dr"><span class="dk">Load capacity</span><span class="dv">${order.load_capacity}</span></div>
      <div class="dr"><span class="dk">Safety cage</span><span class="dv">${cageTxt}</span></div>
      <div class="dr"><span class="dk">Coating</span><span class="dv">${order.coating}</span></div>
      <div class="dr"><span class="dk">Delivery</span><span class="dv">${delivTxt}</span></div>
      ${order.coating.includes('Powder')||order.coating.includes('powder')?`<div class="dr"><span class="dk">RAL Code</span><span class="dv">${order.ral_code||'RAL 9010'}</span></div>`:''}
      ${order.load_report?'<div class="dr"><span class="dk">Load report</span><span class="dv" style="color:#15803d">✓ Included (AED 500)</span></div>':''}
    </div>
    <div class="card"><div class="ch">Payment</div>
      <div class="dr"><span class="dk">Method</span><span class="dv">${order.payment_method==='bank'?'🏦 Bank Transfer':'💳 '+(order.stripe_session_id?.startsWith('mock_')?'Mock/test':'Stripe')}</span></div>
      <div class="dr"><span class="dk">Status</span><span class="dv">${order.payment_status}</span></div>
      ${order.payment_method==='bank'&&order.bank_ref?`<div class="dr"><span class="dk">Transfer ref</span><span class="dv" style="font-family:monospace">${order.bank_ref}</span></div>`:''}
      ${order.payment_method==='bank'?screenshotHTML:''}
      ${order.stripe_pi_id?`<div class="dr"><span class="dk">Payment Intent</span><span class="dv" style="font-family:monospace;font-size:12px">${order.stripe_pi_id}</span></div>`:''}
    </div>
  </div>
  <div>
    <div class="card">
      <div class="ch">Order total</div>
      <div style="font-size:28px;font-weight:500;letter-spacing:-0.02em;font-family:'Geist Mono',monospace;margin-bottom:10px">AED ${parseFloat(order.total_aed).toLocaleString('en-AE',{minimumFractionDigits:2})}</div>
      <span class="badge" style="background:${s.color}20;color:${s.color};border:1px solid ${s.color}44">${s.label}</span>
      <div style="font-size:12px;color:#9ca3af;margin-top:12px">Created: ${order.created_at.slice(0,16).replace('T',' ')}</div>
      <div style="font-size:12px;color:#9ca3af;margin-top:4px">Updated: ${order.updated_at.slice(0,16).replace('T',' ')}</div>
      <a href="/track?ref=${order.ref}" target="_blank" style="display:inline-flex;align-items:center;gap:6px;font-size:13px;color:#3b82f6;text-decoration:none;margin-top:10px">↗ Customer tracking page</a>
    </div>
    <div class="card">
      <div class="ch">Update order status</div>
      <form method="POST" action="/admin/order/${order.ref}/status">
        <div class="ff"><label>Status</label>
          <select name="status">${Object.entries(STATUSES).map(([k,v])=>`<option value="${k}" ${order.status===k?'selected':''}>${v.label}</option>`).join('')}</select>
        </div>
        <div class="ff"><label>Message to customer <span style="font-weight:400;color:#9ca3af">(shown on tracking page)</span></label>
          <textarea name="admin_notes" placeholder="Visible to customer on tracking page…">${order.admin_notes||''}</textarea>
        </div>
        <button type="submit" class="ub">Update order</button>
      </form>

    </div>
  </div>
  </div></div>`;
  return wrap(`${order.ref} — Admin`, content, 'orders');
}

function pricingPage(P) {
  const q = new URLSearchParams(require('url').parse('?' + (require('querystring').stringify({}))).query||'');
  const saved   = false; // handled via redirect
  const content = `<div class="main">
  <div class="pt">Pricing Management</div>
  ${saved?'<div class="alert alert-green">✓ Pricing saved successfully.</div>':''}
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;align-items:start">
  <form method="POST" action="/admin/pricing">
    <div class="card"><div class="ch">Materials (AED per metre)</div>
      <div class="price-grid">
        <div class="ff"><label>Galvanized MS — ladder rate</label><input type="number" name="galv_rate" value="${P.materials.galv.rate}" step="0.5"></div>
        <div class="ff"><label>Galvanized MS — cage rate</label><input type="number" name="galv_cage" value="${P.materials.galv.cage}" step="0.5"></div>
        <div class="ff"><label>Stainless Steel SS316 — ladder rate</label><input type="number" name="ss_rate" value="${P.materials.ss.rate}" step="0.5"></div>
        <div class="ff"><label>Stainless Steel SS316 — cage rate</label><input type="number" name="ss_cage" value="${P.materials.ss.cage}" step="0.5"></div>
        <div class="ff"><label>Aluminium (LD) — ladder rate</label><input type="number" name="al_ld_rate" value="${P.materials.al_ld.rate}" step="0.5"></div>
        <div class="ff"><label>Aluminium (HD) — ladder rate</label><input type="number" name="al_hd_rate" value="${P.materials.al_hd.rate}" step="0.5"></div>
        <div class="ff"><label>Aluminium (HD) — cage rate</label><input type="number" name="al_hd_cage" value="${P.materials.al_hd.cage}" step="0.5"></div>
      </div>
    </div>
    <div class="card"><div class="ch">Coatings (AED per metre added)</div>
      <div class="price-grid">
        <div class="ff"><label>Powdercoated rate</label><input type="number" name="powder_rate" value="${P.coatings.powder.rate}" step="0.5"></div>
        <div class="ff"><label>Epoxy coated rate</label><input type="number" name="epoxy_rate" value="${P.coatings.epoxy.rate}" step="0.5"></div>
      </div>
    </div>
    <div class="card"><div class="ch">Delivery & Installation (AED flat)</div>
      <div class="price-grid">
        <div class="ff"><label>Dubai / Sharjah delivery</label><input type="number" name="delivery_dubai" value="${P.delivery.dubai_sharjah}" step="50"></div>
        <div class="ff"><label>Other emirates delivery</label><input type="number" name="delivery_other" value="${P.delivery.other_emirate}" step="50"></div>
        <div class="ff"><label>Installation (separate)</label><input type="number" name="delivery_install" value="${P.delivery.installation}" step="50"></div>
      </div>
    </div>
    <div style="display:flex;gap:10px;margin-top:4px">
      <button type="submit" class="btn" style="flex:1;padding:13px;font-size:15px">Save pricing</button>
    </div>
  </form>
  <div>
    <div class="card">
      <div class="ch">Current rates summary</div>
      ${Object.entries(P.materials).map(([k,m])=>`<div class="dr"><span class="dk">${m.name}</span><span class="dv">AED ${m.rate}/m${m.cage?` · Cage AED ${m.cage}/m`:''}</span></div>`).join('')}
      <div style="height:12px"></div>
      <div class="dr"><span class="dk">Powdercoated</span><span class="dv">+AED ${P.coatings.powder.rate}/m</span></div>
      <div class="dr"><span class="dk">Epoxy coated</span><span class="dv">+AED ${P.coatings.epoxy.rate}/m</span></div>
      <div style="height:12px"></div>
      <div class="dr"><span class="dk">Dubai/Sharjah delivery</span><span class="dv">AED ${P.delivery.dubai_sharjah}</span></div>
      <div class="dr"><span class="dk">Other emirates delivery</span><span class="dv">AED ${P.delivery.other_emirate}</span></div>
      <div class="dr"><span class="dk">Installation</span><span class="dv">AED ${P.delivery.installation}</span></div>
      <div class="dr"><span class="dk">VAT</span><span class="dv">${(P.vat_rate*100).toFixed(0)}%</span></div>
    </div>
    <div class="card">
      <div class="ch">Reset to defaults</div>
      <p style="font-size:13px;color:#6b7280;margin-bottom:14px;line-height:1.6">Resets all pricing to the built-in default values (+10% from original rates).</p>
      <form method="POST" action="/admin/pricing/reset" onsubmit="return confirm('Reset all pricing to defaults?')">
        <button type="submit" class="btn btn-red" style="width:100%;padding:11px">Reset to defaults</button>
      </form>

    </div>
  </div>
  </div></div>`;
  return wrap('Pricing — Admin', content, 'pricing');
}

module.exports = router;
