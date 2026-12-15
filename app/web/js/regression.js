// Standalone upstream Rust regression test generator.
// Produces a Cargo integration test that reproduces the disclosed failure directly
// against the maintainer's own crate (failing on the old revision, passing on the fixed one).
import { decodeInputBytes } from "./kit.js";

const VISITOR_ID = /^(molecule-117|chrono-1705)-u[0-9a-f]{16}$/;

const PROGRAMS = {
  "chrono-1705": {
    repo: "chronotope/chrono",
    oldRev: "3b4af71f0be876e6ed2d5c6d3559f2ffd842cd10",
    fixedRev: "2e1cd2f5fa942949a20735118379d0e48dced868",
    pr: "PR #1705",
  },
  "molecule-117": {
    repo: "nervosnetwork/molecule",
    oldRev: "90a83fc479116063311d3a5b712245b409aab70f",
    fixedRev: "e2895756b66bc4935a31a2fa13420d869cc6c511",
    pr: "PR #117",
  },
};

function resolveProgram(program) {
  if (typeof program !== "string") throw new Error("program must be a string");
  if (Object.hasOwn(PROGRAMS, program)) return { challengeId: program, baseProgram: program };
  const m = VISITOR_ID.exec(program);
  if (m) return { challengeId: program, baseProgram: m[1] };
  throw new Error(`unknown program ${JSON.stringify(program)}`);
}

function toBytes(inputBytes) {
  if (inputBytes instanceof Uint8Array) return inputBytes;
  if (inputBytes instanceof ArrayBuffer) return new Uint8Array(inputBytes);
  if (ArrayBuffer.isView(inputBytes)) {
    return new Uint8Array(inputBytes.buffer, inputBytes.byteOffset, inputBytes.byteLength);
  }
  throw new Error("inputBytes must be a Uint8Array, ArrayBuffer, or ArrayBufferView");
}

// Encode any valid UTF-8 string as an ASCII-safe Rust string literal.
export function rustStringLiteral(value) {
  let out = '"';
  for (const ch of value) {
    const cp = ch.codePointAt(0);
    if (ch === "\\") out += "\\\\";
    else if (ch === '"') out += '\\"';
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (cp < 0x20 || cp >= 0x7f) out += `\\u{${cp.toString(16)}}`;
    else out += ch;
  }
  return out + '"';
}

function formatByteSlice(bytes) {
  if (bytes.length === 0) return "&[]";
  const rows = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const chunk = [...bytes.subarray(i, i + 16)].map((b) => `0x${b.toString(16).padStart(2, "0")}`);
    rows.push(`    ${chunk.join(", ")},`);
  }
  return `&[\n${rows.join("\n")}\n]`;
}

function headerComment({ challengeId, baseProgram, info, testStem, testPath, cargoCmd }) {
  const challengeLine = challengeId === baseProgram ? challengeId : `${challengeId} (program ${baseProgram})`;
  return [
    `// Proofdesk regression test for challenge: ${challengeLine}`,
    `// Upstream repository: ${info.repo} (${info.pr})`,
    `// Old revision (expected to fail):   ${info.oldRev}`,
    `// Fixed revision (expected to pass): ${info.fixedRev}`,
    `//`,
    `// Save as ${testPath} in a checkout of ${info.repo} and run:`,
    `//   ${cargoCmd} --test ${testStem}`,
  ].join("\n");
}

function buildChronoTest({ challengeId, baseProgram, info, testStem, format, text }) {
  const header = headerComment({
    challengeId,
    baseProgram,
    info,
    testStem,
    testPath: `tests/${testStem}.rs`,
    cargoCmd: "cargo test",
  });
  return [
    header,
    "",
    "use chrono::{Datelike, NaiveDateTime};",
    "",
    `const FORMAT: &str = ${rustStringLiteral(format)};`,
    `const TEXT: &str = ${rustStringLiteral(text)};`,
    "",
    "#[test]",
    `fn ${testStem}() {`,
    "    if let Ok(parsed) = NaiveDateTime::parse_from_str(TEXT, FORMAT) {",
    "        if (0..=9999).contains(&parsed.year()) {",
    "            let formatted = parsed.format(FORMAT).to_string();",
    "            let reparsed = NaiveDateTime::parse_from_str(&formatted, FORMAT);",
    "            assert_eq!(",
    "                reparsed,",
    "                Ok(parsed),",
    '                "round-trip failed for format {FORMAT:?} and text {TEXT:?}: formatted to {formatted:?}"',
    "            );",
    "        }",
    "    }",
    "}",
    "",
  ].join("\n");
}

function buildMoleculeTest({ challengeId, baseProgram, info, testStem, buf }) {
  const header = headerComment({
    challengeId,
    baseProgram,
    info,
    testStem,
    testPath: `bindings/rust/tests/${testStem}.rs`,
    cargoCmd: "cargo test --manifest-path bindings/rust/Cargo.toml",
  });
  return [
    header,
    "",
    "use molecule::lazy_reader::Cursor;",
    "",
    `const BUF: &[u8] = ${formatByteSlice(buf)};`,
    "",
    "#[test]",
    `fn ${testStem}() {`,
    "    let cursor = Cursor::from(BUF.to_vec());",
    "    if cursor.verify_dynvec().is_ok() {",
    "        let len = cursor",
    "            .dynvec_length()",
    '            .expect("verify_dynvec accepted buffer, so dynvec_length must succeed");',
    "        for i in 0..len {",
    "            let item = cursor.dynvec_slice_by_index(i).unwrap_or_else(|e| {",
    '                panic!("item {i} cursor failed after verify_dynvec succeeded: {e:?}")',
    "            });",
    "            let end = item.offset.checked_add(item.size).unwrap_or_else(|| {",
    "                panic!(",
    '                    "item {i} cursor bounds overflowed: offset={}, size={}",',
    "                    item.offset, item.size",
    "                )",
    "            });",
    "            assert!(",
    "                end <= BUF.len(),",
    '                "item {i} lies outside buffer: bytes {}..{} past {}-byte buffer",',
    "                item.offset,",
    "                end,",
    "                BUF.len()",
    "            );",
    "        }",
    "    }",
    "}",
    "",
  ].join("\n");
}

export function regressionTest(program, inputBytes) {
  const { challengeId, baseProgram } = resolveProgram(program);
  const bytes = toBytes(inputBytes);
  const info = PROGRAMS[baseProgram];
  const testStem = `${challengeId.replaceAll("-", "_")}_regression`;
  const filename = `${testStem}.rs`;

  if (baseProgram === "chrono-1705") {
    const { format, text } = decodeInputBytes(baseProgram, bytes);
    return {
      filename,
      source: buildChronoTest({ challengeId, baseProgram, info, testStem, format, text }),
    };
  }

  decodeInputBytes(baseProgram, bytes);
  const bufLen = bytes[0] | (bytes[1] << 8);
  const buf = bytes.subarray(2, 2 + bufLen);
  return {
    filename,
    source: buildMoleculeTest({ challengeId, baseProgram, info, testStem, buf }),
  };
}
