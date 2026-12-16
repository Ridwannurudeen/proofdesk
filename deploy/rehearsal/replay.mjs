import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const read = name => readFileSync(new URL(name, import.meta.url));
const files = ["README.txt", "example.json", "rehearsal.html", "rehearsal.mjs", "replay.mjs", "report-count.rs"];
const sums = read("SHA256SUMS.txt").toString().trim().split("\n");
assert.equal(sums.length, files.length, "Unexpected file count in checksums");
for (const [i, name] of files.entries()) {
  const digest = createHash("sha256").update(read(name)).digest("hex");
  assert.equal(sums[i], digest + "  " + name, "Checksum mismatch: " + name);
}

const { checkExample, compareCounts, signedExample } = await import("./rehearsal.mjs");
const sample = JSON.parse(read("example.json").toString());
assert.equal(await checkExample(sample), true, "The example signature does not match");
assert.deepEqual(sample, signedExample, "The displayed example differs from the signed file");
const rows = compareCounts();
assert.deepEqual(rows.map(row => row.count), [0, 1, 2]);
assert.deepEqual(rows.filter(r => r.before !== r.expected).map(r => r.count), [1]);
assert.equal(rows.every(r => r.after === r.expected), true);
console.log("Synthetic report-count example. Sample signature matches the included key.");
console.log("Old revision failed:", rows[1].before);
console.log("Fixed revision passed:", rows[1].after);
console.log("3/3 expected labels, including zero and two. No Fiber or payment.");
