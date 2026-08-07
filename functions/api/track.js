import { corsJson } from '../_lib.js';

const TRACKABLE = new Set([
  'payment_verified', 'in_design', 'in_fabrication', 'ready',
  'awaiting_delivery', 'awaiting_customer', 'out_for_delivery',
  'completed_delivered', 'completed_pickup', 'awaiting_bank_transfer', 'cancelled',
]);

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const ref = (url.searchParams.get('ref') || '').trim().toUpperCase();
  const email = (url.searchParams.get('email') || '').trim().toLowerCase();

  if (!ref) return corsJson({ error: 'Order reference is required.' }, 400);

  const order = await env.DB.prepare('SELECT * FROM orders WHERE ref = ?').bind(ref).first();
  if (!order) {
    return corsJson({ error: 'No order found with that reference number.' }, 404);
  }

  if (!email || order.email.toLowerCase() !== email) {
    return corsJson({ error: 'Please also enter the email address used when ordering.', require_email: true }, 403);
  }

  const canTrack = order.payment_status === 'paid' || order.payment_method === 'bank' || TRACKABLE.has(order.status);
  if (!canTrack) {
    return corsJson({ error: 'Payment has not been confirmed for this order yet.' }, 404);
  }

  return corsJson({
    ref: order.ref, first_name: order.first_name,
    material: order.material, length_m: order.length_m, cage: order.cage,
    cage_length_m: order.cage_length_m, coating: order.coating, load_capacity: order.load_capacity,
    delivery: order.delivery, delivery_type: order.delivery_type, include_installation: order.include_installation,
    total_aed: order.total_aed, status: order.status, payment_status: order.payment_status,
    payment_method: order.payment_method, created_at: order.created_at, updated_at: order.updated_at,
    message_from_abt: order.admin_notes || null,
  });
}
