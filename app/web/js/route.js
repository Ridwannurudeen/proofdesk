// What to tell a visitor when the hub cannot carry the price to the researcher. `route` is
// the server's /api/health answer: {can_carry: true|false|null, reason}. Null means "fine,
// or could not be asked" (the payment itself then decides); a message means paying from
// this page would fail, so the button stays off.
import { shannonsToCkb } from "./util.js";

export function routeReason(route, price) {
  if (!route || route.can_carry !== false) return null;
  if (route.reason === "liquidity") {
    return `The Proofdesk hub cannot carry ${shannonsToCkb(price)} CKB to the researcher right now. There is too little balance on the route. No money moves. Try again later, or pay from your own node.`;
  }
  return "There is no payment route through the Proofdesk hub right now. No money moves. Try again later, or pay from your own node.";
}
