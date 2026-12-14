#!/usr/bin/env node
// The prover worker. See prover/worker/README.md.
//   node prover/worker/worker.mjs          poll forever, one job at a time
//   node prover/worker/worker.mjs --once   take at most one job, then exit (0 idle/done, 1 failed)
import { loadConfig, loop, pollOnce } from "./lib.mjs";

const cfg = await loadConfig();
console.log(`proofdesk worker: server ${cfg.serverUrl}, mode ${cfg.mode}, CLI ${cfg.bin}, node ${cfg.fiberRpc}, k in ${cfg.secretsDir}`);
if (process.argv.includes("--once")) {
  const r = await pollOnce(cfg);
  console.log(r);
  process.exitCode = r === "failed" ? 1 : 0;
} else {
  await loop(cfg);
}
