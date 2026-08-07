require('dotenv').config();

const express    = require('express');
const session    = require('express-session');
const path       = require('path');
const helmet     = require('helmet');
const rateLimit  = require('express-rate-limit');

const app = express();

console.log('\n╔════════════════════════════════════════╗');
console.log('║     CustomLadders by ABT — Starting    ║');
console.log('╚════════════════════════════════════════╝');
console.log('[SERVER] Mode:         ', process.env.NODE_ENV || 'development');
console.log('[SERVER] Stripe:       ', process.env.USE_STRIPE === 'true' ? '✓ ENABLED' : '✗ DISABLED (mock mode)');
console.log('[SERVER] Resend key:   ', process.env.RESEND_API_KEY ? '✓ set' : '⚠ NOT SET — emails will fail');
console.log('[SERVER] Site URL:     ', process.env.SITE_URL || '(auto-detect)');
console.log('─────────────────────────────────────────\n');

// ── Security headers (helmet) ──
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc:    ["'self'"],
      scriptSrc:     ["'self'", "'unsafe-inline'", 'https://js.stripe.com', 'https://challenges.cloudflare.com', 'https://fonts.googleapis.com'],
      styleSrc:      ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc:       ["'self'", 'https://fonts.gstatic.com'],
      imgSrc:        ["'self'", 'data:', 'https://images.unsplash.com'],
      frameSrc:      ["'self'", 'https://js.stripe.com', 'https://challenges.cloudflare.com'],
      connectSrc:    ["'self'", 'https://api.stripe.com'],
      upgradeInsecureRequests: [],
    },
  },
  hsts:                    { maxAge: 31536000, includeSubDomains: true, preload: true },
  frameguard:              { action: 'deny' },
  noSniff:                 true,
  referrerPolicy:          { policy: 'strict-origin-when-cross-origin' },
  permittedCrossDomainPolicies: { permittedPolicies: 'none' },
}));

// ── Origin/Referer CSRF protection for state-changing API routes ──
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin  = req.headers.origin  || '';
  const referer = req.headers.referer || '';
  const siteUrl = process.env.SITE_URL || '';
  const allowedOrigins = [siteUrl, 'http://localhost:3000', 'http://localhost'].filter(Boolean);
  const isAllowed = allowedOrigins.some(o => origin.startsWith(o) || referer.startsWith(o));
  // In development/mock mode, allow all (no SITE_URL set)
  if (!siteUrl || process.env.USE_STRIPE !== 'true') return next();
  if (!isAllowed) {
    console.warn('[CSRF] Blocked request from origin:', origin || referer || 'unknown');
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
});

// ── Cache-Control for static assets ──
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1d',
  etag:   true,
  index:  false,  // Disable automatic index.html serving — routes handle HTML pages
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }
  },
}));
// /uploads served via /admin/uploads/:file (requires admin auth) — not public

// ── Webhook MUST come before express.json ──
app.use('/api', require('./routes/webhook'));

// ── Body parsers ──
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// ── Session (SameSite=Strict prevents CSRF for same-site requests) ──
app.use(session({
  secret:            process.env.SESSION_SECRET || 'dev-secret-change-in-production',
  resave:            false,
  saveUninitialized: false,
  cookie: {
    secure:   process.env.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'strict',
    maxAge:   8 * 60 * 60 * 1000,
  },
}));

// ── Rate limiting — general API ──
const apiLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 min
  max:      30,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: 'Too many requests. Please try again later.' },
});
app.use('/api', apiLimiter);

// ── API: block direct browser navigation (no Accept: text/html) ──
// Real fetch calls send Accept: application/json or */*, not text/html
app.use('/api', (req, res, next) => {
  const accept = req.headers.accept || '';
  // If browser navigating directly (Accept contains text/html but not application/json)
  if (accept.includes('text/html') && !accept.includes('application/json') && !accept.includes('*/*')) {
    return res.status(403).json({ error: 'API access requires application context.' });
  }
  next();
});

// ── Routes ──
app.use('/api', require('./routes/checkout'));
app.use('/api', require('./routes/track'));
app.use('/admin', require('./routes/admin'));

// ── Track page ──
app.get('/track', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'track.html'));
});

// ── Success page — gated behind valid session_id ──
app.get('/success', async (req, res) => {
  const sessionId = req.query.session_id;
  const method    = req.query.method || '';

  // L3: Gate — redirect home if no session_id
  if (!sessionId) {
    return res.redirect('/');
  }

  console.log('[SUCCESS] Hit. session_id:', sessionId, '| method:', method);
  let order = null;
  try {
    const db = require('./db/database');
    const ref = sessionId.startsWith('mock_') ? sessionId.replace('mock_','') :
                sessionId.startsWith('bank_') ? sessionId.replace('bank_','') : null;
    order = await db.getAsync(
      'SELECT * FROM orders WHERE stripe_session_id = ? OR ref = ?',
      [sessionId, ref || '']
    );
    if (order) console.log('[SUCCESS] Order found:', order.ref);
    else {
      console.warn('[SUCCESS] No order found for:', sessionId);
      return res.redirect('/');
    }
  } catch(e) {
    console.error('[SUCCESS] DB error:', e.message);
    return res.redirect('/');
  }
  res.send(successPage(order, method));
});

// ── Shared bank-details injector ──
function serveWithBankDetails(res, htmlFile) {
  const fs = require('fs');
  try {
    let html = fs.readFileSync(htmlFile, 'utf8');
    const bankScript = `<script>
window.__BANK_TITLE__ = ${JSON.stringify(process.env.BANK_ACCOUNT_TITLE || 'ABT STEEL CONTRACTING LLC')};
window.__BANK_IBAN__  = ${JSON.stringify(process.env.BANK_IBAN          || 'AE530030010393487244001')};
window.__BANK_ACCNO__ = ${JSON.stringify(process.env.BANK_ACCOUNT_NUMBER || '10393487244001')};
window.__BANK_SWIFT__ = ${JSON.stringify(process.env.BANK_BIC_SWIFT      || 'ADCBAEAAXXX')};
window.__BANK_NAME__  = ${JSON.stringify(process.env.BANK_NAME           || 'ABU DHABI COMMERCIAL BANK')};
</script>`;
    html = html.replace('</head>', bankScript + '</head>');
    res.setHeader('Content-Type', 'text/html');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(html);
  } catch(e) {
    res.status(500).send('Page error');
  }
}

// ── /ladders — configurator page (needs bank details for checkout) ──
app.get('/ladders', (req, res) => {
  serveWithBankDetails(res, path.join(__dirname, 'public', 'ladders.html'));
});

// ── /catwalks — configurator page (needs bank details for checkout) ──
app.get('/catwalks', (req, res) => {
  serveWithBankDetails(res, path.join(__dirname, 'public', 'catwalks.html'));
});

// ── Homepage — brand hub, no checkout, no bank details needed ──
app.get('/', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'homepage.html'));
});

// ── SEO ──
app.get('/robots.txt', (req, res) => {
  res.type('text/plain');
  res.send([
    'User-agent: *',
    'Disallow: /admin',
    'Disallow: /admin/',
    'Disallow: /success',
    'Disallow: /api/',
    'Disallow: /uploads/',
    '',
    'Sitemap: ' + (process.env.SITE_URL || '') + '/sitemap.xml',
  ].join('\n'));
});

app.get('/sitemap.xml', (req, res) => {
  const base = process.env.SITE_URL || 'https://catwalk-ladders.com';
  const today = new Date().toISOString().slice(0, 10);
  res.type('application/xml');
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${base}/</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>
  <url><loc>${base}/ladders</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.9</priority></url>
  <url><loc>${base}/catwalks</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.9</priority></url>
  <url><loc>${base}/track</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.5</priority></url>
</urlset>`);
});

// ── 404 & Error ──
function errorPage(code, title, message) {
  return `<!DOCTYPE html><html lang="en"><head>
  <meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${code} — CustomLadders by ABT</title>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Geist:wght@300;400;500&display=swap" rel="stylesheet">
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:'Geist',sans-serif;background:#0c0c0b;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;-webkit-font-smoothing:antialiased}
    .card{background:#f7f5f0;border-radius:24px;padding:clamp(40px,6vw,64px);max-width:480px;width:100%;text-align:center;box-shadow:0 32px 80px rgba(0,0,0,.4)}
    .code{font-family:'Instrument Serif',serif;font-size:80px;font-weight:400;color:#0c0c0b;line-height:1;letter-spacing:-0.04em;margin-bottom:8px}
    .title{font-size:20px;font-weight:500;color:#0c0c0b;margin-bottom:12px}
    .msg{font-size:14px;color:#6b7280;line-height:1.7;margin-bottom:32px}
    .btn{display:inline-block;padding:12px 28px;background:#0c0c0b;color:#f7f5f0;border-radius:10px;font-family:'Geist',sans-serif;font-size:15px;font-weight:500;text-decoration:none}
    .brand{margin-top:28px;font-size:12px;color:#9ca3af}
    .brand em{color:#c8960c;font-style:normal}
  </style>
  </head><body>
  <div class="card">
    <div class="code">${code}</div>
    <div class="title">${title}</div>
    <div class="msg">${message}</div>
    <a href="/" class="btn">← Back to home</a>
    <div class="brand">Custom<em>Ladders</em> by ABT Steel Contracting LLC</div>
  </div>
  </body></html>`;
}

app.use((req, res) => {
  res.status(404).send(errorPage(404, 'Page not found', "The page you're looking for doesn't exist. It may have been moved, or the URL might be incorrect."));
});

app.use((err, req, res, next) => {
  console.error('[SERVER] Unhandled error:', err.message);
  res.status(500).send(errorPage(500, 'Something went wrong', 'An unexpected error occurred. Please try again or contact us at contact@albesharaengineering.com'));
});

// ── Success page ──
function successPage(order, method) {
  const ref    = order.ref;
  const name   = order.first_name;
  const total  = `AED ${parseFloat(order.total_aed).toLocaleString('en-AE',{minimumFractionDigits:2})}`;
  const email  = order.email;
  const isBank = method === 'bank' || order.payment_method === 'bank';
  const heading = isBank ? 'Order submitted' : 'Order confirmed';
  const subline = isBank
    ? `Thank you, ${name}. Your order is pending bank transfer.<br>Instructions sent to <strong>${email}</strong>`
    : `Thank you, ${name}.<br>Confirmation sent to <strong>${email}</strong>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Order ${isBank?'Submitted':'Confirmed'} — CustomLadders by ABT</title>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Geist:wght@300;400;500&family=Geist+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:'Geist',sans-serif;background:#0c0c0b;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;-webkit-font-smoothing:antialiased}.card{background:#f7f5f0;border-radius:24px;padding:clamp(32px,6vw,52px);width:100%;max-width:500px;text-align:center;box-shadow:0 32px 80px rgba(0,0,0,.4)}.ring{width:60px;height:60px;border-radius:50%;background:#f0fdf4;border:2px solid rgba(21,128,61,.2);margin:0 auto 20px;display:flex;align-items:center;justify-content:center;font-size:24px;color:#15803d}h1{font-family:'Instrument Serif',serif;font-size:clamp(26px,5vw,38px);font-weight:400;letter-spacing:-0.02em;margin-bottom:8px;color:#0c0c0b}.sub{font-size:15px;color:#6b7280;margin-bottom:20px;line-height:1.6}.ref{font-family:'Geist Mono',monospace;font-size:14px;font-weight:500;background:#efece5;border:1px solid #e0ddd6;padding:10px 18px;border-radius:10px;display:inline-block;margin-bottom:8px;letter-spacing:0.05em;color:#0c0c0b}.total{font-size:13px;color:#9ca3af;margin-bottom:24px}.tl{text-align:left;border:1px solid #e0ddd6;border-radius:14px;overflow:hidden;margin-bottom:24px}.tl-r{display:flex;align-items:flex-start;gap:14px;padding:14px 16px;border-bottom:1px solid #f5f5f4;font-size:13px}.tl-r:last-child{border-bottom:none}.tl-i{width:26px;height:26px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:12px;flex-shrink:0}.tl-t{font-weight:500;font-size:14px;margin-bottom:2px;color:#0c0c0b}.tl-s{color:#6b7280;line-height:1.5}.home{display:inline-block;padding:12px 26px;background:#0c0c0b;color:#f7f5f0;border-radius:10px;text-decoration:none;font-size:15px;font-weight:500}</style>
</head><body><div class="card">
  <div class="ring">${isBank?'📋':'✓'}</div>
  <h1>${heading}</h1>
  <p class="sub">${subline}</p>
  <div class="ref">${ref}</div>
  <div class="total">Total: <strong>${total}</strong></div>
  <div class="tl">
    <div class="tl-r"><div class="tl-i" style="background:#f0fdf4;color:#15803d">✓</div><div><div class="tl-t">Order received</div><div class="tl-s">Your configuration has been submitted to our team.</div></div></div>
    <div class="tl-r"><div class="tl-i" style="background:#fffbeb">🔧</div><div><div class="tl-t">Fabrication begins</div><div class="tl-s">Your ladder enters the build queue once payment is confirmed.</div></div></div>
    <div class="tl-r"><div class="tl-i" style="background:#f5f5f4">🚚</div><div><div class="tl-t">Delivery</div><div class="tl-s">We'll contact you to arrange delivery and installation.</div></div></div>
  </div>
  <a href="/track?ref=${ref}" style="display:block;margin-bottom:12px;padding:12px 26px;background:#efece5;color:#0c0c0b;border-radius:10px;text-decoration:none;font-size:15px;font-weight:500">Track your order →</a>
  <a href="/" class="home">← Back to site</a>
</div></body></html>`;
}

// ── Start ──
const PORT = process.env.PORT || 3000;
const db   = require('./db/database');

db.ready().then(async () => {
  console.log('[DB] ✓ Database ready');
  const { verifyTransporter } = require('./db/email');
  await verifyTransporter();
  app.listen(PORT, () => {
    console.log(`\n[SERVER] ✓ Running at http://localhost:${PORT}`);
    console.log(`[SERVER] Admin: http://localhost:${PORT}/admin`);
    console.log('[SERVER] Ready to receive orders.\n');
  });
}).catch(err => {
  console.error('[DB] ✗ Failed to initialize database:', err.message);
  process.exit(1);
});
