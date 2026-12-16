// Fixed synthetic QA example. Only a public key and signature are bundled.
// The development signing key was not retained.
const qaFixture = {
  "format": "proofdesk.public-qa.inventory-export.v1",
  "rule": "Keep one row per item and depot.",
  "rows": [
    {
      "item": "KIT-042",
      "depot": "North",
      "units": 14
    },
    {
      "item": "KIT-042",
      "depot": "South",
      "units": 9
    },
    {
      "item": "TAG-007",
      "depot": "North",
      "units": 5
    }
  ],
  "controlItem": "TAG-007",
  "expected": {
    "rowCount": 3,
    "unitTotal": 28,
    "controlUnits": 5
  }
};
const sampleKey = {"kty":"OKP","crv":"Ed25519","x":"upZwES6M9b6PJPZgWwJq7C9lLrWq7jJuQ0SreJmcQ3M"};
const sampleSignature = "Zfmb69+9GGOT9t9KSVXXoRfarzAnqtHLEgdB91SKiX5C4udVBRomCYlJTRgZt+LgN+ClrQ2/AaZbpbXAFFsyDw==";

export function publicReleaseFixture() {
  return structuredClone(qaFixture);
}

export async function verifyReleaseFixture() {
  const key = await crypto.subtle.importKey("jwk", sampleKey, "Ed25519", false, ["verify"]);
  const bytes = new TextEncoder().encode(JSON.stringify(qaFixture));
  const signature = Uint8Array.from(atob(sampleSignature), c => c.charCodeAt(0));
  return crypto.subtle.verify("Ed25519", key, signature, bytes);
}

// Two harmless, deliberately small export routines for this fixed public example.
// Nothing is uploaded or taken from an actual stock ledger.
function originalExport(rows) {
  const items = new Set();
  return rows.filter(row => {
    if (items.has(row.item)) return false;
    items.add(row.item);
    return true;
  });
}
function revisedExport(rows) {
  return rows.map(({ item, depot, units }) => ({ item, depot, units }));
}
function summarize(rows) {
  return {
    rowCount: rows.length,
    unitTotal: rows.reduce((total, row) => total + row.units, 0),
    controlUnits: rows.filter(row => row.item === qaFixture.controlItem)
      .reduce((total, row) => total + row.units, 0),
  };
}
export function compareReleaseExports() {
  const originalRows = originalExport(qaFixture.rows);
  const original = summarize(originalRows);
  const omitted = qaFixture.rows.filter(row => !originalRows.includes(row))
    .map(({ depot, units }) => ({ depot, units }));
  const revised = summarize(revisedExport(qaFixture.rows));
  const controls = [
    ["rowCount", "Depot rows", "rows"],
    ["unitTotal", "Units exported", "units"],
    ["controlUnits", "Unaffected item", "units"],
  ].map(([id, label, unit]) => ({
    id, label, unit, expected: qaFixture.expected[id],
    original: original[id], revised: revised[id],
  }));
  return {
    controls,
    omitted,
    originalMatches: controls.filter(row => row.original === row.expected).length,
    revisedMatches: controls.filter(row => row.revised === row.expected).length,
    originalMissing: qaFixture.expected.unitTotal - original.unitTotal,
  };
}
