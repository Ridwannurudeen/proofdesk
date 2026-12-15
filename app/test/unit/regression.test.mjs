import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { encodeInputBytes } from "../../web/js/kit.js";
import { regressionTest, rustStringLiteral } from "../../web/js/regression.js";

const repo = path.resolve(import.meta.dirname, "..", "..", "..");

function loadBadInput(program) {
  const obj = JSON.parse(fs.readFileSync(path.join(repo, "prover", "inputs", `${program}.bad.json`), "utf8"));
  return { obj, bytes: encodeInputBytes(program, obj) };
}

test("chrono-1705: returns expected shape, upstream header, and embedded input", () => {
  const challenge = JSON.parse(fs.readFileSync(path.join(repo, "challenges", "chrono-1705.json"), "utf8"));
  const fix = JSON.parse(fs.readFileSync(path.join(repo, "challenges", "chrono-1705.fix.json"), "utf8"));
  const { obj, bytes } = loadBadInput("chrono-1705");

  const out = regressionTest("chrono-1705", bytes);
  assert.equal(out.filename, "chrono_1705_regression.rs");
  assert.equal(typeof out.source, "string");
  assert.match(out.source, /chrono-1705/);
  assert.match(out.source, /chronotope\/chrono/);
  assert.ok(out.source.includes(challenge.old_rev));
  assert.ok(out.source.includes(fix.fixed_rev));
  assert.match(out.source, /use chrono::\{Datelike, NaiveDateTime\};/);
  assert.ok(out.source.includes(`const FORMAT: &str = "${obj.format}";`));
  assert.ok(out.source.includes(`const TEXT: &str = "${obj.text}";`));
  assert.match(out.source, /#\[test\]\s*fn chrono_1705_regression\(\)/);
  assert.equal(out.source.includes("pdcore"), false);
});

test("molecule-117: returns expected shape, upstream header, and embedded bytes", () => {
  const challenge = JSON.parse(fs.readFileSync(path.join(repo, "challenges", "molecule-117.json"), "utf8"));
  const fix = JSON.parse(fs.readFileSync(path.join(repo, "challenges", "molecule-117.fix.json"), "utf8"));
  const { bytes } = loadBadInput("molecule-117");

  const out = regressionTest("molecule-117", bytes);
  assert.equal(out.filename, "molecule_117_regression.rs");
  assert.match(out.source, /molecule-117/);
  assert.match(out.source, /nervosnetwork\/molecule/);
  assert.ok(out.source.includes(challenge.old_rev));
  assert.ok(out.source.includes(fix.fixed_rev));
  assert.match(out.source, /use molecule::lazy_reader::Cursor;/);
  assert.match(out.source, /0x10, 0x00, 0x00, 0x00, 0x0c, 0x00, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,/);
  assert.match(out.source, /#\[test\]\s*fn molecule_117_regression\(\)/);
  assert.equal(out.source.includes("pdcore"), false);

  // Empty buffer and ArrayBuffer input both work.
  const emptyBytes = encodeInputBytes("molecule-117", { buffer_hex: "" });
  const emptyOut = regressionTest("molecule-117", emptyBytes.buffer);
  assert.match(emptyOut.source, /const BUF: &\[u8\] = &\[\];/);
});

test("visitor challenge ids produce valid Rust test identifiers and reference base program revisions", () => {
  const cBytes = loadBadInput("chrono-1705").bytes;
  const cOut = regressionTest("chrono-1705-u0123456789abcdef", cBytes);
  assert.equal(cOut.filename, "chrono_1705_u0123456789abcdef_regression.rs");
  assert.match(cOut.source, /chrono-1705-u0123456789abcdef \(program chrono-1705\)/);
  assert.match(cOut.source, /fn chrono_1705_u0123456789abcdef_regression\(\)/);

  const mBytes = loadBadInput("molecule-117").bytes;
  const mOut = regressionTest("molecule-117-ufedcba9876543210", mBytes);
  assert.equal(mOut.filename, "molecule_117_ufedcba9876543210_regression.rs");
  assert.match(mOut.source, /molecule-117-ufedcba9876543210 \(program molecule-117\)/);
  assert.match(mOut.source, /fn molecule_117_ufedcba9876543210_regression\(\)/);
});

test("chrono-1705: escapes quotes, backslashes, control chars, braces, and non-ASCII text cleanly", () => {
  const tricky = [
    {
      format: '%Y "%m" \\ %d\n\t',
      text: '2025 "06" \\ 03\r\n\x01\x1f\x7f {parsed} // */',
    },
    {
      format: "%Y-%m-%d café 🦀",
      text: "2025-06-03 café 🦀",
    },
  ];
  for (const input of tricky) {
    const bytes = encodeInputBytes("chrono-1705", input);
    const { source } = regressionTest("chrono-1705", bytes);
    // Generated source stays pure printable ASCII + newlines.
    assert.match(source, /^[\x20-\x7e\n]+$/);
    assert.ok(source.includes(`const FORMAT: &str = ${rustStringLiteral(input.format)};`));
    assert.ok(source.includes(`const TEXT: &str = ${rustStringLiteral(input.text)};`));
  }
  assert.equal(rustStringLiteral('a"b\\c\n\r\t\x01\x7fé🦀'), '"a\\"b\\\\c\\n\\r\\t\\u{1}\\u{7f}\\u{e9}\\u{1f980}"');
});

test("refuses unknown programs and malformed inputBytes", () => {
  const validChrono = loadBadInput("chrono-1705").bytes;
  for (const badProg of ["unknown", "chrono", "molecule", "../chrono-1705", "chrono-1705-u123", "", null, undefined, 42]) {
    assert.throws(() => regressionTest(badProg, validChrono), /unknown program|program must be a string/);
  }
  assert.throws(() => regressionTest("chrono-1705", "not-bytes"), /Uint8Array/);
  assert.throws(() => regressionTest("chrono-1705", new Uint8Array(10)), /1024/);

  const badUtf8 = new Uint8Array(1024);
  badUtf8[0] = 0xff;
  badUtf8[1] = 0x00;
  assert.throws(() => regressionTest("chrono-1705", badUtf8));

  const badMolLen = new Uint8Array(1024);
  badMolLen[0] = 0xff;
  badMolLen[1] = 0x0f;
  assert.throws(() => regressionTest("molecule-117", badMolLen), /length exceeds/);
});
