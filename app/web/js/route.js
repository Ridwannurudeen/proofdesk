// What to tell a visitor when the hub cannot carry the price to the researcher. `route` is
// the server's /api/health answer: {can_carry: true|false|null, reason}. Null means "fine,
// or could not be asked" (the payment itself then decides); a message means paying from
// this page would fail, so the button stays off.
import { shannonsToCkb } from "./util.js";

export function routeReason(route, price) {
  if (!route || route.can_carry !== false) return null;
  if (route.reason === "liquidity") {
    return `The Proofdesk hub cannot carry ${shannonsToCkb(price)} CKB to the researcher right now. Every sale moves the hub's money to the researcher's side of their channel, and earlier sales have used it up. No money moves, and the operator's health check reports this. Try again later, or pay from your own node.`;
  }
  return "The Proofdesk hub cannot reach the researcher right now. No money moves. Try again later, or pay from your own node.";
}
