// ── ORDER STATUSES ──────────────────────────────────────────────
// Single source of truth — imported everywhere

const STATUSES = {
  awaiting_payment:     { label: 'Awaiting Payment',        color: '#F59E0B', icon: '⏳', customer: false },
  payment_verified:     { label: 'Order Placed',            color: '#3B82F6', icon: '✅', customer: true  },
  in_design:            { label: 'In Design',               color: '#8B5CF6', icon: '📐', customer: true  },
  in_fabrication:       { label: 'In Fabrication',          color: '#7C3AED', icon: '🔧', customer: true  },
  ready:                { label: 'Ready',                    color: '#059669', icon: '✔️', customer: true  },
  awaiting_delivery:    { label: 'Awaiting Delivery',       color: '#F97316', icon: '📦', customer: true  },
  awaiting_customer:    { label: 'Awaiting Customer Input', color: '#EF4444', icon: '💬', customer: true  },
  out_for_delivery:     { label: 'Out for Delivery',        color: '#0EA5E9', icon: '🚚', customer: true  },
  completed_delivered:  { label: 'Delivered & Completed',   color: '#10B981', icon: '🎉', customer: true  },
  completed_pickup:     { label: 'Picked Up by Customer',   color: '#10B981', icon: '🤝', customer: true  },
  cancelled:            { label: 'Cancelled',               color: '#DC2626', icon: '✕',  customer: true  },
};

// For backwards compat with old status values still in DB
const LEGACY_MAP = {
  in_production:    'in_fabrication',
};

function normalizeStatus(s) {
  return LEGACY_MAP[s] || s;
}

module.exports = { STATUSES, normalizeStatus };
