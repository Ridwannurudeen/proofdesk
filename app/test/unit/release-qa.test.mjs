import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { publicReleaseFixture, verifyReleaseFixture, compareReleaseExports } from "../../web/js/release-qa.js";

test("the public inventory fixture has a genuine signature and a precise release-check delta", async () => {
  assert.equal(await verifyReleaseFixture(), true);
  const result = compareReleaseExports();
  assert.equal(result.originalMissing, 9);
  assert.equal(result.originalMatches, 1);
  assert.equal(result.revisedMatches, 3);
  assert.deepEqual(result.controls.map(c => [c.id, c.expected, c.original, c.revised]), [
    ["rowCount", 3, 2, 3],
    ["unitTotal", 28, 19, 28],
    ["controlUnits", 5, 5, 5],
  ]);
  const publicCopy = publicReleaseFixture();
  assert.equal(publicCopy.rows.filter(row => row.item === "KIT-042").length, 2);
  assert.equal(new Set(publicCopy.rows.filter(row => row.item === "KIT-042").map(row => row.depot)).size, 2);
  publicCopy.rows[0].units = 15;
  assert.equal(compareReleaseExports().originalMissing, 9);
});

test("changing one public sample count invalidates the signed fixture", async () => {
  const source = await readFile(new URL("../../web/js/release-qa.js", import.meta.url), "utf8");
  const changed = source.replace('"units": 14', '"units": 15');
  assert.notEqual(changed, source);
  const mod = await import("data:text/javascript;base64," + Buffer.from(changed).toString("base64"));
  assert.equal(await mod.verifyReleaseFixture(), false);
});
