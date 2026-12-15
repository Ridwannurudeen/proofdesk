// Offline replay kit builder (no external dependencies).
// Packs a stored-method ZIP containing the signed challenge, revealed input in both
// JSON and 1024-byte binary forms, the verify-wasm package, README.txt, and replay.mjs.
import { download } from "./util.js";

const INPUT_LEN = 1024;
const KNOWN_FIXED_REVS = {
  "molecule-117": "e2895756b66bc4935a31a2fa13420d869cc6c511",
  "chrono-1705": "2e1cd2f5fa942949a20735118379d0e48dced868",
};
const VISITOR_ID = /^(molecule-117|chrono-1705)-u[0-9a-f]{16}$/;
const SAFE_ID = /^[a-zA-Z0-9._-]+$/;

const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder("utf-8", { fatal: true });

// Precompute IEEE 802.3 CRC-32 table (polynomial 0xEDB88320).
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toBytes(value, label) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === "string") return utf8Enc.encode(value);
  throw new Error(`${label} must be a Uint8Array, ArrayBuffer, or string`);
}

function programOf(id) {
  if (id === "molecule-117" || id === "chrono-1705") return id;
  const m = VISITOR_ID.exec(id ?? "");
  return m ? m[1] : null;
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function normalizeInputJson(program, raw) {
  const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error("inputJson must be a JSON object");
  }
  if (program === "chrono-1705") {
    if (typeof obj.format !== "string" || typeof obj.text !== "string") {
      throw new Error('chrono-1705 inputJson must have string "format" and "text" fields');
    }
    return { format: obj.format, text: obj.text };
  }
  if (program === "molecule-117") {
    if (typeof obj.buffer_hex !== "string") {
      throw new Error('molecule-117 inputJson must have a string "buffer_hex" field');
    }
    return { buffer_hex: obj.buffer_hex };
  }
  throw new Error(`unknown program ${program}`);
}

export function encodeInputBytes(program, inputObj) {
  const out = new Uint8Array(INPUT_LEN);
  if (program === "chrono-1705") {
    const f = utf8Enc.encode(inputObj.format);
    const s = utf8Enc.encode(inputObj.text);
    if (f.length === 0 || f.includes(0) || s.includes(0) || f.length + s.length + 2 > INPUT_LEN) {
      throw new Error("chrono-1705 input does not fit the 1024-byte layout");
    }
    out.set(f, 0);
    out.set(s, f.length + 1);
    return out;
  }
  if (program === "molecule-117") {
    const clean = inputObj.buffer_hex.replace(/\s+/g, "");
    if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
      throw new Error("molecule-117 buffer_hex is not valid hex");
    }
    const byteLen = clean.length / 2;
    if (byteLen + 2 > INPUT_LEN) {
      throw new Error("molecule-117 buffer exceeds 1022 bytes");
    }
    out[0] = byteLen & 0xff;
    out[1] = (byteLen >> 8) & 0xff;
    for (let i = 0; i < byteLen; i++) {
      out[2 + i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
  throw new Error(`unknown program ${program}`);
}

export function decodeInputBytes(program, bytes) {
  if (bytes.length !== INPUT_LEN) {
    throw new Error(`inputBytes must be ${INPUT_LEN} bytes, got ${bytes.length}`);
  }
  if (program === "chrono-1705") {
    const fEnd = bytes.indexOf(0);
    if (fEnd <= 0) throw new Error("invalid chrono-1705 input: missing format");
    const sRel = bytes.subarray(fEnd + 1).indexOf(0);
    if (sRel < 0) throw new Error("invalid chrono-1705 input: missing text terminator");
    const sEnd = fEnd + 1 + sRel;
    for (let i = sEnd; i < bytes.length; i++) {
      if (bytes[i] !== 0) throw new Error("invalid chrono-1705 input: non-zero padding");
    }
    return {
      format: utf8Dec.decode(bytes.subarray(0, fEnd)),
      text: utf8Dec.decode(bytes.subarray(fEnd + 1, sEnd)),
    };
  }
  if (program === "molecule-117") {
    const len = bytes[0] | (bytes[1] << 8);
    if (2 + len > bytes.length) throw new Error("invalid molecule-117 input: length exceeds buffer");
    for (let i = 2 + len; i < bytes.length; i++) {
      if (bytes[i] !== 0) throw new Error("invalid molecule-117 input: non-zero padding");
    }
    const rawHex = [...bytes.subarray(2, 2 + len)].map((b) => b.toString(16).padStart(2, "0")).join("");
    return { buffer_hex: rawHex.replace(/(.{8})(?=.)/g, "$1 ") };
  }
  throw new Error(`unknown program ${program}`);
}

function dosTimestamp(date) {
  const y = Math.max(1980, date.getUTCFullYear());
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  const hh = date.getUTCHours();
  const mm = date.getUTCMinutes();
  const ss = Math.floor(date.getUTCSeconds() / 2);
  return {
    dosDate: (((y - 1980) << 9) | (m << 5) | d) & 0xffff,
    dosTime: ((hh << 11) | (mm << 5) | ss) & 0xffff,
  };
}

// Stored-method (method 0) ZIP archive writer.
export function writeStoredZip(entries, { mtime = new Date(Date.UTC(2026, 11, 15, 0, 0, 0)) } = {}) {
  const { dosDate, dosTime } = dosTimestamp(mtime);
  const seen = new Set();
  const prepared = entries.map((entry) => {
    const name = String(entry.name ?? "");
    if (!name || name.startsWith("/") || name.includes("\\") || name.split("/").some((s) => !s || s === "." || s === "..")) {
      throw new Error(`invalid zip entry path: ${JSON.stringify(name)}`);
    }
    if (seen.has(name)) throw new Error(`duplicate zip entry: ${name}`);
    seen.add(name);
    const nameBytes = utf8Enc.encode(name);
    const data = toBytes(entry.data, `zip entry ${name}`);
    const crc = crc32(data);
    return { nameBytes, data, crc };
  });

  let localTotal = 0;
  let cdTotal = 0;
  for (const p of prepared) {
    localTotal += 30 + p.nameBytes.length + p.data.length;
    cdTotal += 46 + p.nameBytes.length;
  }
  const out = new Uint8Array(localTotal + cdTotal + 22);
  const view = new DataView(out.buffer);
  const offsets = [];
  let pos = 0;

  // Local file headers + file payloads.
  for (const p of prepared) {
    offsets.push(pos);
    view.setUint32(pos, 0x04034b50, true);
    view.setUint16(pos + 4, 20, true); // version needed: 2.0
    view.setUint16(pos + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(pos + 8, 0, true); // method 0 (stored)
    view.setUint16(pos + 10, dosTime, true);
    view.setUint16(pos + 12, dosDate, true);
    view.setUint32(pos + 14, p.crc, true);
    view.setUint32(pos + 18, p.data.length, true);
    view.setUint32(pos + 22, p.data.length, true);
    view.setUint16(pos + 26, p.nameBytes.length, true);
    view.setUint16(pos + 28, 0, true); // extra field length
    out.set(p.nameBytes, pos + 30);
    pos += 30 + p.nameBytes.length;
    out.set(p.data, pos);
    pos += p.data.length;
  }

  // Central directory records.
  const cdOffset = pos;
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    view.setUint32(pos, 0x02014b50, true);
    view.setUint16(pos + 4, 0x0314, true); // version made by: Unix, 2.0
    view.setUint16(pos + 6, 20, true); // version needed: 2.0
    view.setUint16(pos + 8, 0x0800, true); // UTF-8 filename flag
    view.setUint16(pos + 10, 0, true); // method 0 (stored)
    view.setUint16(pos + 12, dosTime, true);
    view.setUint16(pos + 14, dosDate, true);
    view.setUint32(pos + 16, p.crc, true);
    view.setUint32(pos + 20, p.data.length, true);
    view.setUint32(pos + 24, p.data.length, true);
    view.setUint16(pos + 28, p.nameBytes.length, true);
    view.setUint16(pos + 30, 0, true); // extra length
    view.setUint16(pos + 32, 0, true); // comment length
    view.setUint16(pos + 34, 0, true); // disk number start
    view.setUint16(pos + 36, 0, true); // internal attrs
    view.setUint32(pos + 38, 0o100644 << 16, true); // external attrs: regular file
    view.setUint32(pos + 42, offsets[i], true);
    out.set(p.nameBytes, pos + 46);
    pos += 46 + p.nameBytes.length;
  }

  // End of central directory record.
  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 4, 0, true);
  view.setUint16(pos + 6, 0, true);
  view.setUint16(pos + 8, prepared.length, true);
  view.setUint16(pos + 10, prepared.length, true);
  view.setUint32(pos + 12, cdTotal, true);
  view.setUint32(pos + 16, cdOffset, true);
  view.setUint16(pos + 20, 0, true);
  return out;
}

function buildReadme({ challengeId, program, repo, oldRev, fixedRev, maintainerPubkey }) {
  return [
    `Proofdesk Offline Replay Kit: ${challengeId}`,
    `==================================================`,
    ``,
    `What this is`,
    `------------`,
    `This archive is the offline replay kit for Proofdesk challenge "${challengeId}"`,
    `(program "${program}", repository ${repo}).`,
    `It lets you re-run the disclosed failing input on any machine with Node.js 18`,
    `or newer, with no network access and no account.`,
    ``,
    `Exact commands`,
    `--------------`,
    `1. Extract this zip archive into an empty folder and change into it:`,
    `     unzip ${challengeId}-replay-kit.zip -d replay-kit`,
    `     cd replay-kit`,
    `2. Run the replay script with Node 18+:`,
    `     node replay.mjs`,
    ``,
    `What replay.mjs checks:`,
    `- Verifies the signature in ${challengeId}.sig over the exact bytes of`,
    `  ${challengeId}.json against the maintainer_pubkey inside the challenge file`,
    `  (${maintainerPubkey}), and prints that key so you can compare it with yours.`,
    `- Encodes input.json via the WASM encode_input() function and checks that it`,
    `  matches input.bin byte for byte.`,
    `- Replays input.bin against the old revision (${oldRev}) and expects the`,
    `  rule to fail.`,
    `- Replays input.bin against the fixed revision (${fixedRev}) and expects the`,
    `  rule to pass.`,
    `- Exits 0 only if every check passes and the outcome is "old fails, fixed passes".`,
    ``,
    `What this proves`,
    `----------------`,
    `- The challenge file ${challengeId}.json is unmodified since it was signed by`,
    `  the maintainer public key ${maintainerPubkey}.`,
    `- The JSON input in input.json and the 1024-byte binary in input.bin represent`,
    `  the exact same test case.`,
    `- Under Proofdesk's WebAssembly verifier (verify-wasm), that input breaks the`,
    `  rule on the old revision and satisfies the rule on the fixed revision.`,
    ``,
    `What this does NOT prove`,
    `------------------------`,
    `- The rule code inside verify-wasm is our re-implementation of the upstream`,
    `  rule (from Proofdesk's prover/core Rust crate), NOT the upstream project's`,
    `  own test suite or binary. To test the upstream project directly, run the`,
    `  input from input.json or input.bin against a checkout of ${repo}`,
    `  at ${oldRev} and ${fixedRev}.`,
    `- This kit does not include the RISC Zero receipt or re-verify the`,
    `  zero-knowledge proof that linked the sealed report to the payment.`,
    `- A valid signature on ${challengeId}.json only shows it was signed by the`,
    `  public key named inside the file. Compare the printed maintainer_pubkey`,
    `  with your own maintainer key.`,
    `- This kit contains the plaintext report. It excludes the payment preimage and maintainer private key.`,
    ``,
    `Files in this archive`,
    `---------------------`,
    `- README.txt                      This guide`,
    `- ${challengeId}.json             Signed challenge file (byte for byte)`,
    `- ${challengeId}.sig              Maintainer signature over the challenge file`,
    `- input.json                      Revealed input in CLI JSON shape`,
    `- input.bin                       Revealed 1024-byte padded input`,
    `- replay.mjs                      Offline Node 18+ verification and replay script`,
    `- verify-wasm/package.json        ESM package manifest for Node`,
    `- verify-wasm/proofdesk_verify_wasm.js       WASM bindings`,
    `- verify-wasm/proofdesk_verify_wasm_bg.wasm  Compiled verifier module`,
    ``,
  ].join("\n");
}

function buildReplayScript({ challengeId, program, oldRev, fixedRev }) {
  return `// Offline Proofdesk replay script. Requires Node.js 18 or newer; no network needed.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const CHALLENGE_ID = ${JSON.stringify(challengeId)};
const PROGRAM = ${JSON.stringify(program)};
const OLD_REV = ${JSON.stringify(oldRev)};
const FIXED_REV = ${JSON.stringify(fixedRev)};

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmDir = path.join(here, "verify-wasm");

const mod = await import(pathToFileURL(path.join(wasmDir, "proofdesk_verify_wasm.js")).href);
mod.initSync({ module: readFileSync(path.join(wasmDir, "proofdesk_verify_wasm_bg.wasm")) });

const challengeBytes = readFileSync(path.join(here, \`\${CHALLENGE_ID}.json\`));
const challenge = JSON.parse(challengeBytes.toString("utf8"));
const signatureHex = readFileSync(path.join(here, \`\${CHALLENGE_ID}.sig\`), "utf8").trim();
const inputJsonText = readFileSync(path.join(here, "input.json"), "utf8");
const inputBin = readFileSync(path.join(here, "input.bin"));

const pubkeyHex = String(challenge.maintainer_pubkey ?? "").trim().replace(/^0x/, "");

console.log(\`Challenge:         \${challenge.id} (program \${PROGRAM})\`);
console.log(\`Old revision:      \${OLD_REV}\`);
console.log(\`Fixed revision:    \${FIXED_REV}\`);
console.log(\`Maintainer pubkey: \${pubkeyHex} (compare this with your own key)\`);

let failed = false;

let sigOk = false;
try {
  sigOk = mod.verify_challenge_signature(challengeBytes, signatureHex, pubkeyHex) === true;
} catch (err) {
  console.log(\`Signature check:   FAIL (\${err.message})\`);
  failed = true;
}
if (!failed) {
  console.log(\`Signature check:   \${sigOk ? "PASS (signature matches maintainer_pubkey)" : "FAIL (signature does not match maintainer_pubkey)"}\`);
  if (!sigOk) failed = true;
}

let inputOk = false;
try {
  const encoded = mod.encode_input(PROGRAM, inputJsonText);
  inputOk = inputBin.length === 1024 && Buffer.from(encoded).equals(inputBin);
  console.log(\`Input check:       \${inputOk ? "PASS (input.json encodes to input.bin)" : "FAIL (input.json does not match input.bin)"}\`);
} catch (err) {
  console.log(\`Input check:       FAIL (\${err.message})\`);
}
if (!inputOk) failed = true;

let oldResult;
try {
  oldResult = JSON.parse(mod.replay(challenge.id, inputBin, "old"));
  console.log(\`Old revision:      \${oldResult.verdict.toUpperCase()} - \${oldResult.detail}\`);
} catch (err) {
  console.log(\`Old revision:      ERROR - \${err.message}\`);
  failed = true;
}

let fixedResult;
try {
  fixedResult = JSON.parse(mod.replay(challenge.id, inputBin, "fixed"));
  console.log(\`Fixed revision:    \${fixedResult.verdict.toUpperCase()} - \${fixedResult.detail}\`);
} catch (err) {
  console.log(\`Fixed revision:    ERROR - \${err.message}\`);
  failed = true;
}

const verdictOk = oldResult?.verdict === "fails" && fixedResult?.verdict === "passes";
if (!verdictOk) {
  console.log(\`Result:            FAIL (expected old=fails, fixed=passes; got old=\${oldResult?.verdict ?? "error"}, fixed=\${fixedResult?.verdict ?? "error"})\`);
  failed = true;
} else if (!failed) {
  console.log("Result:            PASS (old fails, fixed passes)");
} else {
  console.log("Result:            FAIL (pre-check failed)");
}

process.exitCode = failed ? 1 : 0;
`;
}

export function buildKit({ challengeFile, signatureHex, program, inputJson, inputBytes, wasm, challengeId, oldRev, fixedRev }) {
  if (challengeFile == null) throw new Error("challengeFile is required");
  if (signatureHex == null || (typeof signatureHex === "string" && !signatureHex.trim())) {
    throw new Error("signatureHex is required");
  }
  if (!wasm || wasm.js == null || wasm.wasmBytes == null) {
    throw new Error("wasm: { js, wasmBytes } is required");
  }

  const challengeBytes = toBytes(challengeFile, "challengeFile");
  const challenge = JSON.parse(utf8Dec.decode(challengeBytes));

  const resolvedId = String(challengeId ?? challenge.id ?? "");
  if (!SAFE_ID.test(resolvedId)) {
    throw new Error(`invalid challengeId: ${JSON.stringify(resolvedId)}`);
  }
  if (challenge.id && challenge.id !== resolvedId) {
    throw new Error(`challengeId ${resolvedId} does not match challenge file id ${challenge.id}`);
  }

  const resolvedProgram = program ?? programOf(resolvedId);
  if (resolvedProgram !== "molecule-117" && resolvedProgram !== "chrono-1705") {
    throw new Error(`unknown program ${JSON.stringify(resolvedProgram)}`);
  }
  const expectedProgram = programOf(resolvedId);
  if (expectedProgram && expectedProgram !== resolvedProgram) {
    throw new Error(`program ${resolvedProgram} does not match challengeId ${resolvedId}`);
  }

  const resolvedOldRev = String(oldRev ?? challenge.old_rev ?? "");
  if (!resolvedOldRev) throw new Error("oldRev is required");
  const resolvedFixedRev = String(fixedRev ?? KNOWN_FIXED_REVS[resolvedProgram] ?? "");
  if (!resolvedFixedRev) throw new Error("fixedRev is required");

  const sigBytes = toBytes(signatureHex, "signatureHex");

  let resolvedInputBytes;
  let resolvedInputObj;
  if (inputBytes != null && inputJson != null) {
    resolvedInputBytes = toBytes(inputBytes, "inputBytes");
    if (resolvedInputBytes.length !== INPUT_LEN) {
      throw new Error(`inputBytes must be ${INPUT_LEN} bytes, got ${resolvedInputBytes.length}`);
    }
    resolvedInputObj = normalizeInputJson(resolvedProgram, inputJson);
    const encoded = encodeInputBytes(resolvedProgram, resolvedInputObj);
    if (!bytesEqual(encoded, resolvedInputBytes)) {
      throw new Error("inputJson and inputBytes do not match");
    }
  } else if (inputBytes != null) {
    resolvedInputBytes = toBytes(inputBytes, "inputBytes");
    resolvedInputObj = decodeInputBytes(resolvedProgram, resolvedInputBytes);
  } else if (inputJson != null) {
    resolvedInputObj = normalizeInputJson(resolvedProgram, inputJson);
    resolvedInputBytes = encodeInputBytes(resolvedProgram, resolvedInputObj);
  } else {
    throw new Error("either inputBytes or inputJson is required");
  }

  const inputJsonText = JSON.stringify(resolvedInputObj, null, 2) + "\n";
  const wasmJsBytes = toBytes(wasm.js, "wasm.js");
  const wasmBinBytes = toBytes(wasm.wasmBytes, "wasm.wasmBytes");
  const wasmPkgJson = JSON.stringify(
    {
      name: "proofdesk-verify-wasm",
      version: "0.1.0",
      type: "module",
      module: "proofdesk_verify_wasm.js",
    },
    null,
    2,
  ) + "\n";

  const readme = buildReadme({
    challengeId: resolvedId,
    program: resolvedProgram,
    repo: challenge.repo ?? "(unknown)",
    oldRev: resolvedOldRev,
    fixedRev: resolvedFixedRev,
    maintainerPubkey: challenge.maintainer_pubkey ?? "(missing)",
  });

  const replayScript = buildReplayScript({
    challengeId: resolvedId,
    program: resolvedProgram,
    oldRev: resolvedOldRev,
    fixedRev: resolvedFixedRev,
  });

  return writeStoredZip([
    { name: "README.txt", data: readme },
    { name: `${resolvedId}.json`, data: challengeBytes },
    { name: `${resolvedId}.sig`, data: sigBytes },
    { name: "input.json", data: inputJsonText },
    { name: "input.bin", data: resolvedInputBytes },
    { name: "replay.mjs", data: replayScript },
    { name: "verify-wasm/package.json", data: wasmPkgJson },
    { name: "verify-wasm/proofdesk_verify_wasm.js", data: wasmJsBytes },
    { name: "verify-wasm/proofdesk_verify_wasm_bg.wasm", data: wasmBinBytes },
  ]);
}

// Browser convenience wrapper: fetches the two verify-wasm package files from the same
// origin and triggers a download of the built zip.
export async function downloadKit({ challengeFile, signatureHex, program, inputJson, inputBytes, wasmEntry, challengeId, oldRev, fixedRev, filename, onError }) {
  try {
    if (!wasmEntry) throw new Error("the proof verifier is not available on this server");
    const jsUrl = new URL(wasmEntry, location.href);
    const wasmUrl = new URL("proofdesk_verify_wasm_bg.wasm", jsUrl);
    const [jsRes, wasmRes] = await Promise.all([fetch(jsUrl), fetch(wasmUrl)]);
    if (!jsRes.ok) throw new Error(`could not load ${jsUrl.pathname}: HTTP ${jsRes.status}`);
    if (!wasmRes.ok) throw new Error(`could not load ${wasmUrl.pathname}: HTTP ${wasmRes.status}`);
    const [js, wasmBytes] = await Promise.all([jsRes.text(), wasmRes.arrayBuffer().then((b) => new Uint8Array(b))]);
    const zip = buildKit({ challengeFile, signatureHex, program, inputJson, inputBytes, wasm: { js, wasmBytes }, challengeId, oldRev, fixedRev });
    download(filename ?? `${challengeId ?? "proofdesk"}-replay-kit.zip`, zip, "application/zip");
  } catch (err) {
    if (onError) onError(err);
    else throw err;
  }
}
