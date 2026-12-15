import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { buildKit, crc32, decodeInputBytes, encodeInputBytes, writeStoredZip } from "../../web/js/kit.js";
import { loadKey, sign } from "../../../challenges/sign.mjs";

const repo = path.resolve(import.meta.dirname, "..", "..", "..");
const pkgDir = path.join(repo, "verify-wasm", "pkg");
const haveWasm = fs.existsSync(path.join(pkgDir, "proofdesk_verify_wasm.js"));

function loadWasmFiles() {
  return {
    js: fs.readFileSync(path.join(pkgDir, "proofdesk_verify_wasm.js"), "utf8"),
    wasmBytes: new Uint8Array(fs.readFileSync(path.join(pkgDir, "proofdesk_verify_wasm_bg.wasm"))),
  };
}

function loadStock(id) {
  const challengeFile = fs.readFileSync(path.join(repo, "challenges", `${id}.json`));
  const signatureHex = fs.readFileSync(path.join(repo, "challenges", `${id}.sig`), "utf8");
  const fix = JSON.parse(fs.readFileSync(path.join(repo, "challenges", `${id}.fix.json`), "utf8"));
  return { challengeFile, signatureHex, fix };
}

function realUnzip(zipPath, outDir) {
  const tryCmd = (cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: "utf8" });
    if (r.error && r.error.code === "ENOENT") return null;
    if (r.status !== 0) {
      throw new Error(`${cmd} ${args.join(" ")} failed (exit ${r.status}): ${r.stderr || r.stdout}`);
    }
    return r.stdout;
  };
  if (tryCmd("unzip", ["-t", zipPath]) !== null) {
    tryCmd("unzip", ["-q", "-o", zipPath, "-d", outDir]);
    return "unzip";
  }
  const py = ["python3", "python"].find((bin) => tryCmd(bin, ["--version"]) !== null);
  if (py) {
    tryCmd(py, [
      "-c",
      "import sys, zipfile; zf = zipfile.ZipFile(sys.argv[1]); bad = zf.testzip(); assert bad is None, bad; zf.extractall(sys.argv[2])",
      zipPath,
      outDir,
    ]);
    return py;
  }
  throw new Error("no unzip or python available to verify zip");
}

function parseZipEntries(zipBytes) {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  let eocd = -1;
  for (let i = zipBytes.length - 22; i >= Math.max(0, zipBytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, "EOCD record present");
  const count = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const entries = [];
  let pos = cdOffset;
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(pos, true), 0x02014b50, "central directory signature");
    const method = view.getUint16(pos + 10, true);
    const cdCrc = view.getUint32(pos + 16, true);
    const cdCompSize = view.getUint32(pos + 20, true);
    const cdUncompSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = dec.decode(zipBytes.subarray(pos + 46, pos + 46 + nameLen));

    assert.equal(view.getUint32(localOffset, true), 0x04034b50, `local header for ${name}`);
    const localCrc = view.getUint32(localOffset + 14, true);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = zipBytes.subarray(dataStart, dataStart + cdCompSize);

    entries.push({ name, method, cdCrc, localCrc, cdCompSize, cdUncompSize, data });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function listFilesRecursive(dir, base = dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...listFilesRecursive(full, base));
    else out.push(path.relative(base, full).replaceAll("\\", "/"));
  }
  return out.sort();
}

test("crc32 and stored-method zip headers match Node zlib.crc32 and real unzip", () => {
  const samples = [
    { name: "empty.txt", data: new Uint8Array(0) },
    { name: "hello.txt", data: Buffer.from("hello Proofdesk\n") },
    { name: "sub/bin.dat", data: crypto.randomBytes(4096) },
  ];
  for (const s of samples) {
    assert.equal(crc32(s.data), zlib.crc32(s.data) >>> 0, `crc32 matches zlib for ${s.name}`);
  }
  const zip = writeStoredZip(samples);
  const parsed = parseZipEntries(zip);
  assert.equal(parsed.length, 3);
  for (const p of parsed) {
    assert.equal(p.method, 0, "stored method");
    const wantCrc = zlib.crc32(p.data) >>> 0;
    assert.equal(p.cdCrc, wantCrc);
    assert.equal(p.localCrc, wantCrc);
    assert.equal(p.cdCompSize, p.cdUncompSize);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-zip-unit-"));
  try {
    const zipPath = path.join(tmp, "test.zip");
    const outDir = path.join(tmp, "out");
    fs.writeFileSync(zipPath, zip);
    realUnzip(zipPath, outDir);
    assert.deepEqual(listFilesRecursive(outDir), ["empty.txt", "hello.txt", "sub/bin.dat"]);
    for (const s of samples) {
      assert.deepEqual(new Uint8Array(fs.readFileSync(path.join(outDir, s.name))), new Uint8Array(s.data));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("buildKit validates inputs and refuses mismatched or unsafe arguments", { skip: !haveWasm }, () => {
  const wasm = loadWasmFiles();
  const { challengeFile, signatureHex, fix } = loadStock("molecule-117");
  const badJson = JSON.parse(fs.readFileSync(path.join(repo, "prover", "inputs", "molecule-117.bad.json"), "utf8"));
  const goodJson = JSON.parse(fs.readFileSync(path.join(repo, "prover", "inputs", "molecule-117.good.json"), "utf8"));

  assert.throws(() => buildKit({ challengeFile, signatureHex, program: "molecule-117", inputJson: badJson, inputBytes: encodeInputBytes("molecule-117", goodJson), wasm }), /do not match/);
  assert.throws(() => buildKit({ challengeFile, signatureHex, program: "molecule-117", inputJson: badJson, wasm, challengeId: "../escape" }), /invalid challengeId/);
  assert.throws(() => buildKit({ challengeFile, signatureHex: "", program: "molecule-117", inputJson: badJson, wasm }), /signatureHex/);
  assert.throws(() => buildKit({ challengeFile, signatureHex, program: "molecule-117", inputBytes: new Uint8Array(10), wasm }), /1024/);

  // Round-trip encode/decode from inputBytes alone matches CLI shape.
  const bytesOnlyZip = buildKit({
    challengeFile,
    signatureHex,
    program: "molecule-117",
    inputBytes: encodeInputBytes("molecule-117", badJson),
    wasm,
    challengeId: "molecule-117",
    oldRev: JSON.parse(challengeFile).old_rev,
    fixedRev: fix.fixed_rev,
  });
  const entries = parseZipEntries(bytesOnlyZip);
  const inputJsonEntry = entries.find((e) => e.name === "input.json");
  assert.deepEqual(JSON.parse(Buffer.from(inputJsonEntry.data).toString("utf8")), badJson);

  // Chrono round-trip from inputBytes alone.
  const cStock = loadStock("chrono-1705");
  const cBad = JSON.parse(fs.readFileSync(path.join(repo, "prover", "inputs", "chrono-1705.bad.json"), "utf8"));
  const cDecoded = decodeInputBytes("chrono-1705", encodeInputBytes("chrono-1705", cBad));
  assert.deepEqual(cDecoded, cBad);
  assert.ok(cStock.challengeFile.length > 0);
});

for (const program of ["molecule-117", "chrono-1705"]) {
  test(`kit end-to-end (${program}): real unzip, content list, README, no secrets, and offline replay`, { skip: !haveWasm }, () => {
    const wasm = loadWasmFiles();
    const { challengeFile, signatureHex, fix } = loadStock(program);
    const challenge = JSON.parse(challengeFile.toString("utf8"));
    const badJsonText = fs.readFileSync(path.join(repo, "prover", "inputs", `${program}.bad.json`), "utf8");
    const goodJsonText = fs.readFileSync(path.join(repo, "prover", "inputs", `${program}.good.json`), "utf8");
    const badBytes = encodeInputBytes(program, JSON.parse(badJsonText));

    // Sentinel secrets that must NEVER appear anywhere in the kit.
    const fakeK = crypto.randomBytes(32).toString("hex");
    const fakePriv = crypto.randomBytes(32).toString("hex");

    const zip = buildKit({
      challengeFile,
      signatureHex,
      program,
      inputBytes: badBytes,
      wasm,
      challengeId: program,
      oldRev: challenge.old_rev,
      fixedRev: fix.fixed_rev,
    });

    const parsed = parseZipEntries(zip);
    for (const e of parsed) {
      assert.equal(e.method, 0);
      assert.equal(e.localCrc, zlib.crc32(e.data) >>> 0);
      assert.equal(e.cdCrc, e.localCrc);
    }

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `proofdesk-kit-${program}-`));
    try {
      const zipPath = path.join(tmp, `${program}-replay-kit.zip`);
      const extractDir = path.join(tmp, "kit");
      fs.writeFileSync(zipPath, zip);
      realUnzip(zipPath, extractDir);

      const expectedFiles = [
        "README.txt",
        `${program}.json`,
        `${program}.sig`,
        "input.bin",
        "input.json",
        "replay.mjs",
        "verify-wasm/package.json",
        "verify-wasm/proofdesk_verify_wasm.js",
        "verify-wasm/proofdesk_verify_wasm_bg.wasm",
      ].sort();
      assert.deepEqual(listFilesRecursive(extractDir), expectedFiles);

      // Byte-for-byte challenge and signature check.
      assert.deepEqual(fs.readFileSync(path.join(extractDir, `${program}.json`)), challengeFile);
      assert.equal(fs.readFileSync(path.join(extractDir, `${program}.sig`), "utf8"), signatureHex);
      assert.deepEqual(new Uint8Array(fs.readFileSync(path.join(extractDir, "input.bin"))), badBytes);

      // README wording checks.
      const readme = fs.readFileSync(path.join(extractDir, "README.txt"), "utf8");
      assert.match(readme, /node replay\.mjs/);
      assert.match(readme, /Node\.js 18|Node 18/);
      assert.match(readme, /re-implementation of the upstream/i);
      assert.match(readme, /not the upstream project/i);
      assert.match(readme, /What this does NOT prove/i);
      assert.match(readme, new RegExp(challenge.maintainer_pubkey));

      // No secret or key material anywhere in the kit.
      const forbidden = [fakeK, fakePriv, "proofdesk-secrets", "proofdesk-lane-b-secrets", ".k.hex", "RISC0_DEV_MODE"];
      for (const rel of expectedFiles) {
        if (rel.endsWith(".wasm")) continue;
        const text = fs.readFileSync(path.join(extractDir, rel), "utf8");
        for (const needle of forbidden) {
          assert.equal(text.includes(needle), false, `${rel} must not contain ${needle}`);
        }
      }
      assert.equal(Buffer.from(zip).includes(Buffer.from(fakeK)), false);
      assert.equal(Buffer.from(zip).includes(Buffer.from(fakePriv)), false);

      // Run node replay.mjs on the failing input (must exit 0).
      const passOut = execFileSync(process.execPath, [path.join(extractDir, "replay.mjs")], { cwd: extractDir, encoding: "utf8" });
      assert.match(passOut, new RegExp(`Maintainer pubkey:\\s+${challenge.maintainer_pubkey}`));
      assert.match(passOut, /Signature check:\s+PASS/);
      assert.match(passOut, /Old revision:\s+FAILS/);
      assert.match(passOut, /Fixed revision:\s+PASSES/);
      assert.match(passOut, /Result:\s+PASS \(old fails, fixed passes\)/);

      // Tampering the challenge file must make replay.mjs exit non-zero.
      const tamperedPath = path.join(extractDir, `${program}.json`);
      const origChallenge = fs.readFileSync(tamperedPath);
      fs.writeFileSync(tamperedPath, Buffer.from(origChallenge.toString("utf8").replace("100000000", "200000000")));
      const badSigRun = spawnSync(process.execPath, ["replay.mjs"], { cwd: extractDir, encoding: "utf8" });
      assert.notEqual(badSigRun.status, 0);
      assert.match(badSigRun.stdout, /Signature check:\s+FAIL/);
      fs.writeFileSync(tamperedPath, origChallenge);

      // Good input (where old revision passes) must exit non-zero.
      const goodZip = buildKit({
        challengeFile,
        signatureHex,
        program,
        inputJson: goodJsonText,
        wasm,
        challengeId: program,
        oldRev: challenge.old_rev,
        fixedRev: fix.fixed_rev,
      });
      const goodDir = path.join(tmp, "good-kit");
      const goodZipPath = path.join(tmp, "good.zip");
      fs.writeFileSync(goodZipPath, goodZip);
      realUnzip(goodZipPath, goodDir);
      const goodRun = spawnSync(process.execPath, ["replay.mjs"], { cwd: goodDir, encoding: "utf8" });
      assert.notEqual(goodRun.status, 0);
      assert.match(goodRun.stdout, /Old revision:\s+PASSES/);
      assert.match(goodRun.stdout, /Fixed revision:\s+PASSES/);
      assert.match(goodRun.stdout, /Result:\s+FAIL/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
}

test("kit works for a visitor challenge id signed with a visitor key", { skip: !haveWasm }, () => {
  const wasm = loadWasmFiles();
  const stock = JSON.parse(fs.readFileSync(path.join(repo, "challenges", "molecule-117.json"), "utf8"));
  const fix = JSON.parse(fs.readFileSync(path.join(repo, "challenges", "molecule-117.fix.json"), "utf8"));
  const priv = crypto.randomBytes(32).toString("hex");
  const { key, pubkey } = loadKey(priv);
  const id = "molecule-117-u0123456789abcdef";
  const visitorChallenge = {
    id,
    title: "Visitor test",
    repo: stock.repo,
    old_rev: stock.old_rev,
    rule: stock.rule,
    image_id: stock.image_id,
    price_shannons: 100000000,
    network: "testnet",
    maintainer_pubkey: pubkey,
    expires_at: "2027-01-01T00:00:00.000Z",
  };
  const challengeFile = Buffer.from(JSON.stringify(visitorChallenge, null, 2) + "\n");
  const signatureHex = sign(challengeFile, key);
  const badJson = JSON.parse(fs.readFileSync(path.join(repo, "prover", "inputs", "molecule-117.bad.json"), "utf8"));

  const zip = buildKit({
    challengeFile,
    signatureHex,
    inputBytes: encodeInputBytes("molecule-117", badJson),
    wasm,
    fixedRev: fix.fixed_rev,
  });

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-kit-visitor-"));
  try {
    const zipPath = path.join(tmp, "visitor.zip");
    const outDir = path.join(tmp, "out");
    fs.writeFileSync(zipPath, zip);
    realUnzip(zipPath, outDir);
    const out = execFileSync(process.execPath, ["replay.mjs"], { cwd: outDir, encoding: "utf8" });
    assert.match(out, new RegExp(`Challenge:\\s+${id}`));
    assert.match(out, new RegExp(`Maintainer pubkey:\\s+${pubkey}`));
    assert.match(out, /Result:\s+PASS \(old fails, fixed passes\)/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
