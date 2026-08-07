// ── PRICING MODULE ──────────────────────────────────────────────
// Single source of truth for all pricing.
// Rates can be overridden via admin panel (stored in pricing.json).
// All prices in AED. +10% applied from original rates.

const fs   = require('fs');
const path = require('path');

const PRICING_FILE = path.join(__dirname, 'pricing.json');

const DEFAULTS = {
  materials: {
    galv:  { name: 'Galvanized MS',        rate: 578, cage: 468, load: '200 kg' },
    ss:    { name: 'Stainless Steel SS316', rate: 770, cage: 743, load: '200 kg' },
    al_ld: { name: 'Aluminium (LD)',        rate: 413, cage: null, load: '120 kg' },
    al_hd: { name: 'Aluminium (HD)',        rate: 660, cage: 468, load: '200 kg' },
  },
  coatings: {
    raw:    { name: 'Raw – no finish',  rate: 0   },
    powder: { name: 'Powdercoated',     rate: 138 },
    epoxy:  { name: 'Epoxy coated',     rate: 121 },
  },
  delivery: {
    dubai_sharjah: 400,
    other_emirate: 700,
    installation:  1000, // ladder installation (flat rate)
  },
  catwalk: {
    gfrp_rate:        1600, // AED per sqm, incl. base install
    gi_rate:          1450, // AED per sqm, incl. base install
    lifeline_rate:    200,  // AED per linear metre
    handrail_rate:    400,  // AED per linear metre
    installation_sqm: 120,  // AED per sqm — separate installation add-on
    load_report:      500,  // AED flat
  },
  vat_rate: 0.05,
};

function load() {
  try {
    if (fs.existsSync(PRICING_FILE)) {
      const saved = JSON.parse(fs.readFileSync(PRICING_FILE, 'utf8'));
      // Deep merge: saved values override defaults
      return {
        materials: { ...DEFAULTS.materials, ...saved.materials },
        coatings:  { ...DEFAULTS.coatings,  ...saved.coatings  },
        delivery:  { ...DEFAULTS.delivery,  ...saved.delivery  },
        catwalk:   { ...DEFAULTS.catwalk,   ...saved.catwalk   },
        vat_rate:  saved.vat_rate ?? DEFAULTS.vat_rate,
      };
    }
  } catch(e) { console.error('[PRICING] Load error:', e.message); }
  return DEFAULTS;
}

function save(pricing) {
  fs.writeFileSync(PRICING_FILE, JSON.stringify(pricing, null, 2));
}

function get() { return load(); }

module.exports = { get, save, DEFAULTS };
