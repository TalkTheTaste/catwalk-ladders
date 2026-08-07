// ── SHARED HELPERS (Cloudflare Pages Functions) ──────────────────

export const PRICING_DEFAULTS = {
  materials: {
    galv:  { name: 'Galvanized MS',         rate: 578, cage: 468, load: '200 kg' },
    ss:    { name: 'Stainless Steel SS316', rate: 770, cage: 743, load: '200 kg' },
    al_ld: { name: 'Aluminium (LD)',        rate: 413, cage: null, load: '120 kg' },
    al_hd: { name: 'Aluminium (HD)',        rate: 660, cage: 468, load: '200 kg' },
  },
  coatings: {
    raw:    { name: 'Raw – no finish', rate: 0 },
    powder: { name: 'Powdercoated',    rate: 138 },
    epoxy:  { name: 'Epoxy coated',    rate: 121 },
  },
  delivery: { dubai_sharjah: 400, other_emirate: 700, installation: 1000 },
  catwalk: {
    gfrp_rate: 1600, gi_rate: 1450,
    lifeline_rate: 200, handrail_rate: 400,
    installation_sqm: 120, load_report: 500,
  },
  vat_rate: 0.05,
};

export async function getPricing(db) {
  try {
    const row = await db.prepare('SELECT data FROM pricing WHERE id = 1').first();
    if (row) return { ...PRICING_DEFAULTS, ...JSON.parse(row.data) };
  } catch (e) { /* table may not exist yet */ }
  return PRICING_DEFAULTS;
}

export async function savePricing(db, pricing) {
  await db.prepare(
    'INSERT INTO pricing (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = ?'
  ).bind(JSON.stringify(pricing), JSON.stringify(pricing)).run();
}

// ── Sanitization ──
export function sanitize(val, maxLen = 200) {
  if (typeof val !== 'string') return '';
  return val.replace(/<[^>]*>/g, '').replace(/[<>'"`;]/g, '').trim().slice(0, maxLen);
}
export function sanitizeEmail(val) {
  const s = sanitize(val, 254);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : '';
}

// ── Order ref generator ──
export function genRef(prefix = 'CLR') {
  const t = Date.now().toString(36).toUpperCase();
  const r = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `${prefix}-${t}-${r}`;
}

// ── Admin session — signed cookie via HMAC (Web Crypto), no server-side session store ──
async function hmacKey(secret) {
  return crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']
  );
}

export async function createAdminToken(secret) {
  const payload = JSON.stringify({ admin: true, ts: Date.now() });
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(sig)));
  const payloadB64 = btoa(payload);
  return `${payloadB64}.${sigB64}`;
}

export async function verifyAdminToken(token, secret) {
  if (!token || !token.includes('.')) return false;
  const [payloadB64, sigB64] = token.split('.');
  try {
    const payload = atob(payloadB64);
    const key = await hmacKey(secret);
    const sig = Uint8Array.from(atob(sigB64), c => c.charCodeAt(0));
    const valid = await crypto.subtle.verify('HMAC', key, sig, new TextEncoder().encode(payload));
    if (!valid) return false;
    const data = JSON.parse(payload);
    // 8 hour expiry
    if (Date.now() - data.ts > 8 * 60 * 60 * 1000) return false;
    return data.admin === true;
  } catch (e) { return false; }
}

export function getCookie(request, name) {
  const cookie = request.headers.get('Cookie') || '';
  const match = cookie.match(new RegExp(`${name}=([^;]+)`));
  return match ? match[1] : null;
}

export async function requireAdmin(request, env) {
  const token = getCookie(request, 'admin_session');
  return verifyAdminToken(token, env.SESSION_SECRET || 'dev-secret-change-me');
}

// ── Email via Resend HTTP API (fetch-based, Workers-compatible) ──
export async function sendEmail(env, { to, subject, html }) {
  if (!env.RESEND_API_KEY) { console.log('[EMAIL] Skipped — no RESEND_API_KEY'); return; }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM || 'Catwalks & Ladders <orders@catwalk-ladders.com>',
      to: [to],
      subject,
      html,
    }),
  });
  if (!res.ok) console.error('[EMAIL] Failed:', await res.text());
}

// ── WhatsApp via CallMeBot (fetch-based) ──
export async function sendWhatsApp(env, message) {
  const phone = env.CALLMEBOT_PHONE;
  const key   = env.CALLMEBOT_KEY;
  if (!phone || !key) return;
  const url = `https://api.callmebot.com/whatsapp.php?phone=${phone}&text=${encodeURIComponent(message)}&apikey=${key}`;
  try { await fetch(url); } catch (e) { console.error('[WHATSAPP] Failed:', e.message); }
}

export function corsJson(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
