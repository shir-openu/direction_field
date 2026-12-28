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

const API = process.env.GUMROAD_API || 'https://api.gumroad.com/v2';     // another address only in the tests

export function gumroadConfigured() {
  return Boolean(process.env.GUMROAD_PRODUCT_ID);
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
