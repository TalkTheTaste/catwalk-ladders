require('dotenv').config();
const { verifyTransporter, sendAdminNotification, sendCustomerConfirmation } = require('./db/email');

const testOrder = {
  ref:           'CLR-TEST-001',
  first_name:    'Test',
  last_name:     'Customer',
  email:         process.env.NOTIFY_EMAIL || 'tttalkthetech@gmail.com',
  phone:         '+971501234567',
  address:       'Test Building, Dubai Marina, Dubai',
  notes:         'This is a test order — please ignore',
  material:      'Galvanized MS',
  length_m:      5.0,
  cage:          1,
  cage_length_m: 3.0,
  coating:       'Powdercoated',
  load_capacity: '200 kg',
  total_aed:     3500.00,
  status:        'payment_verified',
  created_at:    new Date().toISOString(),
};

async function run() {
  console.log('\n[TEST] ─── Resend Email Test ────────────');
  console.log('[TEST] RESEND_API_KEY:', process.env.RESEND_API_KEY ? '✓ set ('+process.env.RESEND_API_KEY.slice(0,8)+'...)' : '⚠ NOT SET');
  console.log('[TEST] EMAIL_FROM:    ', process.env.EMAIL_FROM || 'CustomLadders by ABT <orders@talkthetaste.xyz>');
  console.log('[TEST] NOTIFY_EMAIL:  ', process.env.NOTIFY_EMAIL || 'tttalkthetech@gmail.com');
  console.log('[TEST] ─────────────────────────────────\n');

  if (!process.env.RESEND_API_KEY) {
    console.error('[TEST] ✗ Set RESEND_API_KEY in your .env first');
    console.error('[TEST]   Get it free at https://resend.com/api-keys');
    process.exit(1);
  }

  const ok = await verifyTransporter();
  if (!ok) { process.exit(1); }

  console.log('[TEST] Sending admin notification...');
  await sendAdminNotification(testOrder);

  console.log('\n[TEST] Sending customer confirmation...');
  await sendCustomerConfirmation(testOrder);

  console.log('\n[TEST] ✓ Both emails sent! Check inbox at:', process.env.NOTIFY_EMAIL || 'tttalkthetech@gmail.com');
  process.exit(0);
}

run().catch(err => {
  console.error('\n[TEST] ✗ Fatal:', err.message);
  process.exit(1);
});
