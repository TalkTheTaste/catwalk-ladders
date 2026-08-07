import { getPricing, corsJson } from '../_lib.js';

export async function onRequestGet({ env }) {
  const pricing = await getPricing(env.DB);
  return corsJson(pricing);
}
