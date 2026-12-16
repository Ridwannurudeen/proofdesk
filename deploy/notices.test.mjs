// Compare notice identifiers with lockfiles; do not build or load any dependency.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const doc = read("THIRD-PARTY-NOTICES.md");
function rows(start, end) {
  const section = doc.split(start)[1]?.split(end)[0];
  assert(section, "No notice section " + start);
  return section.split(/\r?\n/).filter(line => line.startsWith("| " + String.fromCharCode(96)))
    .map(line => line.split("|").slice(1, -1).map(cell => cell.trim()));
}
const label = cell => cell.split(String.fromCharCode(96))[1];

test("all non-development npm path, version and licence triples match the inventory", () => {
  const { packages } = JSON.parse(read("app/package-lock.json"));
  const declared = rows("## npm runtime packages", "## Browser assets");
  const inventory = new Map(declared.map(([name, version, licence]) => [label(name), [version, licence]]));
  assert.equal(inventory.size, declared.length);
  for (const [file, info] of Object.entries(packages)) {
    if (!file || info.dev) continue;
    const name = file.replace(/^node_modules\//, "");
    assert.deepEqual(inventory.get(name), [info.version, info.license], name);
    inventory.delete(name);
  }
  assert.deepEqual([...inventory.keys()], ["typescript/vendor/vscode-jsonrpc"]);
});

test("Rust inventory matches every external lock entry, including distinct Git revisions", () => {
  const locked = new Set();
  for (const path of [
    "prover/Cargo.lock", "prover/methods/guests/chrono/Cargo.lock",
    "prover/methods/guests/molecule/Cargo.lock", "verify-wasm/Cargo.lock",
  ]) {
    for (const block of read(path).split("[[package]]").slice(1)) {
      const field = key => block.match(new RegExp("^" + key + ' = "([^"]+)"', "m"))?.[1];
      const source = field("source");
      if (!source) continue;
      const suffix = source.startsWith("git+") ? "#" + source.split("#").at(-1) : "";
      locked.add(field("name") + " " + field("version") + suffix);
    }
  }
  const inventory = rows("## Rust packages", "## Additional notices").map(([cell]) => {
    const revision = cell.match(/\/tree\/([a-f0-9]{40})\)/)?.[1];
    return label(cell) + (revision ? "#" + revision : "");
  });
  assert.equal(inventory.length, locked.size);
  assert.deepEqual(new Set(inventory), locked);
  assert(doc.includes("lockfiles name " + locked.size + " external packages"));
});

test("the visible browser inventory has no duplicate or unlabelled rows", () => {
  const crates = rows("### Embedded Fiber WASM evidence", "### Rust standard library");
  assert(doc.includes("following " + crates.length + " Cargo package/version pairs"));
  assert.equal(new Set(crates.map(row => label(row[0]))).size, crates.length);
  for (const [name, licence, holder, files] of crates) {
    assert(licence && !/unknown|unverified/i.test(licence), name);
    assert(holder && files, name);
  }
});
