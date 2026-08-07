import { requireAdmin, getPricing, savePricing } from '../_lib.js';

export async function onRequestGet({ request, env }) {
  const isAdmin = await requireAdmin(request, env);
  if (!isAdmin) return Response.redirect(new URL('/admin/login', request.url), 302);

  const P = await getPricing(env.DB);
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pricing — Admin</title>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600&display=swap" rel="stylesheet">
<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:'Geist',sans-serif;background:#f7f5f0}
nav{background:#0c0c0b;padding:0 24px}.ni{max-width:1400px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;height:52px}
.nl{font-size:17px;color:#f7f5f0;text-decoration:none}.nl em{color:#f5d060;font-style:normal}
.main{max-width:900px;margin:0 auto;padding:28px 24px}
.pt{font-size:22px;font-weight:500;margin-bottom:22px}
.card{background:#fff;border:1px solid #e5e1d8;border-radius:14px;padding:22px;margin-bottom:16px}
.ch{font-size:11px;font-weight:600;text-transform:uppercase;color:#9ca3af;margin-bottom:14px}
.pg{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.ff label{display:block;font-size:12px;color:#6b7280;margin-bottom:5px}
.ff input{width:100%;padding:10px 13px;border:1.5px solid #e5e1d8;border-radius:10px;font-size:14px}
.btn{padding:13px;background:#0c0c0b;color:#f7f5f0;border:none;border-radius:10px;font-size:15px;cursor:pointer;width:100%}</style>
</head><body>
<nav><div class="ni"><a href="/admin" class="nl">Catwalks <em>&amp; Ladders</em> Admin</a></div></nav>
<div class="main">
  <div class="pt">Pricing Management</div>
  <form method="POST" action="/admin/pricing">
    <div class="card"><div class="ch">Materials (AED/m)</div><div class="pg">
      <div class="ff"><label>Galvanized MS</label><input name="galv_rate" value="${P.materials.galv.rate}"></div>
      <div class="ff"><label>Galv MS Cage</label><input name="galv_cage" value="${P.materials.galv.cage}"></div>
      <div class="ff"><label>SS316</label><input name="ss_rate" value="${P.materials.ss.rate}"></div>
      <div class="ff"><label>SS316 Cage</label><input name="ss_cage" value="${P.materials.ss.cage}"></div>
      <div class="ff"><label>Aluminium LD</label><input name="al_ld_rate" value="${P.materials.al_ld.rate}"></div>
      <div class="ff"><label>Aluminium HD</label><input name="al_hd_rate" value="${P.materials.al_hd.rate}"></div>
    </div></div>
    <div class="card"><div class="ch">Coatings (AED/m)</div><div class="pg">
      <div class="ff"><label>Powdercoat</label><input name="powder_rate" value="${P.coatings.powder.rate}"></div>
      <div class="ff"><label>Epoxy</label><input name="epoxy_rate" value="${P.coatings.epoxy.rate}"></div>
    </div></div>
    <div class="card"><div class="ch">Delivery / Installation</div><div class="pg">
      <div class="ff"><label>Dubai/Sharjah</label><input name="delivery_dubai" value="${P.delivery.dubai_sharjah}"></div>
      <div class="ff"><label>Other emirates</label><input name="delivery_other" value="${P.delivery.other_emirate}"></div>
      <div class="ff"><label>Ladder installation</label><input name="delivery_install" value="${P.delivery.installation}"></div>
    </div></div>
    <div class="card"><div class="ch">Catwalk (AED)</div><div class="pg">
      <div class="ff"><label>GFRP /m²</label><input name="cw_gfrp" value="${P.catwalk.gfrp_rate}"></div>
      <div class="ff"><label>GI /m²</label><input name="cw_gi" value="${P.catwalk.gi_rate}"></div>
      <div class="ff"><label>Lifeline /LM</label><input name="cw_lifeline" value="${P.catwalk.lifeline_rate}"></div>
      <div class="ff"><label>Handrail /LM</label><input name="cw_handrail" value="${P.catwalk.handrail_rate}"></div>
      <div class="ff"><label>Install /m²</label><input name="cw_install" value="${P.catwalk.installation_sqm}"></div>
      <div class="ff"><label>Load report</label><input name="cw_report" value="${P.catwalk.load_report}"></div>
    </div></div>
    <button type="submit" class="btn">Save pricing</button>
  </form>
</div></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html' } });
}

export async function onRequestPost({ request, env }) {
  const isAdmin = await requireAdmin(request, env);
  if (!isAdmin) return Response.redirect(new URL('/admin/login', request.url), 302);

  const form = await request.formData();
  const n = (k, d) => parseFloat(form.get(k)) || d;
  const current = await getPricing(env.DB);

  const updated = {
    materials: {
      galv:  { ...current.materials.galv,  rate: n('galv_rate', current.materials.galv.rate),  cage: n('galv_cage', current.materials.galv.cage) },
      ss:    { ...current.materials.ss,    rate: n('ss_rate', current.materials.ss.rate),        cage: n('ss_cage', current.materials.ss.cage) },
      al_ld: { ...current.materials.al_ld, rate: n('al_ld_rate', current.materials.al_ld.rate) },
      al_hd: { ...current.materials.al_hd, rate: n('al_hd_rate', current.materials.al_hd.rate) },
    },
    coatings: {
      raw:    current.coatings.raw,
      powder: { ...current.coatings.powder, rate: n('powder_rate', current.coatings.powder.rate) },
      epoxy:  { ...current.coatings.epoxy,  rate: n('epoxy_rate', current.coatings.epoxy.rate) },
    },
    delivery: {
      dubai_sharjah: n('delivery_dubai', current.delivery.dubai_sharjah),
      other_emirate: n('delivery_other', current.delivery.other_emirate),
      installation:  n('delivery_install', current.delivery.installation),
    },
    catwalk: {
      gfrp_rate: n('cw_gfrp', current.catwalk.gfrp_rate),
      gi_rate:   n('cw_gi', current.catwalk.gi_rate),
      lifeline_rate: n('cw_lifeline', current.catwalk.lifeline_rate),
      handrail_rate: n('cw_handrail', current.catwalk.handrail_rate),
      installation_sqm: n('cw_install', current.catwalk.installation_sqm),
      load_report: n('cw_report', current.catwalk.load_report),
    },
    vat_rate: current.vat_rate,
  };

  await savePricing(env.DB, updated);
  return Response.redirect(new URL('/admin/pricing?saved=1', request.url), 302);
}
