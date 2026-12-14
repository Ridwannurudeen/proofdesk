// Page side of the pool fill tool: starts a fresh buyer node, opens an operator-funded
// channel to the hub, waits until it is usable, then stops the node and returns its state.
import { BuyerNode } from "/js/node.js";
import { exportState } from "/js/state-transfer.js";

let node;

window.filler = {
  async start() {
    const cfg = await (await fetch("/api/config")).json();
    node = new BuyerNode(cfg);
    const info = await node.start();
    await node.connectHub();
    return info.pubkey;
  },
  openSponsored: (ckb, slot, token) => node.openSponsored(ckb, slot, token),
  waitUsable: async (ms) => {
    const s = await node.waitUsable(ms);
    return { channels: s.channels, spendable: s.spendable.toString() };
  },
  async stopAndExport() {
    await node.stop();
    return exportState();
  },
};
