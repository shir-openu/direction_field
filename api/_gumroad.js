// Payment through Gumroad. It is the merchant of record: the legal seller, who takes the
// payment, handles VAT and sends the receipt.
//
// The buyer pays on Gumroad's page, is shown a licence key there (and gets it by mail), and
// pastes it into our page. Gumroad says whether the key is real and not refunded; what the key
// has been used for is written down on our side (api/_tickets.js), so that a key is used up by
// a solution and never by a failure. Until 2026-12-28 Gumroad's own counter of uses did that:
//   https://github.com/shir-openu/direction_field/blob/89d64475acd18cb070bd83da961d9a7255c895bf/api/_gumroad.js
//
//   GUMROAD_PRODUCT_ID    the product. Checking a key needs nothing else: no token.
//   GUMROAD_PRODUCT_URL   where the buyer pays (api/create-checkout.js)
//   GUMROAD_ACCESS_TOKEN  of the seller's account; only for the number of sales below

const API = process.env.GUMROAD_API || 'https://api.gumroad.com/v2';     // another address only in the tests

export function gumroadConfigured() {
  return Boolean(process.env.GUMROAD_PRODUCT_ID);
}

// How many were sold, as Gumroad counts them, for the owner (api/spending.js): somebody who paid
// and whose key was never used on our page shows up only here. null when it cannot be asked.
export async function gumroadSales() {
  const token = process.env.GUMROAD_ACCESS_TOKEN;
  if (!token || !gumroadConfigured()) return null;
  try {
    const r = await fetch(`${API}/products/${encodeURIComponent(process.env.GUMROAD_PRODUCT_ID)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(6000) });
    const n = (await r.json())?.product?.sales_count;
    if (Number.isInteger(n)) return n;
    console.error('Gumroad gives no number of sales:', r.status);
  } catch (e) { console.error('Gumroad gives no number of sales:', e?.name); }
  return null;
}

export async function gumroadVerifyLicence(licenceKey) {
  let r;
  try {
    r = await fetch(`${API}/licenses/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ product_id: process.env.GUMROAD_PRODUCT_ID, license_key: licenceKey, increment_uses_count: 'false' }).toString(),
      signal: AbortSignal.timeout(15000),
    });
  } catch { return { ok: false, status: 599, refunded: false }; }     // no answer
  const body = await r.json().catch(() => null);
  const purchase = body?.purchase || {};
  return {
    ok: r.ok && body?.success === true,
    status: r.status,
    refunded: Boolean(purchase.refunded || purchase.chargebacked || purchase.disputed && !purchase.dispute_won),
  };
}
