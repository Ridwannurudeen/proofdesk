# Runs the pdcore tests (both rules and the report lock) on Windows with Smart App Control on.
#
# Smart App Control blocks every executable and DLL compiled on this machine: build scripts,
# proc macros and native test binaries. pdcore needs no proc macros, so this script
#  - compiles the tests to wasm32-wasip1 and runs them in Node's WASI (Node is signed),
#  - replaces the only two build scripts in pdcore's tree (generic-array, num-traits) with the
#    cfg flags they would emit on rustc >= 1.80, using patched copies under the target dir,
#  - uses the gnu rustc (it has a mingw linker, there is no MSVC here) with the msvc cargo and
#    the msvc rust-lld (the gnu toolchain's cargo and rust-lld are blocked).
# Needs: rustup toolchains 1.96.0-x86_64-pc-windows-gnu and -msvc, target wasm32-wasip1 for gnu,
# Node 20+, and the crates already in ~/.cargo/registry (cargo fetch).
$ErrorActionPreference = "Stop"
$prover = Split-Path -Parent $PSScriptRoot
$tc = "$env:USERPROFILE\.rustup\toolchains"
$target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { "$env:USERPROFILE\proofdesk-target-win" }
$work = Join-Path $target "win-shim"
New-Item -ItemType Directory -Force $work | Out-Null

$cargo = "$tc\1.96.0-x86_64-pc-windows-msvc\bin\cargo.exe"
& $cargo fetch --manifest-path "$prover\Cargo.toml" | Out-Null
$reg = Get-ChildItem "$env:USERPROFILE\.cargo\registry\src" -Directory | Select-Object -First 1
foreach ($c in "generic-array-0.14.9", "num-traits-0.2.19") {
  $dst = Join-Path $work $c
  if (-not (Test-Path $dst)) {
    Copy-Item -Recurse (Join-Path $reg.FullName $c) $dst
    Remove-Item "$dst\build.rs"
    $t = [IO.File]::ReadAllText("$dst\Cargo.toml")
    $t = $t -replace 'build = "build.rs"', 'build = false'
    $t = [regex]::Replace($t, '(?s)\[build-dependencies\.[^\]]+\][^\[]*', '')
    [IO.File]::WriteAllText("$dst\Cargo.toml", $t)
  }
}
$runner = Join-Path $work "wasi-run.mjs"
@'
import { readFile } from "node:fs/promises";
import { WASI } from "node:wasi";
const [file, ...args] = process.argv.slice(2);
const wasi = new WASI({ version: "preview1", args: [file, ...args], env: {}, preopens: {}, returnOnExit: true });
const inst = await WebAssembly.instantiate(await WebAssembly.compile(await readFile(file)), wasi.getImportObject());
process.exitCode = wasi.start(inst);
'@ | Set-Content -Encoding ascii $runner
$w = $work -replace '\\', '/'
@"
[patch.crates-io]
generic-array = { path = "$w/generic-array-0.14.9" }
num-traits = { path = "$w/num-traits-0.2.19" }

[target.wasm32-wasip1]
runner = ["node", "$w/wasi-run.mjs"]
linker = "$($tc -replace '\\', '/')/1.96.0-x86_64-pc-windows-msvc/lib/rustlib/x86_64-pc-windows-msvc/bin/rust-lld.exe"
"@ | Set-Content -Encoding ascii (Join-Path $work "config.toml")

$env:RUSTC = "$tc\1.96.0-x86_64-pc-windows-gnu\bin\rustc.exe"
$env:CARGO_TARGET_DIR = $target
$env:RUSTFLAGS = "--cfg relaxed_coherence --cfg ga_is_deprecated --cfg has_total_cmp"
Push-Location $prover
# The patch rewrites Cargo.lock; keep the committed one.
$lock = Get-Content -Raw -Encoding utf8 "$prover\Cargo.lock"
try {
  & $cargo --config (Join-Path $work "config.toml") test -p pdcore --features chrono-fixed,molecule-fixed `
    --target wasm32-wasip1 --lib --tests
  $code = $LASTEXITCODE
} finally {
  [IO.File]::WriteAllText("$prover\Cargo.lock", $lock)
  Pop-Location
}
exit $code
