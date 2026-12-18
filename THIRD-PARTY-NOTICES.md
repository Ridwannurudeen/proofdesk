# Third-party notices and credits

## Copyleft and other licence terms

[Proofdesk's MIT licence](LICENSE) covers Proofdesk's own work. The components below retain their own licences. The build scopes in the Rust inventory distinguish target dependencies, build inputs, and packages found only in lockfiles.

- **LGPL-3.0-only in the optional CUDA prover graph.** `malachite`, `malachite-base`, `malachite-float`, `malachite-nz` and `malachite-q`, all 0.4.22. The LGPL's combined-work conditions apply where the library is included in a distributed binary, including provisions for using a modified version of the library. See [LGPL-3.0-only](#lgpl-30-only).
- **MPL-2.0.** The default and CUDA provers select `option-ext` 0.2.0. `fastrlp` 0.3.1 and 0.4.0 appear in the lockfiles only for the builds audited here. The MPL's source-availability terms apply to covered files when distributed. See [MPL-2.0](#mpl-20).
- **Licence alternatives.** `r-efi` 5.3.0 and 7.2.0 also offer LGPL-2.1-or-later alongside MIT and Apache-2.0. `type-fest` 4.6.0 declares MIT or CC0-1.0 in npm metadata. The inventory preserves the available alternatives.
- **Copyleft material in dependency source archives.** `circom-witnesscalc` 0.2.1 includes GPLv3 test fixtures. `petgraph` 0.7.1 includes CC BY-SA 4.0 artwork. `liblzma-sys` 0.4.11 includes an 0BSD library alongside helper files with GPL and LGPL terms. See the [separate notices and file paths](#additional-notices-inside-rust-packages).
- **Additional terms.** `encoding_rs` 0.8.44 also carries BSD-3-Clause terms, and `unicode-ident` 1.0.27 also carries Unicode-3.0 terms. The inventory identifies the [Unicode-3.0 packages](#unicode-30-packages), [LLVM-exception alternatives](#apache-20-with-llvm-exception-or-apache-20-or-mit-packages), [Zlib packages](#zlib-packages), and other licence combinations by name and version. `ar_archive_writer` 0.5.5 declares Apache-2.0 with the LLVM exception, and `ryu` 1.0.23 offers the Boost Software License as an alternative to Apache-2.0.

Package-level copyright lines accompany the shared licence texts. Contact email addresses are omitted. Consult the indicated local sources for the original notices.

## Upstream challenge credits

These are public historical bugs, reported and fixed by their maintainers and contributors. Proofdesk reproduces them only as demonstration challenges. Proofdesk is not affiliated with or endorsed by those projects. The revisions come from their public repositories.

| Upstream | Old revision | Fixed revision | Licence at both revisions |
| --- | --- | --- | --- |
| [Molecule](https://github.com/nervosnetwork/molecule), lazy reader / `BytesVec` | `90a83fc479116063311d3a5b712245b409aab70f` | `e2895756b66bc4935a31a2fa13420d869cc6c511` | MIT. The root `LICENSE` at each revision prints `Copyright (c) <year> <copyright holders>`. The Rust binding's `bindings/rust/Cargo.toml` credits Nervos Core Dev and identifies version 0.9.2. |
| [Chrono](https://github.com/chronotope/chrono), date/time formatting | `3b4af71f0be876e6ed2d5c6d3559f2ffd842cd10` | `2e1cd2f5fa942949a20735118379d0e48dced868` | MIT OR Apache-2.0. Both `LICENSE.txt` copies say `Copyright (c) 2014--2025, Kang Seonghoon and contributors.` Their MIT text also credits Kang Seonghoon in 2014. Both manifests identify version 0.4.41. |

The old and fixed pins come from [the Molecule challenge](challenges/molecule-117.json) and [fix](challenges/molecule-117.fix.json), and [the Chrono challenge](challenges/chrono-1705.json) and [fix](challenges/chrono-1705.fix.json). The licence checks used the matching revisions in `~/.cargo/git/checkouts/`.

Thanks to Nervos and the Fiber contributors for the payment network and to the RISC Zero contributors for the proof system. The [build specification](docs/SPEC.md) also credits Fiber's pay-to-unlock tutorials, ZKCP, PCP and zkPoEX as prior work.

## External infrastructure

- **Fiber native node, `fnn` v0.10.1.** Proofdesk uses the Testnet release from [Nervos Fiber](https://github.com/nervosnetwork/fiber) for the operator and researcher nodes. The binary is used by the deployment and is not redistributed in the repository. The [upstream v0.10.1 licence](https://github.com/nervosnetwork/fiber/blob/v0.10.1/LICENSE) is MIT, Copyright (c) 2024-2026 Nervos Foundation. This identifies the tagged source, not a byte-for-byte review of the deployed binary. See the [deployment guide](deploy/README.md).
- **CKB testnet.** The Nervos CKB test network is the chain used by the Fiber demo. It is an external network, so there is no CKB node version, package licence or copyright line for the network connection itself. CKB libraries in Proofdesk's dependency set have their own entries. See the [protocol walkthrough](docs/how-it-works.md).
- **RISC Zero tooling.** The [prover guide](prover/README.md) describes the external `r0vm` executable for CPU proving through IPC and RISC Zero's guest Docker image for reproducible builds. The Rust inventory covers the locked crates. Exact distribution notices for separately installed tooling and the guest build image are unverified here.

## npm runtime packages

Each row identifies a path under `app/node_modules/` and the files at that path. The versions and licence identifiers come from [the npm lockfile](app/package-lock.json), checked against installed manifests where present. Paths with a nested `node_modules/` identify separate copies. The table covers every non-dev lock entry, including 20 platform-optional TypeScript packages. It also lists `vscode-jsonrpc` from its manifest in the TypeScript package's vendor directory.

| Installed path | Version | Licence | Copyright line or status | Local evidence |
| --- | --- | --- | --- | --- |
| `@adraffy/ens-normalize` | 1.11.1 | MIT | Copyright (c) 2021 Andrew Raffensperger | `LICENSE` |
| `@ckb-ccc/ccc` | 1.3.9 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/core` | 1.25.0 | MIT | Unverified | `package.json` |
| `@ckb-ccc/did-ckb` | 0.2.18 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/eip6963` | 1.1.18 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/joy-id` | 1.2.9 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/molecule` | 0.2.1 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/nip07` | 1.1.18 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/okx` | 1.2.9 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/rei` | 1.1.18 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/shell` | 1.4.1 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/spore` | 1.6.18 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/ssri` | 0.4.8 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/type-id` | 0.1.18 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/udt` | 0.2.18 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/uni-sat` | 1.2.9 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/utxo-global` | 1.2.9 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ckb-ccc/xverse` | 1.2.9 | MIT | Unverified | `package.json`, [source](https://github.com/ckb-devrel/ccc) |
| `@ipld/dag-cbor` | 11.0.0 | Apache-2.0 OR MIT | Unverified | `package.json`, [source](https://github.com/ipld/js-dag-cbor) |
| `@joyid/ckb` | 1.1.4 | MIT | Copyright (c) 2024 Nervina Labs | `LICENSE` |
| `@joyid/common` | 0.2.2 | MIT | Copyright (c) 2024 Nervina Labs | `LICENSE` |
| `@nervosnetwork/ckb-sdk-utils` | 0.109.5 | MIT | Copyright (c) 2019 - 2022 Nervos Foundation | `LICENSE` |
| `@nervosnetwork/ckb-sdk-utils/node_modules/tslib` | 2.3.1 | 0BSD | Copyright (c) Microsoft Corporation. | `CopyrightNotice.txt`, `LICENSE.txt` |
| `@nervosnetwork/ckb-types` | 0.109.5 | MIT | Copyright (c) 2019 - 2022 Nervos Foundation | `LICENSE` |
| `@nervosnetwork/fiber-js` | 0.10.1 | MIT | Copyright (c) 2024-2026 Nervos Foundation | `package.json`, [pinned source licence](https://github.com/nervosnetwork/fiber/blob/d9b6bbd74faf5b168244e3ddea5b6762a04e0a71/LICENSE) |
| `@noble/ciphers` | 2.5.0 | MIT | Copyright (c) 2022 Paul Miller (https://paulmillr.com)<br>Copyright (c) 2016 Thomas Pornin | `LICENSE` |
| `@noble/curves` | 2.5.0 | MIT | Copyright (c) 2022 Paul Miller (https://paulmillr.com) | `LICENSE` |
| `@noble/hashes` | 2.5.0 | MIT | Copyright (c) 2022 Paul Miller (https://paulmillr.com) | `LICENSE` |
| `@scure/base` | 2.5.1 | MIT | Copyright (c) 2022 Paul Miller (https://paulmillr.com) | `LICENSE`, [source](https://github.com/paulmillr/scure-base) |
| `@scure/btc-signer` | 2.5.0 | MIT | Copyright (c) 2022 Paul Miller (https://paulmillr.com) | `LICENSE`, [source](https://github.com/paulmillr/scure-btc-signer) |
| `@types/node` | 22.7.5 | MIT | Copyright (c) Microsoft Corporation. | `LICENSE` |
| `@typescript/typescript-aix-ppc64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-darwin-arm64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-darwin-x64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-freebsd-arm64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-freebsd-x64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-linux-arm` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-linux-arm64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-linux-loong64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-linux-mips64el` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-linux-ppc64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-linux-riscv64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-linux-s390x` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-linux-x64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-netbsd-arm64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-netbsd-x64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-openbsd-arm64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-openbsd-x64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-sunos-x64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-win32-arm64` | 7.0.2 | Apache-2.0 | Unverified | Registry metadata only |
| `@typescript/typescript-win32-x64` | 7.0.2 | Apache-2.0 | `package.json` credits Microsoft Corp. No standalone holder line found in `LICENSE`. | `LICENSE`, `NOTICE.txt` |
| `abitype` | 0.8.7 | MIT | Copyright (c) 2022-present weth, LLC | `LICENSE` |
| `aes-js` | 4.0.0-beta.5 | MIT | Copyright (c) 2022 Richard Moore | `LICENSE.txt` |
| `agent-base` | 6.0.2 | MIT | Unverified | `package.json`, [source](https://github.com/TooTallNate/node-agent-base) |
| `async-mutex` | 0.5.0 | MIT | Copyright (c) 2016 Christian Speckner | `LICENSE` |
| `asynckit` | 0.4.0 | MIT | Copyright (c) 2016 Alex Indigo | `LICENSE`, [source](https://github.com/alexindigo/asynckit) |
| `axios` | 1.22.0 | MIT | Copyright (c) 2014-present Matt Zabriskie & Collaborators | `LICENSE`, [source](https://github.com/axios/axios) |
| `base-x` | 5.0.1 | MIT | Copyright (c) 2018 base-x contributors<br>Copyright (c) 2014-2018 The Bitcoin Core developers | `LICENSE.md` |
| `bech32` | 2.0.0 | MIT | Copyright (c) 2017 Pieter Wuille<br>Copyright (c) 2018 bitcoinjs contributors | `LICENSE` |
| `bn.js` | 4.12.5 | MIT | Copyright Fedor Indutny, 2015. | `LICENSE` |
| `brorand` | 1.1.0 | MIT | Copyright Fedor Indutny, 2014. | `README.md` |
| `bs58` | 6.0.0 | MIT | Copyright (c) 2018 cryptocoinjs | `LICENSE` |
| `bs58check` | 4.0.0 | MIT | Copyright (c) 2017 Daniel Cousens | `LICENSE` |
| `bs58check/node_modules/@noble/hashes` | 1.8.2 | MIT | Copyright (c) 2022 Paul Miller (https://paulmillr.com) | `LICENSE` |
| `call-bind-apply-helpers` | 1.0.2 | MIT | Copyright (c) 2024 Jordan Harband | `LICENSE`, [source](https://github.com/ljharb/call-bind-apply-helpers) |
| `cborg` | 7.0.1 | Apache-2.0 | Copyright 2020 Rod Vagg | `LICENSE`, [source](https://github.com/rvagg/cborg) |
| `combined-stream` | 1.0.8 | MIT | Copyright (c) 2011 Debuggable Limited | `License`, [source](https://github.com/felixge/node-combined-stream) |
| `cross-fetch` | 4.0.0 | MIT | Copyright (c) 2017 Leonardo Quixadá | `LICENSE` |
| `debug` | 4.4.3 | MIT | Copyright (c) 2014-2017 TJ Holowaychuk<br>Copyright (c) 2018-2021 Josh Junon | `LICENSE`, [source](https://github.com/debug-js/debug) |
| `delayed-stream` | 1.0.0 | MIT | Copyright (c) 2011 Debuggable Limited | `License`, [source](https://github.com/felixge/node-delayed-stream) |
| `dunder-proto` | 1.0.1 | MIT | Copyright (c) 2024 ECMAScript Shims | `LICENSE`, [source](https://github.com/es-shims/dunder-proto) |
| `elliptic` | 6.6.1 | MIT | Copyright Fedor Indutny, 2014. | `README.md` |
| `es-define-property` | 1.0.1 | MIT | Copyright (c) 2024 Jordan Harband | `LICENSE`, [source](https://github.com/ljharb/es-define-property) |
| `es-errors` | 1.3.0 | MIT | Copyright (c) 2024 Jordan Harband | `LICENSE`, [source](https://github.com/ljharb/es-errors) |
| `es-object-atoms` | 1.1.2 | MIT | Copyright (c) 2024 Jordan Harband | `LICENSE`, [source](https://github.com/ljharb/es-object-atoms) |
| `es-set-tostringtag` | 2.1.0 | MIT | Copyright (c) 2022 ECMAScript Shims | `LICENSE`, [source](https://github.com/es-shims/es-set-tostringtag) |
| `ethers` | 6.17.0 | MIT | Copyright (c) 2016-2025 Richard Moore | `LICENSE.md` |
| `ethers/node_modules/@noble/curves` | 1.2.0 | MIT | Copyright (c) 2022 Paul Miller (https://paulmillr.com) | `LICENSE` |
| `ethers/node_modules/@noble/hashes` | 1.3.2 | MIT | Copyright (c) 2022 Paul Miller (https://paulmillr.com) | `LICENSE` |
| `ethers/node_modules/tslib` | 2.7.0 | 0BSD | Copyright (c) Microsoft Corporation. | `CopyrightNotice.txt`, `LICENSE.txt` |
| `follow-redirects` | 1.16.3 | MIT | Copyright 2014-present Olivier Lalonde, James Talmage, Ruben Verborgh | `LICENSE`, [source](https://github.com/follow-redirects/follow-redirects) |
| `form-data` | 4.0.7 | MIT | Copyright (c) 2012 Felix Geisendörfer and contributors | `License`, [source](https://github.com/form-data/form-data) |
| `function-bind` | 1.1.2 | MIT | Copyright (c) 2013 Raynos | `LICENSE`, [source](https://github.com/Raynos/function-bind) |
| `get-intrinsic` | 1.3.0 | MIT | Copyright (c) 2020 Jordan Harband | `LICENSE`, [source](https://github.com/ljharb/get-intrinsic) |
| `get-proto` | 1.0.1 | MIT | Copyright (c) 2025 Jordan Harband | `LICENSE`, [source](https://github.com/ljharb/get-proto) |
| `gopd` | 1.2.0 | MIT | Copyright (c) 2022 Jordan Harband | `LICENSE`, [source](https://github.com/ljharb/gopd) |
| `has-symbols` | 1.1.0 | MIT | Copyright (c) 2016 Jordan Harband | `LICENSE`, [source](https://github.com/inspect-js/has-symbols) |
| `has-tostringtag` | 1.0.2 | MIT | Copyright (c) 2021 Inspect JS | `LICENSE`, [source](https://github.com/inspect-js/has-tostringtag) |
| `hash.js` | 1.1.7 | MIT | Copyright Fedor Indutny, 2014. | `README.md` |
| `hasown` | 2.0.4 | MIT | Copyright (c) Jordan Harband and contributors | `LICENSE`, [source](https://github.com/inspect-js/hasOwn) |
| `hmac-drbg` | 1.0.1 | MIT | Copyright Fedor Indutny, 2017. | `README.md` |
| `https-proxy-agent` | 5.0.1 | MIT | Unverified | `package.json`, [source](https://github.com/TooTallNate/node-https-proxy-agent) |
| `inherits` | 2.0.4 | ISC | Copyright (c) Isaac Z. Schlueter | `LICENSE` |
| `isomorphic-ws` | 5.0.0 | MIT | Copyright (c) 2018 Zejin Zhuang | `LICENSE` |
| `jsbi` | 3.1.3 | Apache-2.0 | Unverified | `LICENSE`, `package.json` |
| `math-intrinsics` | 1.1.0 | MIT | Copyright (c) 2024 ECMAScript Shims | `LICENSE`, [source](https://github.com/es-shims/math-intrinsics) |
| `micro-packed` | 0.12.0 | MIT | Copyright (c) 2022 Paul Miller (https://paulmillr.com) | `LICENSE`, [source](https://github.com/paulmillr/micro-packed) |
| `mime-db` | 1.52.0 | MIT | Copyright (c) 2014 Jonathan Ong<br>Copyright (c) 2015-2022 Douglas Christopher Wilson | `LICENSE`, [source](https://github.com/jshttp/mime-db) |
| `mime-types` | 2.1.35 | MIT | Copyright (c) 2014 Jonathan Ong<br>Copyright (c) 2015 Douglas Christopher Wilson | `LICENSE`, [source](https://github.com/jshttp/mime-types) |
| `minimalistic-assert` | 1.0.1 | ISC | Copyright 2015 Calvin Metcalf | `LICENSE` |
| `minimalistic-crypto-utils` | 1.0.1 | MIT | Copyright Fedor Indutny, 2017. | `README.md` |
| `ms` | 2.1.3 | MIT | Copyright (c) 2020 Vercel, Inc. | `license.md`, [source](https://github.com/vercel/ms) |
| `multiformats` | 14.0.8 | Apache-2.0 OR MIT | Unverified | `LICENSE`, [source](https://github.com/multiformats/js-multiformats) |
| `node-fetch` | 2.7.0 | MIT | Copyright (c) 2016 David Frank | `LICENSE.md` |
| `readable-stream` | 3.6.2 | MIT | Copyright Node.js contributors. All rights reserved.<br>Copyright Joyent, Inc. and other Node contributors. All rights reserved. | `LICENSE` |
| `safe-buffer` | 5.2.1 | MIT | Copyright (c) Feross Aboukhadijeh | `LICENSE` |
| `stream-browserify` | 3.0.0 | MIT | Copyright (c) James Halliday | `LICENSE` |
| `string_decoder` | 1.4.0 | MIT | Copyright Node.js contributors. All rights reserved.<br>Copyright Joyent, Inc. and other Node contributors. All rights reserved. | `LICENSE` |
| `tr46` | 0.0.3 | MIT | Unverified | `package.json` |
| `tslib` | 2.9.1 | 0BSD | Copyright (c) Microsoft Corporation. | `CopyrightNotice.txt`, `LICENSE.txt` |
| `type-fest` | 4.6.0 | (MIT OR CC0-1.0) | Copyright (c) Sindre Sorhus | `package.json`, [pinned MIT notice](https://github.com/sindresorhus/type-fest/blob/017bf38ebb52df37c297324d97bcc693ec22e920/license-mit) |
| `typescript` | 7.0.2 | Apache-2.0 | `package.json` credits Microsoft Corp. No standalone holder line found in `LICENSE`. | `LICENSE`, `NOTICE.txt` |
| `uint8array-extras` | 1.6.0 | MIT | Copyright (c) Sindre Sorhus  (https://sindresorhus.com) | `license` |
| `uncrypto` | 0.1.3 | MIT | Copyright (c) Pooya Parsa | `LICENSE` |
| `undici-types` | 6.19.8 | MIT | Copyright (c) Matteo Collina and Undici contributors | `LICENSE` |
| `util-deprecate` | 1.0.2 | MIT | Copyright (c) 2014 Nathan Rajlich | `LICENSE` |
| `valibot` | 1.6.0 | MIT | Copyright (c) Fabian Hiller | `LICENSE.md`, [source](https://github.com/open-circle/valibot) |
| `webidl-conversions` | 3.0.1 | BSD-2-Clause | Copyright (c) 2014, Domenic Denicola | `LICENSE.md` |
| `whatwg-url` | 5.0.0 | MIT | Copyright (c) 2015–2016 Sebastian Mayr | `LICENSE.txt` |
| `ws` | 8.23.2 | MIT | Copyright (c) 2011 Einar Otto Stangvik<br>Copyright (c) 2013 Arnout Kazemier and contributors<br>Copyright (c) 2016 Luigi Pinca and contributors | `LICENSE` |
| `yaml` | 2.9.1 | ISC | Copyright Eemeli Aro | `LICENSE` |
| `typescript/vendor/vscode-jsonrpc` | 9.0.0 | MIT | Copyright (c) Microsoft Corporation<br>All rights reserved. | `License.txt`, `package.json` |

### npm source checks and remaining gaps

- Exact-version licence texts are absent from the installed packages and the integrity-matched npm cache archives for `@ckb-ccc/core`, `@nervosnetwork/fiber-js`, `tr46` and `type-fest`. The npm registry integrity fields matched the project lockfile for these four versions. For Fiber and type-fest, the table links to the licence files at the commits identified by the published versions. The other two holder lines remain unverified. Package author fields alone do not establish copyright.
- All 20 locked TypeScript platform variants report Apache-2.0 in npm registry metadata, with matching integrity fields and a [shared source revision](https://github.com/microsoft/typescript-go/tree/2bd066d87f5bafd315be9f40889d0a60b9e58e0b). The installed Windows x64 variant includes the same `LICENSE` and `NOTICE.txt` as `typescript` 7.0.2. The remaining 19 variants, marked “Registry metadata only”, were not installed; their individual notices were not inspected.
- The 16 `@ckb-ccc/*` packages added with `@ckb-ccc/ccc` 1.3.9 (all except the existing `@ckb-ccc/core`), plus `agent-base`, `https-proxy-agent` and `@ipld/dag-cbor`, ship no licence file in their installed package directories. Their rows record the manifest licence and mark the copyright holder unverified; the source links point to the published repositories.
- A standalone copyright line is unverified for `jsbi` in its `LICENSE` and manifest. The TypeScript package metadata identifies Microsoft Corp., and its NOTICE identifies holders for included third-party material.

## Browser assets

| Asset | Version and licence | Source and delivery |
| --- | --- | --- |
| Proofdesk YAML bundle | `yaml` 2.9.1, ISC. Copyright Eemeli Aro. | [Tracked bundle and licence banner](app/web/vendor-bundle/yaml.js). The [bundle test](app/test/unit/yaml-bundle.test.mjs) compares the installed browser sources and licence, and validates the bundle hash. The server also exposes the installed YAML browser modules under `/vendor/yaml/`. |
| Fiber browser distribution | `@nervosnetwork/fiber-js` 0.10.1, MIT in its manifest. | `app/node_modules/@nervosnetwork/fiber-js/dist/index.js` is installed from npm and served at `/vendor/fiber-js.js`. It includes inline Fiber and database worker scripts and two inline WASM modules (12,006,081 and 291,485 bytes). The package ships a source map. The embedded worker scripts refer to `index.js.LICENSE.txt`, which is absent from both the installed package and the cached tarball. |
| Wallet library bundle | `@ckb-ccc/ccc` 1.3.9, MIT in its manifest. | [app/vendor/ccc.js](app/vendor/ccc.js) is built from the installed packages by [app/tools/build-ccc.mjs](app/tools/build-ccc.mjs) (`npm run build:ccc`) and served at `/vendor/ccc.js`. The npm packages it bundles have no LICENSE file; the table above lists each installed package. |
| Packages identified in the Fiber JavaScript source map | `async-mutex`, matching installed 0.5.0 for the mapped source, MIT. `yaml`, ISC, embedded version unverified. | The `dist/index.js.map` content has one `async-mutex` source matching the installed package. Of its 69 YAML sources, 67 match installed 2.9.1. The separate tracked YAML bundle above has its own verified version. |
| Proofdesk WASM verifier | `proofdesk-verify-wasm` 0.1.0, covered by the Proofdesk MIT licence and the Rust notices below. | The [tracked JS, WASM and declarations](verify-wasm/pkg/) are served under `/wasm/`. [The build script](verify-wasm/build.sh) uses the [verifier lockfile](verify-wasm/Cargo.lock) and requires wasm-bindgen 0.2.130 to generate the browser bindings. The committed WASM producer section also records that version. |

The only third-party file tracked under `app/web/` is the YAML bundle. The Fiber package comes from npm, and the verifier comes from `verify-wasm/pkg/`.

### Embedded Fiber WASM evidence

The npm cache metadata pins the published package to Fiber commit `d9b6bbd74faf5b168244e3ddea5b6762a04e0a71`. The integrity-matched npm tarball does not contain the worker manifests or the upstream Rust lockfile. The package source names the imports `fiber-wasm` and `fiber-wasm-db-worker` with wildcard versions. The larger module also contains the matching short Fiber revision. Embedded source paths identify the local components `fiber-json-types`, `fiber-lib`, `fiber-store`, `fiber-types`, `fiber-wasm`, `fiber-wasm-db-common` and `fiber-wasm-db-worker`. The [pinned workspace manifest](https://github.com/nervosnetwork/fiber/blob/d9b6bbd74faf5b168244e3ddea5b6762a04e0a71/Cargo.toml) sets the licence to MIT. The seven component manifests inherit it: [`fiber-json-types`](https://github.com/nervosnetwork/fiber/blob/d9b6bbd74faf5b168244e3ddea5b6762a04e0a71/crates/fiber-json-types/Cargo.toml) 0.10.1, [`fiber-lib`](https://github.com/nervosnetwork/fiber/blob/d9b6bbd74faf5b168244e3ddea5b6762a04e0a71/crates/fiber-lib/Cargo.toml) 0.10.1, [`fiber-store`](https://github.com/nervosnetwork/fiber/blob/d9b6bbd74faf5b168244e3ddea5b6762a04e0a71/crates/fiber-store/Cargo.toml) 0.10.1, [`fiber-types`](https://github.com/nervosnetwork/fiber/blob/d9b6bbd74faf5b168244e3ddea5b6762a04e0a71/crates/fiber-types/Cargo.toml) 0.10.1, [`fiber-wasm`](https://github.com/nervosnetwork/fiber/blob/d9b6bbd74faf5b168244e3ddea5b6762a04e0a71/crates/fiber-wasm/Cargo.toml) 0.1.0, [`fiber-wasm-db-common`](https://github.com/nervosnetwork/fiber/blob/d9b6bbd74faf5b168244e3ddea5b6762a04e0a71/crates/fiber-wasm-db-common/Cargo.toml) 0.1.0, [`fiber-wasm-db-worker`](https://github.com/nervosnetwork/fiber/blob/d9b6bbd74faf5b168244e3ddea5b6762a04e0a71/crates/fiber-wasm-db-worker/Cargo.toml) 0.1.0. The package name for `fiber-lib` is `fnn`. These records describe the upstream source revision, not a reconstructed build.

The following 102 Cargo package/version pairs are visible in source paths embedded in the modules. This provides a partial inventory. The first 56 were checked in local Cargo archives or sources. A further 46 archives from crates.io matched SHA-256 checksums in the [pinned Fiber lockfile](https://github.com/nervosnetwork/fiber/blob/d9b6bbd74faf5b168244e3ddea5b6762a04e0a71/Cargo.lock). For those 46, licence terms come from the packaged manifests or the named licence file; the archive check does not establish which individual files made it into the browser binary. The file names in the table are relative to each crate. No separate Apache NOTICE was found at the top level of those archives.

| Crate and version | Declared licence | Holder evidence | Package files |
| --- | --- | --- | --- |
| `aead-0.5.2` | MIT OR Apache-2.0 | Copyright (c) 2019 The RustCrypto Project Developers<br>Copyright (c) 2019 MobileCoin, LLC | `LICENSE-APACHE`, `LICENSE-MIT` |
| `aho-corasick-1.1.5` | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | `COPYING`, `LICENSE-MIT` |
| `anyhow-1.0.104` | MIT OR Apache-2.0 | No dated or named holder line verified | `LICENSE-APACHE`, `LICENSE-MIT` |
| `bincode-1.3.3` | MIT | Copyright (c) 2014 Ty Overby | `LICENSE.md` |
| `bs58-0.5.1` | MIT/Apache-2.0 | Copyright (c) 2016 The roaring-rs developers. | `LICENSE-APACHE`, `LICENSE-MIT` |
| `bytes-1.12.1` | MIT | Copyright (c) 2018 Carl Lerche | `LICENSE` |
| `cipher-0.4.4` | MIT OR Apache-2.0 | Copyright (c) 2016-2020 RustCrypto Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `curve25519-dalek-4.1.3` | BSD-3-Clause | Copyright (c) 2016-2021 isis agora lovecruft. All rights reserved.<br>Copyright (c) 2016-2021 Henry de Valence. All rights reserved.<br>Copyright (c) 2012 The Go Authors. All rights reserved. | `LICENSE` |
| `dashmap-6.2.1` | MIT | Copyright (c) 2019 Acrimon | `LICENSE` |
| `flate2-1.1.10` | MIT OR Apache-2.0 | Copyright (c) 2014-2026 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `futures-channel-0.3.34` | MIT OR Apache-2.0 | Copyright (c) 2016 Alex Crichton<br>Copyright (c) 2017 The Tokio Authors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `futures-core-0.3.34` | MIT OR Apache-2.0 | Copyright (c) 2016 Alex Crichton<br>Copyright (c) 2017 The Tokio Authors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `futures-util-0.3.34` | MIT OR Apache-2.0 | Copyright (c) 2016 Alex Crichton<br>Copyright (c) 2017 The Tokio Authors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `generic-array-0.14.7` | MIT | Copyright (c) 2015 Bartłomiej Kamiński | `LICENSE` |
| `hashbrown-0.12.3` | MIT OR Apache-2.0 | Copyright (c) 2016 Amanieu d'Antras | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hashbrown-0.14.5` | MIT OR Apache-2.0 | Copyright (c) 2016 Amanieu d'Antras | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hex-0.4.3` | MIT OR Apache-2.0 | Copyright (c) 2013-2014 The Rust Project Developers.<br>Copyright (c) 2015-2020 The rust-hex Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `http-1.5.0` | MIT OR Apache-2.0 | Copyright 2017 http-rs authors<br>Copyright (c) 2017 http-rs authors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `icu_collections-2.4.0` | Unicode-3.0 | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `icu_normalizer-2.4.0` | Unicode-3.0 | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `idna_adapter-1.2.2` | Apache-2.0 OR MIT | Copyright (c) The rust-url developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `idna-1.1.0` | MIT OR Apache-2.0 | Copyright (c) 2013-2025 The rust-url developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `itoa-1.0.18` | MIT OR Apache-2.0 | No dated or named holder line verified | `LICENSE-APACHE`, `LICENSE-MIT` |
| `js-sys-0.3.107` | MIT OR Apache-2.0 | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `log-0.4.35` | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `memchr-2.8.3` | Unlicense OR MIT | Copyright (c) 2015 Andrew Gallant | `COPYING`, `LICENSE-MIT` |
| `miniz_oxide-0.9.1` | MIT OR Zlib OR Apache-2.0 | Copyright 2013-2014 RAD Game Tools and Valve Software<br>Copyright 2010-2014 Rich Geldreich and Tenacious Software LLC<br>Copyright (c) 2017 Frommi<br>Copyright (c) 2017-2024 oyvindln<br>Copyright (c) 2020 Frommi | `LICENSE`, `LICENSE-APACHE.md`, `LICENSE-MIT.md`, `LICENSE-ZLIB.md` |
| `once_cell-1.21.4` | MIT OR Apache-2.0 | No dated or named holder line verified | `LICENSE-APACHE`, `LICENSE-MIT` |
| `parking_lot_core-0.9.12` | MIT OR Apache-2.0 | Copyright (c) 2016 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `percent-encoding-2.3.2` | MIT OR Apache-2.0 | Copyright (c) 2013-2025 The rust-url developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand_chacha-0.3.1` | MIT OR Apache-2.0 | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `COPYRIGHT`, `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand_chacha-0.9.0` | MIT OR Apache-2.0 | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `COPYRIGHT`, `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand_core-0.6.4` | MIT OR Apache-2.0 | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `COPYRIGHT`, `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand_core-0.9.5` | MIT OR Apache-2.0 | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `COPYRIGHT`, `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand-0.8.8` | MIT OR Apache-2.0 | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `COPYRIGHT`, `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand-0.9.5` | MIT OR Apache-2.0 | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `COPYRIGHT`, `LICENSE-APACHE`, `LICENSE-MIT` |
| `regex-1.13.1` | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `regex-automata-0.4.18` | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `regex-syntax-0.8.11` | MIT OR Apache-2.0 | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `reqwest-0.12.28` | MIT OR Apache-2.0 | Copyright 2016 Sean McArthur<br>Copyright (c) 2016-2025 Sean McArthur | `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde_core-1.0.229` | MIT OR Apache-2.0 | No dated or named holder line verified | `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde_json-1.0.154` | MIT OR Apache-2.0 | No dated or named holder line verified | `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde_with-3.24.0` | MIT OR Apache-2.0 | Copyright (c) 2015 (holder unspecified) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde_yaml-0.9.34+deprecated` | MIT OR Apache-2.0 | No dated or named holder line verified | `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde-1.0.229` | MIT OR Apache-2.0 | No dated or named holder line verified | `LICENSE-APACHE`, `LICENSE-MIT` |
| `sha2-0.10.9` | MIT OR Apache-2.0 | Copyright (c) 2006-2009 Graydon Hoare<br>Copyright (c) 2009-2013 Mozilla Foundation<br>Copyright (c) 2016 Artyom Pavlov | `LICENSE-APACHE`, `LICENSE-MIT` |
| `smallvec-1.16.4` | MIT OR Apache-2.0 | Copyright (c) 2018 The Servo Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `subtle-2.6.1` | BSD-3-Clause | Copyright (c) 2016-2017 Isis Agora Lovecruft, Henry de Valence. All rights reserved.<br>Copyright (c) 2016-2024 Isis Agora Lovecruft. All rights reserved. | `LICENSE` |
| `tokio-1.54.1` | MIT | Copyright (c) Tokio Contributors | `LICENSE` |
| `toml-0.5.11` | MIT/Apache-2.0 | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `tracing-core-0.1.36` | MIT | Copyright (c) 2019 Tokio Contributors | `LICENSE` |
| `unsafe-libyaml-0.2.11` | MIT | No holder line verified. Cargo manifest author David Tolnay. | `LICENSE-MIT` |
| `url-2.5.8` | MIT OR Apache-2.0 | Copyright (c) 2013-2025 The rust-url developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `wasm-bindgen-0.2.130` | MIT OR Apache-2.0 | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `web-time-1.1.0` | MIT OR Apache-2.0 | Copyright 2023 dAxpeDDa<br>Copyright (c) 2023 dAxpeDDa | `LICENSE-APACHE`, `LICENSE-MIT` |
| `zmij-1.0.23` | MIT | No holder line verified. Cargo manifest author David Tolnay. | `LICENSE-MIT` |

**Additional archive checks.** The 46 rows below cover the remaining visible pairs. The upstream manifests and checksums do not prove a complete dependency list. The separate notices referenced by the embedded worker scripts remain missing from the npm archive.

| Crate and version | Declared licence | Holder evidence | Package files |
| --- | --- | --- | --- |
| `arcode-0.2.4` | MIT | Holder unverified | `Cargo.toml` |
| `bech32-0.9.1` | MIT | Copyright (c) 2017 Clark Moody | `Cargo.toml`, `src/lib.rs` |
| `bincode-2.0.1` | MIT | Copyright (c) 2014 Ty Overby | `LICENSE.md` |
| `bitbit-0.2.0` | MIT | Copyright (c) 2015 Robert Norris. | `LICENSE` |
| `blake2b-ref-0.3.1` | MIT | Holder unverified | `Cargo.toml` |
| `ckb-chain-spec-1.1.3` | MIT | Holder unverified | `Cargo.toml` |
| `ckb-crypto-1.1.1` | MIT | Holder unverified | `Cargo.toml` |
| `ckb-dao-utils-1.1.1` | MIT | Holder unverified | `Cargo.toml` |
| `ckb-fixed-hash-core-1.1.2` | MIT | Holder unverified | `Cargo.toml` |
| `ckb-gen-types-1.1.2` | MIT | Holder unverified | `Cargo.toml` |
| `ckb-jsonrpc-types-1.2.1` | MIT | Holder unverified | `Cargo.toml` |
| `ckb-rational-1.1.2` | MIT | Holder unverified | `Cargo.toml` |
| `ckb-sdk-5.1.0` | MIT | Copyright (c) 2018 Nervos Foundation | `LICENSE` |
| `console_error_panic_hook-0.1.7` | Apache-2.0/MIT | Copyright (c) 2018 Nick Fitzgerald | `LICENSE-APACHE`, `LICENSE-MIT` |
| `crc32fast-1.5.4` | MIT OR Apache-2.0 | Copyright (c) 2018 Sam Rijs, Alex Crichton and contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `data-encoding-2.11.1` | MIT | Copyright (c) 2015-2020 Julien Cretin<br>Copyright (c) 2017-2020 Google Inc. | `LICENSE` |
| `fenwick-1.0.0` | MIT | Copyright 2018 summivox | `LICENSE` |
| `fiber-sphinx-3.0.0` | MIT | Copyright (c) 2024 ian | `COPYING.md` |
| `fiber-types-0.8.1` | MIT | Holder unverified | `Cargo.toml` |
| `fiber-types-0.9.1` | MIT | Holder unverified | `Cargo.toml` |
| `futures-timer-3.0.4` | MIT/Apache-2.0 | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `gloo-net-0.6.0` | MIT OR Apache-2.0 | Holder unverified | `Cargo.toml` |
| `idb-0.6.5` | MIT/Apache-2.0 | Copyright (c) 2022 Devashish Dixit | `LICENSE-APACHE`, `LICENSE-MIT` |
| `jsonrpsee-client-transport-0.25.1` | MIT | Copyright 2019-2021 Parity Technologies (UK) Ltd. | `Cargo.toml`, `src/lib.rs` |
| `jsonrpsee-core-0.25.1` | MIT | Copyright 2019-2021 Parity Technologies (UK) Ltd. | `Cargo.toml`, `src/lib.rs` |
| `jsonrpsee-wasm-client-0.25.1` | MIT | Copyright 2019-2021 Parity Technologies (UK) Ltd. | `Cargo.toml`, `src/lib.rs` |
| `lru-0.7.8` | MIT | Copyright (c) 2016 Jerome Froelich | `LICENSE` |
| `merkle-cbt-0.3.2` | MIT | Copyright (c) 2019 Nervos Network | `LICENSE` |
| `molecule-0.9.2` | MIT | Holder unverified | `Cargo.toml` |
| `musig2-0.2.4` | Unlicense | Holder unverified | `Cargo.toml` |
| `numext-fixed-uint-core-0.1.6` | Apache-2.0 OR MIT | Copyright 2018-2019 Cryptape Technologies LLC. | `Cargo.toml`, `src/lib.rs` |
| `phf_shared-0.8.0` | MIT | Holder unverified | `Cargo.toml` |
| `poly1305-0.8.0` | Apache-2.0 OR MIT | Copyright (c) 2015-2019 RustCrypto Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ractor-0.15.13` | MIT | Copyright (c) Sean Lawlor | `Cargo.toml`, `src/lib.rs` |
| `secp-0.5.0` | Unlicense | Holder unverified | `LICENSE` |
| `secp256k1-0.30.0` | CC0-1.0 | Holder unverified | `LICENSE` |
| `secp256k1-sys-0.10.1` | CC0-1.0 | Holder unverified | `LICENSE` |
| `serde-wasm-bindgen-0.6.5` | MIT | Copyright (c) 2019 Cloudflare, Inc. | `LICENSE` |
| `siphasher-0.3.11` | MIT/Apache-2.0 | Copyright 2012-2016 The Rust Project Developers.<br>Copyright 2016-2023 Frank Denis. | `COPYING` |
| `tentacle-0.7.7` | MIT | Holder unverified | `Cargo.toml` |
| `tentacle-multiaddr-0.3.8` | MIT | Holder unverified | `Cargo.toml` |
| `tentacle-secio-0.6.9` | MIT | Holder unverified | `Cargo.toml` |
| `tokio_with_wasm-0.8.8` | MIT | Holder unverified | `Cargo.toml` |
| `tokio-util-0.7.19` | MIT | Copyright (c) Tokio Contributors | `LICENSE` |
| `tokio-yamux-0.3.20` | MIT | Holder unverified | `Cargo.toml` |
| `unsigned-varint-0.8.0` | MIT | Copyright 2018 Parity Technologies (UK) Ltd. | `LICENSE` |

### Rust standard library in the browser verifier

The committed WASM producer section identifies Rust 1.99.1, commit `58cf8f9c3`. The installed matching toolchain documents the Rust Standard Library as Apache-2.0 OR MIT, with contributor copyrights and exceptions. Its `share/doc/rust/COPYRIGHT-library.html` lists Unicode-3.0 for the Unicode tables (1991–2024 Unicode, Inc.), additional backtrace notices (2014 Alex Crichton) and the channel implementation notice (2019 The Crossbeam Project Developers). Its licence texts are in `share/doc/rust/licenses/`. The WASM contains paths for `alloc`, `core`, `std` and `dlmalloc` 0.2.14. The same toolchain notice records `dlmalloc` 0.2.14 as MIT OR Apache-2.0, copyright (c) 2014 Alex Crichton, with `LICENSE-MIT` and `LICENSE-APACHE`. Exact standard-library file inclusion and byte-for-byte build provenance remain unverified. Walrus 0.27.3 also appears in the producer section as a processing tool.

## Rust packages

The four lockfiles name 529 external packages, counting each version and Git revision separately. The inventory includes all of them. The initial inventory matched 521 registry archives and seven Git checkouts. A separate [registry download](https://static.crates.io/crates/risc0-bigint2/risc0-bigint2-1.4.14.crate) for `risc0-bigint2` 1.4.14 matched both guest lockfile SHA-256 values, bringing archive coverage to 522. Of the 529 packages, 288 appear as regular dependencies in at least one selected graph, 107 occur only through build scripts or procedural macros, and 134 are unselected.

The build column records the resolved Cargo graphs. Capital letters mark regular dependencies. Lowercase letters mark packages reached only through build scripts or procedural macros. These paths record Cargo's feature and target selections. Final binary linkage was not measured. A lockfile can include optional features and other targets. “Lock only” means none of the seven selected graphs reached that package.

| Code | Build | Lockfile |
| --- | --- | --- |
| H | Linux CLI with default proving features | [prover](prover/Cargo.lock) |
| G | Linux CLI with `cuda` enabled | [prover](prover/Cargo.lock) |
| V | Linux CLI with `--no-default-features` | [prover](prover/Cargo.lock) |
| R | Linux `pdverify` library on its own | [prover](prover/Cargo.lock) |
| C | Chrono guest | [Chrono](prover/methods/guests/chrono/Cargo.lock) |
| M | Molecule guest | [Molecule](prover/methods/guests/molecule/Cargo.lock) |
| W | Browser verifier | [Wasm](verify-wasm/Cargo.lock) |

The targets are `x86_64-unknown-linux-gnu` for H, G, V and R, `riscv32im-risc0-zkvm-elf` for C and M, and `wasm32-unknown-unknown` for W. Cargo resolved build tools on `x86_64-pc-windows-msvc`. Those tools can vary on a different build machine. The guest graphs use the three RISC Zero Git forks of `crypto-bigint`, `k256` and `sha2`. The host and Wasm graphs use registry releases.

### Reading the package tables

Each group heading quotes the licence field of the package’s `Cargo.toml`. Some manifests use the older slash notation for alternatives. The links below each heading lead to the full terms. Each table lists the packages under that expression. Read their copyright lines with those terms.

The last column names files relative to the package root in `$CARGO_HOME/registry/cache/<registry>/<name>-<version>.crate` or the linked Git checkout. For Git dependencies, the manifest is at the repository root for Chrono and `crypto-bigint`, in `bindings/rust` for Molecule, and in `k256` or `sha2` for those forks. Molecule’s `LICENSE` is at the repository root. Where a package has no separate licence file, the table points to the manifest and, when available, a source notice.

### Rust holder evidence

Where no package-level holder could be verified in the manifest, licence materials or source headers, the table gives the *Cargo author* if available, the incomplete notice as printed, or “Holder unverified”. Authorship alone does not establish ownership. A credit limited to a named file covers only that file. Contact addresses are omitted. The original source notices retain them.

### MIT OR Apache-2.0 packages

Licence text · [MIT](#mit), [Apache-2.0](#apache-20)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `addchain 0.2.2` | `g` | Copyright (c) 2019 Jack Grigg | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ahash 0.8.17` | `HGVRCMW` | Copyright (c) 2018 Tom Kaitchuck | `LICENSE-APACHE`, `LICENSE-MIT` |
| `allocator-api2 0.2.22` | `HGVRCMW` | *Cargo author · Zakarum* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `alloy-rlp 0.3.17` | Lock only | *Cargo author · Alloy Contributors* | `Cargo.toml` |
| `android_system_properties 0.1.7` | Lock only | Copyright 2016 Nicolas Silva<br>Copyright (c) 2013 Nicolas Silva | `LICENSE-APACHE`, `LICENSE-MIT` |
| `anstream 1.0.1` | `HGV` | Copyright Individual contributors<br>Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `anstyle 1.0.15` | `HGV` | Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `anstyle-parse 1.0.1` | `HGV` | Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `anstyle-query 1.1.6` | `HGV` | Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `anstyle-wincon 3.0.12` | Lock only | Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `anyhow 1.0.105` | `HGVRCMW` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-bn254 0.5.0` | `HGVRCMW` | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ec 0.5.0` | `HGVRCMW` | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ff 0.5.0` | `HGVRCMW` | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ff 0.6.0` | Lock only | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ff-asm 0.5.0` | `hgvrcmw` | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ff-asm 0.6.0` | Lock only | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ff-macros 0.5.0` | `hgvrcmw` | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ff-macros 0.6.0` | Lock only | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-poly 0.5.0` | `HGVRCMW` | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-serialize 0.5.0` | `HGVRCMW` | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-serialize 0.6.0` | Lock only | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-serialize-derive 0.5.0` | `hgvrcmw` | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-serialize-derive 0.6.0` | Lock only | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `arrayvec 0.7.9` | `HGVRCMW` | Copyright (c) Ulrik Sverdrup "bluss" 2015-2023 | `LICENSE-APACHE`, `LICENSE-MIT` |
| `atomic-polyfill 1.0.3` | Lock only | Copyright (c) 2020 Dario Nieuwenhuis | `LICENSE-APACHE`, `LICENSE-MIT` |
| `auto_impl 1.4.0` | Lock only | Copyright (c) 2018 auto_impl Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `base64 0.22.1` | `HG` | Copyright (c) 2015 Alice Maz | `LICENSE-APACHE`, `LICENSE-MIT` |
| `base64 0.23.1` | Lock only | Copyright (c) 2025 Alice Maz, Marshall Pierce | `LICENSE-APACHE`, `LICENSE-MIT` |
| `bitflags 2.13.2` | `HG` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `blake2 0.10.6` | `HGVRCMW` | Copyright (c) 2015-2016 The blake2-rfc Developers, Cesar Barros<br>Copyright (c) 2017 Artyom Pavlov | `LICENSE-APACHE`, `LICENSE-MIT` |
| `block-buffer 0.10.4` | `HGVRCMW` | Copyright (c) 2018-2019 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `borsh 1.9.0` | `HGVRCMW` | Copyright 2019 Near | `LICENSE-APACHE`, `LICENSE-MIT` |
| `bumpalo 3.20.4` | `w` | Copyright (c) 2019 Nick Fitzgerald | `LICENSE-APACHE`, `LICENSE-MIT` |
| `camino 1.2.6` | `HG` | Copyright (c) The camino Contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `cargo-platform 0.1.9` | `HG` | Holder unverified | `LICENSE-APACHE`, `LICENSE-MIT` |
| `cc 1.14.0` | `g` | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `cfg-if 1.0.5` | `HGVRCMW` | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `chacha20 0.10.2` | Lock only | Copyright (c) 2019-2026 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `chrono 0.4.41` [2e1cd2f5](https://github.com/chronotope/chrono/tree/2e1cd2f5fa942949a20735118379d0e48dced868) | `HGVW` | Copyright (c) 2014--2025, Kang Seonghoon and contributors.<br>Copyright (c) 2014, Kang Seonghoon.<br>Portions copyright (c) 2015, John Nagle. | `LICENSE.txt` |
| `chrono 0.4.41` [3b4af71f](https://github.com/chronotope/chrono/tree/3b4af71f0be876e6ed2d5c6d3559f2ffd842cd10) | `HGVRCW` | Copyright (c) 2014--2025, Kang Seonghoon and contributors.<br>Copyright (c) 2014, Kang Seonghoon.<br>Portions copyright (c) 2015, John Nagle. | `LICENSE.txt` |
| `chrono 0.4.46` | Lock only | Copyright (c) 2014--2026, Kang Seonghoon and contributors.<br>Copyright (c) 2014, Kang Seonghoon.<br>Portions copyright (c) 2015, John Nagle. | `LICENSE.txt` |
| `circom-witnesscalc 0.2.1` | `G` | Copyright (c) 2023 Philipp Sippl | `LICENSE` |
| `clap 4.6.10` | `HGV` | Copyright Individual contributors<br>Copyright (c) Individual contributors<br>Copyright ⓒ 2015-2016 Kevin B. Knapp and clap-rs contributors. | `LICENSE-APACHE`, `LICENSE-MIT` |
| `clap_builder 4.6.10` | `HGV` | Copyright Individual contributors<br>Copyright (c) Individual contributors<br>Copyright ⓒ 2015-2016 Kevin B. Knapp and clap-rs contributors. | `LICENSE-APACHE`, `LICENSE-MIT` |
| `clap_derive 4.6.9` | `hgv` | Copyright Individual contributors<br>Copyright (c) Individual contributors<br>Copyright 2018 Guillaume Pinot (@TeXitoi) [contact omitted], Kevin Knapp (@kbknapp) [contact omitted], and Ana Hobden (@hoverbear) [contact omitted] | `LICENSE-APACHE`, `LICENSE-MIT`, `src/lib.rs` |
| `clap_lex 1.1.2` | `HGV` | Copyright Individual contributors<br>Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `cobs 0.3.0` | `HGVRCMW` | Copyright (c) 2015 The cobs.rs Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `colorchoice 1.0.6` | `HGV` | Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `core-foundation 0.9.4` | Lock only | Copyright (c) 2012-2013 Mozilla Foundation | `LICENSE-APACHE`, `LICENSE-MIT` |
| `core-foundation-sys 0.8.7` | Lock only | Copyright (c) 2012-2013 Mozilla Foundation | `LICENSE-APACHE`, `LICENSE-MIT` |
| `core-graphics-types 0.1.3` | Lock only | Copyright (c) 2012-2013 Mozilla Foundation | `LICENSE-APACHE`, `LICENSE-MIT` |
| `cpp_demangle 0.4.5` | `G` | Copyright (c) 2015 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `cpufeatures 0.2.17` | `HGVR` | Copyright (c) 2020-2025 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `cpufeatures 0.3.2` | Lock only | Copyright (c) 2020-2026 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `crc32fast 1.5.6` | `G` | Copyright (c) 2018 Sam Rijs, Alex Crichton and contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `critical-section 1.2.0` | Lock only | Copyright (c) 2022 The critical-section authors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `crossbeam-deque 0.8.8` | `G` | Copyright (c) 2019 The Crossbeam Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `crossbeam-epoch 0.9.21` | `G` | Copyright (c) 2019 The Crossbeam Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `crossbeam-utils 0.8.23` | `G` | Copyright (c) 2019 The Crossbeam Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `crypto-common 0.1.6` | `HGVRCMW` | Copyright (c) 2021 RustCrypto Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `cust 0.3.2` | `G` | *Cargo authors · Riccardo D'Ambrosio, Brook Heisler* | `Cargo.toml` |
| `cust_core 0.1.1` | `G` | Holder unverified | `Cargo.toml` |
| `cust_derive 0.2.0` | `g` | *Cargo authors · Brook Heisler, Riccardo D'Ambrosio* | `Cargo.toml` |
| `cust_raw 0.11.3` | `G` | Holder unverified | `Cargo.toml` |
| `deranged 0.5.9` | Lock only | Copyright 2024 Jacob Pratt et al.<br>Copyright (c) 2024 Jacob Pratt et al. | `LICENSE-Apache`, `LICENSE-MIT` |
| `derive_builder 0.20.2` | `HG` | Copyright (c) 2016 rust-derive-builder contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `derive_builder_core 0.20.2` | `hg` | Copyright (c) 2016 rust-derive-builder contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `derive_builder_macro 0.20.2` | `hg` | Copyright (c) 2016 rust-derive-builder contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `digest 0.10.7` | `HGVRCMW` | Copyright (c) 2017 Artyom Pavlov | `LICENSE-APACHE`, `LICENSE-MIT` |
| `digest 0.9.0` | Lock only | Copyright (c) 2017 Artyom Pavlov | `LICENSE-APACHE`, `LICENSE-MIT` |
| `directories 6.0.0` | `g` | Copyright (c) 2018 directories-rs contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `dirs 6.0.0` | `HG` | Copyright (c) 2018-2019 dirs-rs contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `dirs-sys 0.5.0` | `HG` | Copyright (c) 2018-2019 dirs-rs contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `displaydoc 0.2.7` | `hg` | *Cargo author · Jane Lusby* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `dyn-clone 1.0.20` | Lock only | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `either 1.19.0` | `HGVRCMW` | Copyright (c) 2015 (no name given) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `embedded-io 0.4.0` | Lock only | Copyright (c) 2022 The embedded-io authors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `embedded-io 0.6.1` | Lock only | Copyright (c) 2023 The embedded-io authors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `enum-map 2.7.3` | `G` | Copyright 2021 Bruno Corrêa Zimmermann [contact omitted]<br>Copyright 2021 micycle<br>Copyright 2023 Nicolas Carranza [contact omitted]<br>Copyright 2017 - 2023 Kamila Borowska [contact omitted]<br>Copyright 2022 philipp [contact omitted]<br>Copyright 2020 Amanieu d'Antras [contact omitted]<br>Copyright 2019 Riey [contact omitted]<br>Copyright 2021 Alex Sayers [contact omitted]<br>Copyright 2022 Cass Fridkin [contact omitted]<br>Copyright 2022 Mateusz Kowalczyk [contact omitted] | `LICENSES/` |
| `enum-map-derive 0.17.0` | `g` | Copyright 2021 Bruno Corrêa Zimmermann [contact omitted]<br>Copyright 2017 - 2022 Kamila Borowska [contact omitted]<br>Copyright 2018 hcpl [contact omitted]<br>Copyright 2019 mara [contact omitted]<br>Copyright 2021 Dietrich [contact omitted] | `LICENSES/` |
| `erased-serde 0.4.11` | `G` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `errno 0.3.15` | `g` | Copyright (c) 2014 Chris Wong | `LICENSE-APACHE`, `LICENSE-MIT` |
| `find-msvc-tools 0.1.18` | `g` | Copyright (c) 2014 Alex Crichton<br>Copyright © 2017 winapi-rs developers<br>Copyright © 2015-2017 winapi-rs developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `find_cuda_helper 0.2.0` | `g` | Holder unverified | `Cargo.toml` |
| `fixed-hash 0.8.0` | Lock only | Copyright 2020 Parity Technologies | `Cargo.toml`, `src/lib.rs` |
| `fixedbitset 0.5.9` | `g` | Copyright (c) 2015-2017 (no name given) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `flate2 1.1.11` | `G` | Copyright (c) 2014-2026 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `form_urlencoded 1.2.3` | `HG` | Copyright (c) 2013-2016 The rust-url developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `futures-core 0.3.34` | Lock only | Copyright (c) 2016 Alex Crichton<br>Copyright (c) 2017 The Tokio Authors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `futures-task 0.3.34` | Lock only | Copyright (c) 2016 Alex Crichton<br>Copyright (c) 2017 The Tokio Authors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `futures-util 0.3.34` | Lock only | Copyright (c) 2016 Alex Crichton<br>Copyright (c) 2017 The Tokio Authors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `gdbstub 0.7.10` | `G` | Copyright (c) 2021 Daniel Prilik | `docs/LICENSE-APACHE`, `docs/LICENSE-MIT` |
| `gdbstub_arch 0.3.3` | `G` | *Cargo author · Daniel Prilik. See XML notices below.* | `LICENSE` |
| `getrandom 0.2.17` | `HGVCM` | Copyright (c) 2018-2024 The rust-random Project Developers<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `getrandom 0.3.4` | `GCM` | Copyright (c) 2018-2025 The rust-random Project Developers<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `getrandom 0.4.4` | `HGW` | Copyright (c) 2018-2026 The rust-random Project Developers<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `gimli 0.31.1` | `G` | Copyright (c) 2015 The Rust Project Developers<br>Copyright 2016 The rust-dwarf Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `glam 0.20.5` | `G` | Copyright 2020 Cameron Hart | `LICENSE-APACHE`, `LICENSE-MIT` |
| `glob 0.3.4` | `g` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hash32 0.2.1` | `G` | Copyright (c) 2018 Jorge Aparicio | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hashbrown 0.12.3` | Lock only | Copyright (c) 2016 Amanieu d'Antras | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hashbrown 0.14.5` | `G` | Copyright (c) 2016 Amanieu d'Antras | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hashbrown 0.15.5` | `HGVRCMW` | Copyright (c) 2016 Amanieu d'Antras | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hashbrown 0.17.2` | `HGvrcmw` | Copyright (c) 2016 Amanieu d'Antras | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hashlink 0.10.0` | `HG` | Derived in part from `linked-hash-map`, Copyright (c) 2015 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `heapless 0.7.17` | `G` | Copyright (c) 2017 Jorge Aparicio | `LICENSE-APACHE`, `LICENSE-MIT` |
| `heck 0.5.0` | `hgv` | Copyright (c) 2015 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hermit-abi 0.5.3` | Lock only | Holder unverified | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hex 0.4.3` | `HGVRCMW` | Copyright (c) 2013-2014 The Rust Project Developers.<br>Copyright (c) 2015-2020 The rust-hex Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hex-literal 0.4.1` | `HGVRCMW` | Copyright (c) 2018 Artyom Pavlov<br>Copyright (c) 2018 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hkdf 0.12.4` | `HGVRCMW` | Copyright (c) 2015-2018 Vlad Filippov<br>Copyright (c) 2018-2021 RustCrypto Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `hmac 0.12.1` | `HGVRCMW` | Copyright (c) 2017 Artyom Pavlov | `LICENSE-APACHE`, `LICENSE-MIT` |
| `home 0.5.12` | `g` | *Cargo author · Brian Anderson* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `iana-time-zone 0.1.65` | Lock only | Copyright 2020 Andrew Straw<br>Copyright (c) 2020 Andrew D. Straw | `LICENSE-APACHE`, `LICENSE-MIT` |
| `iana-time-zone-haiku 0.1.2` | Lock only | Copyright 2020 Andrew Straw<br>Copyright (c) 2020 Andrew D. Straw | `LICENSE-APACHE`, `LICENSE-MIT` |
| `idna 1.1.0` | `HG` | Copyright (c) 2013-2025 The rust-url developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `impl-codec 0.6.0` | Lock only | Copyright 2020 Parity Technologies | `Cargo.toml`, `src/lib.rs` |
| `inventory 0.3.25` | `G` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `is_terminal_polyfill 1.70.2` | `HGV` | Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `itertools 0.11.0` | `G` | Copyright (c) 2015 (no name given) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `itertools 0.13.0` | `HGVRCMW` | Copyright (c) 2015 (no name given) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `itertools 0.14.0` | `hg` | Copyright (c) 2015 (no name given) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `itoa 1.0.19` | `HGVRW` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `jobserver 0.1.35` | `g` | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `js-sys 0.3.107` | Lock only | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `lazy_static 1.5.1` | `HGVRCMW` | Copyright 2016 lazy-static.rs Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `libc 0.2.191` | `HGV` | Copyright (c) The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `liblzma 0.4.9` | `G` | Copyright (c) 2016-2023 Alex Crichton and Portable-Network-Archive Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `liblzma-sys 0.4.11` | `G` | Copyright (c) 2016-2023 Alex Crichton and Portable-Network-Archive Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `lock_api 0.4.14` | `G` | Copyright (c) 2016 The Rust Project Developers<br>Copyright 2018 Amanieu d'Antras<br>Copyright 2016 Amanieu d'Antras | `LICENSE-APACHE`, `LICENSE-MIT` |
| `log 0.4.35` | `HGCM` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `memmap2 0.9.12` | `G` | Copyright [2015] [Dan Burkert]<br>Copyright (c) 2020 Yevhenii Reizner<br>Copyright (c) 2015 Dan Burkert | `LICENSE-APACHE`, `LICENSE-MIT` |
| `metal 0.29.0` | Lock only | Copyright (c) 2010 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `multimap 0.10.1` | `g` | Copyright (c) 2016 multimap developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ndarray 0.16.1` | `G` | Copyright (c) 2015 - 2021 Ulrik Sverdrup "bluss", Jim Turner, and ndarray developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `num-bigint 0.3.3` | `g` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `num-bigint 0.4.8` | `HGVRCMW` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `num-complex 0.4.6` | `G` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `num-conv 0.2.2` | Lock only | Copyright (c) Jacob Pratt | `LICENSE-Apache`, `LICENSE-MIT` |
| `num-derive 0.4.2` | `g` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `num-integer 0.1.47` | `HGVRCMW` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `num-iter 0.1.46` | `HG` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `num-traits 0.2.19` | `HGVRCMW` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `num_cpus 1.17.0` | `G` | Copyright (c) 2015-2025 Sean McArthur | `LICENSE-APACHE`, `LICENSE-MIT` |
| `nvtx 1.3.0` | `G` | *Cargo author · Spencer Imbleau* | `Cargo.toml` |
| `once_cell 1.21.4` | `HGVRCMW` | *Cargo author · Aleksey Kladov* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `once_cell_polyfill 1.70.2` | Lock only | Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `parking_lot 0.12.5` | `G` | Copyright (c) 2016 The Rust Project Developers<br>Copyright 2016 Amanieu d'Antras | `LICENSE-APACHE`, `LICENSE-MIT` |
| `parking_lot_core 0.9.12` | `G` | Copyright (c) 2016 The Rust Project Developers<br>Copyright 2016 Amanieu d'Antras | `LICENSE-APACHE`, `LICENSE-MIT` |
| `paste 1.0.15` | `hgvrcmw` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `pastey 0.2.3` | `g` | *Cargo authors · Aditya Kumar, David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `percent-encoding 2.3.2` | `HG` | Copyright (c) 2013-2025 The rust-url developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `pest 2.9.7` | Lock only | *Cargo author · Dragoș Tiselice* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `pest_stack_guard 1.0.1` | Lock only | Copyright 2026 Tomas Tauber | `LICENSE-APACHE`, `LICENSE-MIT` |
| `petgraph 0.7.1` | `g` | Copyright (c) 2015<br>Graphosaurus (c) by the petgraph project. | `LICENSE-APACHE`, `LICENSE-MIT` |
| `pkg-config 0.3.34` | `g` | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `postcard 1.2.0` | `HGVRCMW` | Copyright (c) 2019 Anthony James Munns | `LICENSE-APACHE`, `LICENSE-MIT` |
| `powerfmt 0.2.1` | Lock only | Copyright 2023 Jacob Pratt et al.<br>Copyright (c) 2023 Jacob Pratt et al. | `LICENSE-Apache`, `LICENSE-MIT` |
| `ppv-lite86 0.2.21` | `HGVRCMW` | Copyright 2019 The CryptoCorrosion Contributors<br>Copyright (c) 2019 The CryptoCorrosion Contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `prettyplease 0.2.37` | `g` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `primitive-types 0.12.2` | Lock only | Copyright 2020 Parity Technologies | `Cargo.toml`, `src/lib.rs` |
| `proc-macro-crate 3.5.0` | `hgvrcmw` | *Cargo author · Bastian Köcher* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `proc-macro2 1.0.107` | `hgvrcmw` | *Cargo authors · David Tolnay, Alex Crichton* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `proptest 1.12.0` | Lock only | Copyright (c) 2016 FullContact, Inc | `LICENSE-APACHE`, `LICENSE-MIT` |
| `psm 0.1.32` | Lock only | Copyright © 2018, Simonas Kazlauskas | `LICENSE-APACHE`, `LICENSE-MIT` |
| `puffin 0.19.1` | `G` | *Cargo author · Embark* | `Cargo.toml` |
| `quote 1.0.47` | `hgvrcmw` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand 0.10.5` | Lock only | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand 0.8.8` | `HGVRCMW` | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand 0.9.5` | `HGVRW` | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand_chacha 0.3.1` | `HGVRCMW` | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand_chacha 0.9.0` | `G` | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand_core 0.10.1` | Lock only | Copyright (c) 2018-2026 The Rand Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand_core 0.6.4` | `HGVRCMW` | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand_core 0.9.5` | `HGVRCMW` | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rand_xorshift 0.5.0` | Lock only | Copyright 2018 Developers of the Rand project<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rayon 1.12.0` | `G` | Copyright (c) 2010 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rayon-core 1.13.0` | `G` | Copyright (c) 2010 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ref-cast 1.0.27` | Lock only | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ref-cast-impl 1.0.27` | Lock only | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `regex 1.13.2` | `HG` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `regex-automata 0.4.19` | `HG` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `regex-syntax 0.8.12` | `HG` | Copyright (c) 2014 The Rust Project Developers<br>Copyright © 1991-2018 Unicode, Inc. All rights reserved. | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rlp 0.5.2` | Lock only | Copyright 2020 Parity Technologies | `Cargo.toml`, `src/lib.rs` |
| `rsa 0.9.10` | `HG` | *Cargo authors · RustCrypto Developers, dignifiedquire* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rustc_version 0.4.1` | `hgvrcmw` | Copyright (c) 2016 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rustversion 1.0.23` | `hgvrcmw` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `scopeguard 1.2.0` | `HG` | Copyright (c) 2016-2019 Ulrik Sverdrup "bluss" and scopeguard developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `semver 1.0.28` | `HGVRCMW` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde 1.0.230` | `HGVRCMW` | *Cargo authors · Erick Tryzelaar, David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde_core 1.0.230` | `HGVRCMW` | *Cargo authors · Erick Tryzelaar, David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde_derive 1.0.230` | `hgvrcmw` | *Cargo authors · Erick Tryzelaar, David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde_json 1.0.157` | `HGVRW` | `src/lexical` only. Copyright Alexander Huszagh. | `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde_spanned 0.6.9` | `HG` | Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde_with 3.25.0` | `HG` | Copyright (c) 2015 (no name given) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `serde_with_macros 3.25.0` | `hg` | Copyright (c) 2015 (no name given) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `sha2 0.10.6` [7fd6900c](https://github.com/risc0/RustCrypto-hashes/tree/7fd6900c4f637bd15ee2642dfa77110f8f1ad065) | `CM` | Copyright (c) 2006-2009 Graydon Hoare<br>Copyright (c) 2009-2013 Mozilla Foundation<br>Copyright (c) 2016 Artyom Pavlov | `LICENSE-APACHE`, `LICENSE-MIT` |
| `sha2 0.10.9` | `HGVRW` | Copyright (c) 2006-2009 Graydon Hoare<br>Copyright (c) 2009-2013 Mozilla Foundation<br>Copyright (c) 2016 Artyom Pavlov | `LICENSE-APACHE`, `LICENSE-MIT` |
| `shlex 1.3.0` | `g` | Copyright 2015 Nicholas Allegra (comex).<br>Copyright (c) 2015 Nicholas Allegra (comex). | `LICENSE-APACHE`, `LICENSE-MIT` |
| `shlex 2.0.1` | `g` | Copyright 2015 Nicholas Allegra (comex).<br>Copyright (c) 2015 Nicholas Allegra (comex). | `LICENSE-APACHE`, `LICENSE-MIT` |
| `simdutf8 0.1.5` | `HG` | *Cargo author · Hans Kratz* | `LICENSE-Apache`, `LICENSE-MIT` |
| `siphasher 1.0.5` | `G` | Copyright 2012-2016 The Rust Project Developers.<br>Copyright 2016-2026 Frank Denis. | `LICENSE-APACHE`, `LICENSE-MIT` |
| `smallvec 1.16.6` | `HG` | Copyright (c) 2018 The Servo Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `stable_deref_trait 1.2.1` | `HG` | Copyright (c) 2017 Robert Grosse | `LICENSE-APACHE`, `LICENSE-MIT` |
| `stacker 0.1.25` | Lock only | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `static_assertions 1.1.0` | `G` | Copyright (c) 2017 Nikolai Vazquez | `LICENSE-APACHE`, `LICENSE-MIT` |
| `syn 1.0.109` | `hgvrcmw` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `syn 2.0.119` | `hgvrcmw` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `syn 3.0.10` | `hgvrcmw` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `tar 0.4.46` | `g` | Copyright (c) The tar-rs Project Contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `tempfile 3.27.0` | `HG` | Copyright (c) 2015 Steven Allen<br>Copyright 2015 The Rust Project Developers. | `LICENSE-APACHE`, `LICENSE-MIT` |
| `thiserror 2.0.21` | `HGVRCMW` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `thiserror-impl 2.0.21` | `hgvrcmw` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `time 0.3.55` | Lock only | Copyright (c) Jacob Pratt et al. | `LICENSE-Apache`, `LICENSE-MIT` |
| `time-core 0.1.9` | Lock only | Copyright (c) Jacob Pratt et al. | `LICENSE-Apache`, `LICENSE-MIT` |
| `time-macros 0.2.32` | Lock only | Copyright (c) Jacob Pratt et al. | `LICENSE-Apache`, `LICENSE-MIT` |
| `toml 0.8.23` | `HG` | Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `toml_datetime 0.6.11` | `HG` | Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `toml_datetime 1.1.3+spec-1.1.0` | `hgvrcmw` | Copyright Individual contributors<br>Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `toml_edit 0.22.27` | `HG` | Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `toml_edit 0.25.21+spec-1.1.0` | `hgvrcmw` | Copyright Individual contributors<br>Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `toml_parser 1.1.7+spec-1.1.0` | `hgvrcmw` | Copyright Individual contributors<br>Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `toml_write 0.1.2` | `HG` | Copyright (c) Individual contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `typeid 1.0.3` | `G` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `typenum 1.20.1` | `HGVRCMW` | Copyright 2014 Paho Lurie-Gregg<br>Copyright (c) 2014 Paho Lurie-Gregg | `LICENSE-APACHE`, `LICENSE-MIT` |
| `typetag 0.2.23` | `G` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `typetag-impl 0.2.23` | `g` | *Cargo author · David Tolnay* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ucd-trie 0.1.8` | Lock only | Copyright (c) 2015 Andrew Gallant | `LICENSE-APACHE`, `LICENSE-MIT` |
| `uint 0.9.5` | Lock only | Copyright 2020 Parity Technologies | `Cargo.toml`, `src/lib.rs` |
| `unarray 0.1.4` | Lock only | `Copyright (c) [year] [fullname]` (template) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `unicode-width 0.2.3` | `G` | Copyright (c) 2015 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `unicode-xid 0.2.6` | `hgvrcmw` | Copyright (c) 2015 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ureq 2.12.1` | `HG` | Copyright (c) 2019 Martin Algesten<br>Copyright (c) 2015 The tiny-http Contributors<br>Copyright (c) 2015 The rust-chunked-transfer Contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `url 2.5.9` | `HG` | Copyright (c) 2013-2025 The rust-url developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `vek 0.15.10` | `G` | Copyright (c) 2017 Yoan Lecoq | `LICENSE-APACHE`, `LICENSE-MIT` |
| `wasm-bindgen 0.2.130` | `W` | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `wasm-bindgen-macro 0.2.130` | `w` | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `wasm-bindgen-macro-support 0.2.130` | `w` | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `wasm-bindgen-shared 0.2.130` | `W` | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `web-time 1.1.0` | Lock only | Copyright 2023 dAxpeDDa<br>Copyright (c) 2023 dAxpeDDa | `LICENSE-APACHE`, `LICENSE-MIT` |
| `windows-core 0.62.2` | Lock only | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows-implement 0.60.2` | Lock only | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows-interface 0.59.3` | Lock only | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows-link 0.101.0` | `hg` | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows-link 0.2.1` | `hg` | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows-result 0.4.1` | Lock only | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows-strings 0.5.1` | Lock only | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows-sys 0.101.0` | `hg` | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows-sys 0.59.0` | `g` | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows-sys 0.61.2` | `hg` | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows-targets 0.52.6` | `g` | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows_aarch64_gnullvm 0.52.6` | Lock only | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows_aarch64_msvc 0.52.6` | Lock only | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows_i686_gnu 0.52.6` | Lock only | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows_i686_gnullvm 0.52.6` | Lock only | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows_i686_msvc 0.52.6` | Lock only | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows_x86_64_gnu 0.52.6` | Lock only | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows_x86_64_gnullvm 0.52.6` | Lock only | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `windows_x86_64_msvc 0.52.6` | `g` | Copyright (c) Microsoft Corporation. | `license-apache-2.0`, `license-mit` |
| `wtns-file 0.1.5` | `G` | *Cargo author · Dmitry Vdovin* | `Cargo.toml` |
| `xattr 1.7.0` | Lock only | Copyright (c) 2015 Steven Allen | `LICENSE-APACHE`, `LICENSE-MIT` |
| `yaml-rust2 0.10.4` | `HG` | Copyright (c) 2015 Chen Yuheng<br>Copyright (c) 2023 Ethiraric<br>Copyright 2015, Yuheng Chen.<br>Copyright 2023, Ethiraric. | `Apache-LICENSE`, `MIT-LICENSE` |

### MIT packages

Licence text · [MIT](#mit)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `bincode 1.3.3` | `HGVRW` | Copyright (c) 2014 Ty Overby<br>Copyright (c) 2015 Andrew Gallant | `LICENSE.md` |
| `bitvec 1.1.1` | `G` | Copyright (c) 2018 myrrlyn (Alexander Payne) | `LICENSE.txt` |
| `block 0.1.6` | Lock only | *Cargo author · Steven Sheldon* | `Cargo.toml` |
| `byte-slice-cast 1.2.3` | Lock only | Copyright (c) 2017 Sebastian Dröge [contact omitted].<br>Copyright (C) 2017,2018 Sebastian Dröge [contact omitted] | `LICENSE` |
| `bytes 1.12.2` | `HGVRMW` | Copyright (c) 2018 Carl Lerche | `LICENSE` |
| `cargo_metadata 0.19.2` | `HG` | *Cargo author · Oliver Schneider* | `LICENSE-MIT` |
| `cfg_aliases 0.2.2` | `hgvrcmw` | Copyright (c) 2020 Katharos Technology | `LICENSE` |
| `console 0.15.11` | `G` | Copyright (c) 2017 Armin Ronacher [contact omitted] | `LICENSE` |
| `crunchy 0.2.4` | Lock only | Copyright 2017-2023 Eira Fransham. | `LICENSE` |
| `darling 0.20.11` | `hg` | Copyright (c) 2017 Ted Driggs | `LICENSE` |
| `darling 0.24.1` | `hg` | Copyright (c) 2017 Ted Driggs | `LICENSE` |
| `darling_core 0.20.11` | `hg` | Copyright (c) 2017 Ted Driggs | `LICENSE` |
| `darling_core 0.24.1` | `hg` | Copyright (c) 2017 Ted Driggs | `LICENSE` |
| `darling_macro 0.20.11` | `hg` | Copyright (c) 2017 Ted Driggs | `LICENSE` |
| `darling_macro 0.24.1` | `hg` | Copyright (c) 2017 Ted Driggs | `LICENSE` |
| `derive_more 2.1.1` | `HGVRCMW` | Copyright (c) 2016 Jelte Fennema | `LICENSE` |
| `derive_more-impl 2.1.1` | `hgvrcmw` | Copyright (c) 2016 Jelte Fennema | `LICENSE` |
| `docker-generate 0.1.3` | `HG` | *Cargo author · Sam* | `Cargo.toml` |
| `educe 0.6.0` | `hgvrcmw` | Copyright (c) 2023 magiclen.org (Ron Li) | `LICENSE` |
| `enum-ordinalize 4.4.2` | `hgvrcmw` | Copyright (c) 2023 magiclen.org (Ron Li) | `LICENSE` |
| `enum-ordinalize-derive 4.4.2` | `hgvrcmw` | Copyright (c) 2023 magiclen.org (Ron Li) | `LICENSE` |
| `funty 2.0.0` | `G` | Copyright (c) 2020 myrrlyn (Alexander Payne) | `LICENSE.txt` |
| `generic-array 0.14.9` | `HGVRCMW` | Copyright (c) 2015 Bartłomiej Kamiński | `LICENSE` |
| `include_bytes_aligned 0.1.4` | `HGVRCMW` | Holder unverified | `Cargo.toml` |
| `indicatif 0.17.11` | `G` | Copyright (c) 2017 Armin Ronacher [contact omitted] | `LICENSE` |
| `lazy-regex 3.6.2` | `HG` | Copyright (c) 2018 Canop | `LICENSE` |
| `lazy-regex-proc_macros 3.6.2` | `hg` | *Cargo author · Canop* | `Cargo.toml` |
| `libm 0.2.16` | `HGCM` | Copyright (c) 2018 Jorge Aparicio. See also the included source notices below. | `LICENSE.txt` |
| `libredox 0.1.25` | Lock only | Copyright (c) 2023 4lDO2 | `LICENSE` |
| `malloc_buf 0.0.6` | Lock only | *Cargo author · Steven Sheldon* | `Cargo.toml` |
| `merlin 3.0.0` | `HGVRCMW` | Copyright (c) 2018 Henry de Valence. | `LICENSE.txt` |
| `mint 0.5.9` | `G` | Copyright (c) 2017 Dzmitry Malyshau | `LICENSE` |
| `molecule 0.9.2` [90a83fc4](https://github.com/nervosnetwork/molecule/tree/90a83fc479116063311d3a5b712245b409aab70f) | `HGVRMW` | `Copyright (c) <year> <copyright holders>` (template). Cargo author · Nervos Core Dev | `LICENSE` |
| `molecule 0.9.2` [e2895756](https://github.com/nervosnetwork/molecule/tree/e2895756b66bc4935a31a2fa13420d869cc6c511) | `HGVW` | `Copyright (c) <year> <copyright holders>` (template). Cargo author · Nervos Core Dev | `LICENSE` |
| `no_std_strings 0.1.3` | `HGVRCMW` | Copyright (c) 2023 Chuck Liang | `LICENSE` |
| `nom 7.1.3` | `g` | Copyright (c) 2014-2019 Geoffroy Couprie | `LICENSE` |
| `number_prefix 0.4.0` | `G` | *Cargo author · Benjamin Sago* | `Cargo.toml` |
| `objc 0.2.7` | Lock only | Copyright (c) Steven Sheldon | `LICENSE.txt` |
| `phf 0.13.1` | `G` | Copyright (c) 2014-2022 Steven Fackler, Yuki Okushi | `LICENSE` |
| `phf_generator 0.13.1` | `g` | Copyright (c) 2014-2022 Steven Fackler, Yuki Okushi | `LICENSE` |
| `phf_macros 0.13.1` | `g` | Copyright (c) 2014-2022 Steven Fackler, Yuki Okushi | `LICENSE` |
| `phf_shared 0.13.1` | `G` | Copyright (c) 2014-2022 Steven Fackler, Yuki Okushi | `LICENSE` |
| `radium 0.7.0` | `G` | Copyright (c) 2019 kneecaw (Nika Layzell) | `LICENSE.txt` |
| `redox_syscall 0.5.18` | Lock only | Copyright (c) 2017 Redox OS Developers | `LICENSE` |
| `redox_users 0.5.3` | Lock only | Copyright (c) 2017 Jose Narvaez | `LICENSE` |
| `ringbuffer 0.15.0` | `G` | Copyright (c) 2022 Victor Roest and Jonathan Dönszelmann | `LICENSE` |
| `ruint 1.21.1` | `HGVRCMW` | *Cargo author · Remco Bloemen* | `Cargo.toml` |
| `ruint-macro 1.2.1` | `hgvrcmw` | *Cargo author · Remco Bloemen* | `Cargo.toml` |
| `ruzstd 0.7.3` | `G` | Copyright (c) 2019 Moritz Borcherding | `LICENSE` |
| `schemars 0.9.0` | Lock only | Copyright (c) 2019 Graham Esau<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE` |
| `schemars 1.2.3` | Lock only | Copyright (c) 2019 Graham Esau<br>Copyright (c) 2014 The Rust Project Developers | `LICENSE` |
| `simd-adler32 0.3.10` | `G` | Copyright (c) [2021] [Marvin Countryman] | `LICENSE.md` |
| `slab 0.4.12` | Lock only | Copyright (c) 2019 Carl Lerche | `LICENSE` |
| `spin 0.9.9` | `HGVRCMW` | Copyright (c) 2014 Mathijs van de Nes | `LICENSE` |
| `stability 0.2.1` | `hgvrcmw` | Copyright (c) 2020 Stephen M. Coakley | `LICENSE` |
| `strsim 0.11.1` | `HGV` | Copyright (c) 2015 Danny Guo<br>Copyright (c) 2016 Titus Wormer [contact omitted]<br>Copyright (c) 2018 Akash Kurdekar | `LICENSE` |
| `strum 0.27.2` | `HG` | Copyright (c) 2019 Peter Glotfelty | `LICENSE` |
| `strum_macros 0.27.2` | `hg` | Copyright (c) 2019 Peter Glotfelty | `LICENSE` |
| `synstructure 0.14.0` | `hg` | Copyright 2016 Nika Layzell | `LICENSE` |
| `tap 1.0.1` | `G` | Copyright (c) 2017 Elliot Linder [contact omitted] | `LICENSE.txt` |
| `tracing 0.1.44` | `HGVRCMW` | Copyright (c) 2019 Tokio Contributors | `LICENSE` |
| `tracing-attributes 0.1.32` | `hgvrcmw` | Copyright (c) 2019 Tokio Contributors | `LICENSE` |
| `tracing-core 0.1.37` | `HGVRCMW` | Copyright (c) 2019 Tokio Contributors<br>Copyright (c) 2014 Mathijs van de Nes | `LICENSE` |
| `tracing-subscriber 0.2.25` | `HGCM` | Copyright (c) 2019 Tokio Contributors | `LICENSE` |
| `twox-hash 1.6.3` | `G` | Copyright (c) 2015 Jake Goulding | `LICENSE.txt` |
| `typed-arena 2.0.2` | `G` | Copyright (c) 2018 The typed-arena developers | `LICENSE` |
| `valuable 0.1.1` | Lock only | Holder unverified | `Cargo.toml` |
| `which 4.4.2` | `g` | Copyright (c) 2015 fangyuanziti | `LICENSE.txt` |
| `winnow 0.7.15` | `HG` | Holder unverified | `LICENSE-MIT` |
| `winnow 1.0.5` | `hgvrcmw` | Holder unverified | `LICENSE-MIT` |
| `wyz 0.5.1` | `G` | Copyright (c) 2018 myrrlyn (Alexander Payne) | `LICENSE.txt` |
| `zmij 1.0.23` | `HGVRW` | *Cargo author · David Tolnay* | `LICENSE-MIT` |

### MIT/Apache-2.0 packages

Licence text · [MIT](#mit), [Apache-2.0](#apache-20)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `ark-crypto-primitives 0.5.1` | `HGVRCMW` | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-crypto-primitives-macros 0.5.0` | `hgvrcmw` | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ff 0.3.0` | Lock only | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ff 0.4.2` | Lock only | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ff-asm 0.3.0` | Lock only | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ff-asm 0.4.2` | Lock only | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ff-macros 0.3.0` | Lock only | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-ff-macros 0.4.2` | Lock only | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-groth16 0.5.0` | `HGVRCMW` | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-r1cs-std 0.5.0` | Lock only | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-relations 0.5.1` | `HGVRCMW` | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-serialize 0.3.0` | Lock only | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-serialize 0.4.2` | Lock only | Copyright 2022 arkworks contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-snark 0.5.1` | `HGVRCMW` | *Cargo author · arkworks contributors* | `Cargo.toml` |
| `ark-std 0.3.0` | Lock only | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-std 0.4.0` | Lock only | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-std 0.5.0` | `HGVRCMW` | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ark-std 0.6.0` | Lock only | *Cargo author · arkworks contributors* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `arraydeque 0.5.1` | `HG` | Copyright (c) 2018 Andy Lok [contact omitted] | `LICENSE` |
| `bitflags 1.3.2` | `G` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `bs58 0.5.1` | Lock only | Copyright (c) 2016 The roaring-rs developers. | `LICENSE-APACHE`, `LICENSE-MIT` |
| `core_detect 1.0.0` | `HG` | Copyright (c) 2017-2020 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `derivative 2.2.0` | `hgvrcmw` | Copyright (c) 2016 Martin Carton<br>Copyright 2016 The serde Developers. | `LICENSE-APACHE`, `LICENSE-MIT` |
| `downcast-rs 1.2.1` | `HGVRCMW` | Copyright (c) 2020 Ashish Myles and contributors | `LICENSE-APACHE`, `LICENSE-MIT` |
| `elf 0.7.4` | `HGVRCMW` | Copyright 2016 Christopher Cole<br>Copyright (c) 2016 Christopher Cole | `LICENSE-APACHE`, `LICENSE-MIT` |
| `fallible-iterator 0.3.0` | `G` | Copyright (c) 2015 The rust-openssl-verify Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ff 0.13.1` | `HGVRCMW` | Copyright (c) 2017 Sean Bowe | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ff_derive 0.13.1` | `g` | *Cargo authors · Sean Bowe, Jack Grigg* | `Cargo.toml` |
| `filetime 0.2.30` | `g` | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `foreign-types 0.5.0` | Lock only | Copyright (c) 2017 The foreign-types Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `foreign-types-macros 0.2.4` | Lock only | Copyright (c) 2017 The foreign-types Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `foreign-types-shared 0.3.1` | Lock only | Copyright (c) 2017 The foreign-types Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `group 0.13.0` | `HGVRCMW` | Copyrights in the "group" library are retained by their contributors. | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ident_case 1.0.1` | `hg` | Copyright 2017 Serde Developers | `LICENSE` |
| `itertools 0.10.5` | `G` | Copyright (c) 2015 (no name given) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `matrixmultiply 0.3.11` | `G` | Copyright (c) 2016 - 2023 Ulrik Sverdrup "bluss"<br>Copyirhgt (c) 2018 R. Janis Goldschmidt<br>Copyright (c) 2021 DutchGhost [constparse.rs] | `LICENSE-APACHE`, `LICENSE-MIT` |
| `minimal-lexical 0.2.1` | `g` | Go-derived portion only. Copyright (c) 2009 The Go Authors. All rights reserved. | `LICENSE-APACHE`, `LICENSE-MIT`, `LICENSE.md` |
| `num-bigint-dig 0.8.6` | `HG` | Copyright (c) 2014 The Rust Project Developers<br>Copyright 2018 Stichting Organism<br>Copyright 2018 Friedel Ziegelmayer | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rawpointer 0.2.1` | `G` | Copyright (c) 2015<br>Copyright 2016-2019 bluss and rawpointer developers. | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rustc-demangle 0.1.28` | `G` | Copyright (c) 2014 Alex Crichton | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rustc-hex 2.1.0` | Lock only | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rustc_version 0.3.3` | Lock only | Copyright (c) 2016 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `semver 0.11.0` | Lock only | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `semver-parser 0.10.3` | Lock only | Copyright (c) 2016 Steve Klabnik | `LICENSE-APACHE`, `LICENSE-MIT` |
| `threadpool 1.8.1` | `G` | Copyright (c) 2014 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `version_check 0.9.5` | `hgvrcmw` | Copyright (c) 2017-2018 Sergio Benitez | `LICENSE-APACHE`, `LICENSE-MIT` |

### Apache-2.0 OR MIT packages

Licence text · [Apache-2.0](#apache-20), [MIT](#mit)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `addr2line 0.24.2` | `G` | Copyright (c) 2016-2018 The gimli Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `autocfg 1.5.1` | `hgvrcmw` | Copyright (c) 2018 Josh Stone | `LICENSE-APACHE`, `LICENSE-MIT` |
| `base16ct 0.2.0` | `HGVRCMW` | Copyright (c) 2014 Steve "Sc00bz" Thomas [contact omitted]<br>Copyright (c) 2022 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `base64ct 1.8.3` | `HG` | Copyright (c) 2014 Steve "Sc00bz" Thomas [contact omitted]<br>Copyright (c) 2021-2025 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `bit-vec 0.8.0` | `HGVRW` | Copyright (c) 2023 The Rust Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `const-oid 0.9.6` | `HGVRCMW` | Copyright (c) 2020-2022 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `crypto-bigint 0.5.2` [8b303042](https://github.com/risc0/RustCrypto-crypto-bigint/tree/8b30304277cfe553b51a78a0e693f48bbb059eb3) | `CM` | Copyright (c) 2021 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `crypto-bigint 0.5.5` | `HGVRW` | Copyright (c) 2021 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `der 0.7.10` | `HGVRCMW` | Copyright (c) 2020-2023 The RustCrypto Project Developers<br>Copyright (c) 2016 The humantime Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `ecdsa 0.16.9` | `HGVRCMW` | Copyright 2018-2022 RustCrypto Developers<br>Copyright (c) 2018-2022 RustCrypto Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `elliptic-curve 0.13.8` | `HGVRCMW` | Copyright (c) 2020-2022 RustCrypto Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `encode_unicode 1.0.0` | Lock only | Copyright 2018-2020 Torbjørn Birch Moltu<br>Copyright 2016-2022 Torbjørn Birch Moltu<br>Copyright 2018 Aljoscha Meyer<br>Copyright 2018-2019 Torbjørn Birch Moltu | `LICENSE-APACHE`, `LICENSE-MIT` |
| `equivalent 1.0.3` | `HGvrcmw` | Copyright (c) 2016--2023 (no name given) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `fastrand 2.5.0` | `HG` | *Cargo author · Stjepan Glavina* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `idna_adapter 1.2.2` | `HG` | Copyright (c) The rust-url developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `indexmap 1.9.3` | Lock only | Copyright (c) 2016--2017 (no name given) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `indexmap 2.15.0` | `HGvrcmw` | Copyright (c) 2016--2017 (no name given) | `LICENSE-APACHE`, `LICENSE-MIT` |
| `k256 0.13.3` [ff5d67b0](https://github.com/risc0/RustCrypto-elliptic-curves/tree/ff5d67b095cfcc2569b7789f2079ed87ef2c7756) | `CM` | Copyright (c) 2020-2024 RustCrypto Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `k256 0.13.4` | `HGVRW` | Copyright (c) 2020-2024 RustCrypto Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `keccak 0.1.6` | `HGVRCMW` | Copyright (c) 2018-2022 RustCrypto Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `multiversion_no_op 1.0.0` | `hg` | Copyright Mozilla Foundation | `LICENSE-APACHE`, `LICENSE-MIT` |
| `object 0.36.7` | `G` | Copyright (c) 2015 The Gimli Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `object 0.39.1` | Lock only | Copyright (c) 2015 The Gimli Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `pem-rfc7468 0.7.0` | `HG` | Copyright (c) 2021 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `pin-project-lite 0.2.19` | `HGVRCMW` | Holder unverified | `LICENSE-APACHE`, `LICENSE-MIT` |
| `pkcs1 0.7.5` | `HG` | Copyright (c) 2021-2023 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `pkcs8 0.10.2` | `HG` | Copyright (c) 2020-2023 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `portable-atomic 1.15.0` | `G` | Holder unverified | `LICENSE-APACHE`, `LICENSE-MIT` |
| `portable-atomic-util 0.2.8` | Lock only | Holder unverified | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rfc6979 0.4.0` | `HGVRCMW` | Copyright 2018-2022 RustCrypto Developers<br>Copyright (c) 2018-2022 RustCrypto Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `rustc-hash 2.1.4` | `g` | *Cargo author · The Rust Project Developers* | `LICENSE-APACHE`, `LICENSE-MIT` |
| `sec1 0.7.3` | `HGVRCMW` | Copyright (c) 2021-2022 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `signature 2.2.0` | `HGVRCMW` | Copyright (c) 2018-2023 RustCrypto Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `spki 0.7.3` | `HG` | Copyright (c) 2021-2023 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `utf8_iter 1.1.0` | `HG` | Copyright Mozilla Foundation | `LICENSE-APACHE`, `LICENSE-MIT` |
| `utf8parse 0.2.2` | `HGV` | Copyright (c) 2016 Joe Wilm | `LICENSE-APACHE`, `LICENSE-MIT` |
| `utf_types 1.0.0` | `HG` | Copyright Mozilla Foundation | `LICENSE-APACHE`, `LICENSE-MIT` |
| `zeroize 1.9.2` | `HGVRCMW` | Copyright (c) 2018-2026 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |
| `zeroize_derive 1.5.0` | `hgvrcmw` | Copyright (c) 2019-2026 The RustCrypto Project Developers | `LICENSE-APACHE`, `LICENSE-MIT` |

### Apache-2.0 packages

Licence text · [Apache-2.0](#apache-20)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `approx 0.5.1` | `G` | Copyright 2015 Brendan Zabarauskas | `LICENSE` |
| `blst 0.3.17` | `G` | Copyright Supranational LLC | `Cargo.toml`, `src/lib.rs` |
| `borsh-derive 1.9.0` | `hgvrcmw` | Copyright 2019 Near | `LICENSE-APACHE`, `LICENSE-MIT` |
| `clang-sys 1.9.1` | `g` | *Cargo author · Kyle Mayes* | `LICENSE.txt` |
| `parity-scale-codec 3.8.0` | Lock only | Copyright 2017-2018 Parity Technologies<br>Copyright (C) 2023 Parity Technologies (UK) Ltd.<br>Copyright 2017-2024 Parity Technologies<br>Copyright 2017, 2018 Parity Technologies<br>Copyright (C) Parity Technologies (UK) Ltd.<br>Copyright 2021 Parity Technologies<br>Copyright 2017-2021 Parity Technologies<br>Copyright (C) 2021 Parity Technologies (UK) Ltd. | `LICENSE` |
| `parity-scale-codec-derive 3.8.0` | Lock only | Copyright 2017, 2018 Parity Technologies<br>Copyright 2017-2021 Parity Technologies<br>Copyright (C) 2021 Parity Technologies (UK) Ltd.<br>Copyright 2019 Parity Technologies<br>Copyright 2018-2020 Parity Technologies | `Cargo.toml`, `src/lib.rs` |
| `prost 0.13.5` | `HG` | Copyright 2022 Dan Burkert & Tokio Contributors | `LICENSE` |
| `prost-build 0.13.5` | `g` | Copyright 2017 Dan Burkert | `LICENSE` |
| `prost-derive 0.13.5` | `hg` | Copyright 2017 Dan Burkert | `LICENSE` |
| `prost-types 0.13.5` | `g` | Copyright 2017 Dan Burkert | `LICENSE` |
| `risc0-bigint2 1.4.14` | `CM` | Copyright 2025 RISC Zero, Inc. | `Cargo.toml`, Rust source headers |
| `risc0-binfmt 3.0.6` | `HGVRCMW` | Copyright 2025 RISC Zero, Inc.<br>Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-build 3.0.7` | `HG` | Copyright 2025 RISC Zero, Inc.<br>Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-build-kernel 2.0.1` | `g` | Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-circuit-keccak 4.1.0` | `HGVRCMW` | Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc.<br>Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-circuit-keccak-sys 4.1.0` | `G` | Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-circuit-recursion 4.1.0` | `HGVRCMW` | Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc.<br>Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-circuit-recursion-control-zkrs 4.1.0` | `G` | Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-circuit-recursion-sys 4.1.0` | `G` | Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-circuit-recursion-zkrs 4.1.0` | `G` | Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-circuit-rv32im 4.1.0` | `HGVRCMW` | Copyright 2025 RISC Zero, Inc.<br>Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-circuit-rv32im-sys 4.1.0` | `G` | Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-core 3.0.2` | `HGVRCMW` | Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc.<br>Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-groth16 3.0.6` | `HGVRCMW` | Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc.<br>Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-groth16-sys 0.1.0` | `G` | Copyright 2025 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-sys 1.5.1` | `G` | Copyright 2022 Risc0, Inc.<br>Copyright 2023 Risc0, Inc.<br>Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-zkos-v1compat 2.2.3` | `HGVRCMW` | Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-zkp 3.0.6` | `HGVRCMW` | Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc.<br>Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-zkvm 3.1.0` | `HGVRCMW` | Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc.<br>Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `risc0-zkvm-platform 2.2.3` | `HGVRCMW` | Copyright 2024 RISC Zero, Inc.<br>Copyright 2025 RISC Zero, Inc.<br>Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/lib.rs` |
| `rrs-lib 0.1.0` | `HGVRCMW` | Copyright 2021 Gregory Chadwick [contact omitted] | `Cargo.toml`, `src/instruction_executor.rs` |
| `rzup 0.5.2` | `HG` | Copyright 2025 RISC Zero, Inc.<br>Copyright 2026 RISC Zero, Inc. | `Cargo.toml`, `src/env.rs` |
| `sppark 0.1.16` | `G` | Copyright Supranational LLC | `Cargo.toml`, `src/lib.rs` |

### Unicode-3.0 packages

Licence text · [Unicode-3.0](#unicode-30)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `icu_collections 2.4.0` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `icu_locale_core 2.4.0` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `icu_normalizer 2.4.0` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `icu_normalizer_data 2.4.0` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `icu_properties 2.4.0` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `icu_properties_data 2.4.0` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `icu_provider 2.4.0` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `litemap 0.8.3` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `potential_utf 0.1.6` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `tinystr 0.8.5` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `writeable 0.6.4` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `yoke 0.8.4` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `yoke-derive 0.8.4` | `hg` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `zerofrom 0.1.8` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `zerofrom-derive 0.1.8` | `hg` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `zerotrie 0.2.5` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `zerovec 0.11.9` | `HG` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |
| `zerovec-derive 0.11.7` | `hg` | Copyright © 2020-2024 Unicode, Inc. | `LICENSE` |

### Unlicense OR MIT packages

Licence text · [Unlicense](#unlicense), [MIT](#mit)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `aho-corasick 1.1.5` | `HG` | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |
| `byteorder 1.5.1` | `HGVRCMW` | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |
| `jiff 0.2.46` | Lock only | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |
| `jiff 1.1.1` | Lock only | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |
| `jiff-core 0.1.8` | Lock only | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |
| `jiff-core 1.1.1` | Lock only | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |
| `jiff-static 0.2.46` | Lock only | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |
| `jiff-static 1.1.1` | Lock only | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |
| `jiff-tzdb 0.1.10` | Lock only | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |
| `jiff-tzdb 1.0.0` | Lock only | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |
| `jiff-tzdb-platform 0.1.3` | Lock only | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |
| `jiff-tzdb-platform 1.0.0` | Lock only | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |
| `memchr 2.8.4` | `HGVRW` | Copyright (c) 2015 Andrew Gallant | `LICENSE-MIT`, `UNLICENSE` |

### Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT packages

Licence text · [Apache-2.0](#apache-20), [LLVM-exception](#llvm-exception), [MIT](#mit)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `linux-raw-sys 0.12.1` | `HG` | Copyrights in the `linux-raw-sys` project are retained by their contributors. | `LICENSE-APACHE`, `LICENSE-Apache-2.0_WITH_LLVM-exception`, `LICENSE-MIT` |
| `linux-raw-sys 0.4.15` | Lock only | Copyrights in the `linux-raw-sys` project are retained by their contributors. | `LICENSE-APACHE`, `LICENSE-Apache-2.0_WITH_LLVM-exception`, `LICENSE-MIT` |
| `rustix 0.38.44` | `g` | Copyrights in the `rustix` project are retained by their contributors. | `LICENSE-APACHE`, `LICENSE-Apache-2.0_WITH_LLVM-exception`, `LICENSE-MIT` |
| `rustix 1.1.6` | `HG` | Copyrights in the `rustix` project are retained by their contributors. | `LICENSE-APACHE`, `LICENSE-Apache-2.0_WITH_LLVM-exception`, `LICENSE-MIT` |
| `wasi 0.11.1+wasi-snapshot-preview1` | Lock only | *Cargo author · The Cranelift Project Developers* | `LICENSE-APACHE`, `LICENSE-Apache-2.0_WITH_LLVM-exception`, `LICENSE-MIT` |
| `wasip2 1.0.4+wasi-0.2.12` | Lock only | Holder unverified | `LICENSE-APACHE`, `LICENSE-Apache-2.0_WITH_LLVM-exception`, `LICENSE-MIT` |
| `wit-bindgen 0.57.1` | Lock only | *Cargo author · Alex Crichton* | `LICENSE-APACHE`, `LICENSE-Apache-2.0_WITH_LLVM-exception`, `LICENSE-MIT` |

### Zlib packages

Licence text · [Zlib](#zlib)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `const_format 0.2.37` | Lock only | Copyright (c) 2020 Matias Rodriguez. | `LICENSE-ZLIB.md` |
| `const_format_proc_macros 0.2.37` | Lock only | Copyright (c) 2020 Matias Rodriguez. | `LICENSE-ZLIB.md` |
| `foldhash 0.1.5` | `HG` | Copyright (c) 2024 Orson Peters | `LICENSE` |
| `konst 0.2.20` | Lock only | Copyright (c) 2021 Matias Rodriguez. | `LICENSE-ZLIB.md` |
| `konst_macro_rules 0.2.19` | Lock only | Copyright (c) 2021 Matias Rodriguez. | `LICENSE-ZLIB.md` |
| `zlib-rs 0.6.9` | Lock only | (C) 2024 Trifecta Tech Foundation | `LICENSE` |

### LGPL-3.0-only packages

Licence text · [LGPL-3.0-only](#lgpl-30-only)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `malachite 0.4.22` | `G` | Copyright © 2025 Mikhail Hogrefe | `Cargo.toml`, `src/lib.rs` |
| `malachite-base 0.4.22` | `G` | Copyright © 2025 Mikhail Hogrefe | `Cargo.toml`, `src/lib.rs` |
| `malachite-float 0.4.22` | `G` | Copyright © 2025 Mikhail Hogrefe | `Cargo.toml`, `src/lib.rs` |
| `malachite-nz 0.4.22` | `G` | Copyright © 2025 Mikhail Hogrefe | `Cargo.toml`, `src/lib.rs` |
| `malachite-q 0.4.22` | `G` | Copyright © 2025 Mikhail Hogrefe | `Cargo.toml`, `src/lib.rs` |

### Zlib OR Apache-2.0 OR MIT packages

Licence text · [Zlib](#zlib), [Apache-2.0](#apache-20), [MIT](#mit)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `bytemuck 1.25.2` | `HGVRCMW` | Copyright (c) 2019 Daniel "Lokathor" Gee. | `LICENSE-APACHE`, `LICENSE-MIT`, `LICENSE-ZLIB` |
| `bytemuck_derive 1.12.1` | `hgvrcmw` | Copyright (c) 2019 Daniel "Lokathor" Gee. | `LICENSE-APACHE`, `LICENSE-MIT`, `LICENSE-ZLIB` |
| `safe_arch 0.7.4` | `G` | Copyright (c) 2023 Daniel "Lokathor" Gee.<br>Copyright (c) 2020 Daniel "Lokathor" Gee. | `LICENSE-APACHE.md`, `LICENSE-MIT.md`, `LICENSE-ZLIB.md` |
| `tinyvec 1.13.3` | Lock only | Copyright (c) 2019 Daniel "Lokathor" Gee. | `LICENSE-APACHE.md`, `LICENSE-MIT.md`, `LICENSE-ZLIB.md` |
| `wide 0.7.33` | `G` | Copyright (c) 2020 Daniel "Lokathor" Gee. | `LICENSE-ZLIB.md` |

### MPL-2.0 packages

Licence text · [MPL-2.0](#mpl-20)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `fastrlp 0.3.1` | Lock only | Holder unverified | `LICENSE` |
| `fastrlp 0.4.0` | Lock only | Holder unverified | `LICENSE` |
| `option-ext 0.2.0` | `HG` | *Cargo author · Simon Ochsenreither* | `LICENSE.txt` |

### Apache-2.0/MIT packages

Licence text · [Apache-2.0](#apache-20), [MIT](#mit)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `cexpr 0.6.0` | `g` | (C) Copyright 2016 Jethro G. Beekman | `LICENSE-APACHE`, `LICENSE-MIT` |
| `impl-trait-for-tuples 0.2.3` | Lock only | *Cargo author · Bastian Köcher* | `Cargo.toml` |

### BSD-2-Clause OR Apache-2.0 OR MIT packages

Licence text · [BSD-2-Clause](#bsd-2-clause), [Apache-2.0](#apache-20), [MIT](#mit)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `zerocopy 0.8.66` | `HGVRCMW` | Copyright 2023 The Fuchsia Authors<br>Copyright 2019 The Fuchsia Authors. | `LICENSE-APACHE`, `LICENSE-BSD`, `LICENSE-MIT` |
| `zerocopy-derive 0.8.66` | Lock only | Copyright 2023 The Fuchsia Authors<br>Copyright 2019 The Fuchsia Authors. | `LICENSE-APACHE`, `LICENSE-BSD`, `LICENSE-MIT` |

### BSD-3-Clause packages

Licence text · [BSD-3-Clause](#bsd-3-clause)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `bindgen 0.72.1` | `g` | Copyright (c) 2013, Jyun-Yan You. All rights reserved. | `LICENSE` |
| `subtle 2.6.1` | `HGVRCMW` | Copyright (c) 2016-2017 Isis Agora Lovecruft, Henry de Valence. All rights reserved.<br>Copyright (c) 2016-2024 Isis Agora Lovecruft. All rights reserved. | `LICENSE` |

### BSD-3-Clause OR MIT OR Apache-2.0 packages

Licence text · [BSD-3-Clause](#bsd-3-clause), [MIT](#mit), [Apache-2.0](#apache-20)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `num_enum 0.7.6` | `HGVRCMW` | Copyright (c) 2018, Daniel Wagner-Hall. All rights reserved. | `LICENSE-APACHE`, `LICENSE-BSD`, `LICENSE-MIT` |
| `num_enum_derive 0.7.6` | `hgvrcmw` | Copyright (c) 2018, Daniel Wagner-Hall. All rights reserved. | `LICENSE-APACHE`, `LICENSE-BSD`, `LICENSE-MIT` |

### MIT OR Apache-2.0 OR LGPL-2.1-or-later packages

Licence text · [MIT](#mit), [Apache-2.0](#apache-20), [LGPL-2.1-or-later](#lgpl-21-or-later)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `r-efi 5.3.0` | Lock only | Copyright (C) 2017-2023 Red Hat, Inc.<br>Copyright (C) 2019-2023 Microsoft Corporation<br>Copyright (C) 2022-2023 David Rheinsberg | `AUTHORS` |
| `r-efi 7.2.0` | Lock only | Copyright (C) 2017-2023 Red Hat, Inc.<br>Copyright (C) 2019-2023 Microsoft Corporation<br>Copyright (C) 2022-2023 David Rheinsberg | `AUTHORS` |

### (Apache-2.0 OR MIT) AND BSD-3-Clause packages

Licence text · [Apache-2.0](#apache-20), [MIT](#mit), [BSD-3-Clause](#bsd-3-clause)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `encoding_rs 0.8.44` | `HG` | Copyright Mozilla Foundation<br>Copyright © WHATWG (Apple, Google, Mozilla, Microsoft). | `LICENSE-APACHE`, `LICENSE-MIT`, `LICENSE-WHATWG` |

### (MIT OR Apache-2.0) AND Unicode-3.0 packages

Licence text · [MIT](#mit), [Apache-2.0](#apache-20), [Unicode-3.0](#unicode-30)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `unicode-ident 1.0.27` | `hgvrcmW` | Copyright © 1991-2023 Unicode, Inc. | `LICENSE-APACHE`, `LICENSE-MIT`, `LICENSE-UNICODE` |

### 0BSD packages

Licence text · [0BSD](#0bsd)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `managed 0.8.0` | `G` | Copyright (C) 2017 [contact omitted]. Cargo author · whitequark | `LICENSE-0BSD.txt` |

### 0BSD OR MIT OR Apache-2.0 packages

Licence text · [0BSD](#0bsd), [MIT](#mit), [Apache-2.0](#apache-20)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `adler2 2.0.1` | `G` | Copyright (C) Jonas Schievink [contact omitted] | `LICENSE-0BSD`, `LICENSE-APACHE`, `LICENSE-MIT` |

### Apache-2.0 / MIT packages

Licence text · [Apache-2.0](#apache-20), [MIT](#mit)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `fnv 1.0.7` | `hg` | Copyright (c) 2017 Contributors | `LICENSE-APACHE`, `LICENSE-MIT` |

### Apache-2.0 OR BSL-1.0 packages

Licence text · [Apache-2.0](#apache-20), [BSL-1.0](#bsl-10)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `ryu 1.0.23` | `G` | Copyright 2018 Ulf Adams | `LICENSE-APACHE`, `LICENSE-BOOST` |

### Apache-2.0 WITH LLVM-exception packages

Licence text · [Apache-2.0](#apache-20), [LLVM-exception](#llvm-exception)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `ar_archive_writer 0.5.5` | Lock only | Holder unverified | `LICENSE.txt` |

### ISC packages

Licence text · [ISC](#isc)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `libloading 0.8.9` | `g` | Copyright © 2015, Simonas Kazlauskas | `LICENSE` |

### MIT OR Zlib OR Apache-2.0 packages

Licence text · [MIT](#mit), [Zlib](#zlib), [Apache-2.0](#apache-20)

| Package and version | Builds | Copyright or author credit | Package files |
| --- | --- | --- | --- |
| `miniz_oxide 0.9.1` | `G` | Copyright 2013-2014 RAD Game Tools and Valve Software<br>Copyright 2010-2014 Rich Geldreich and Tenacious Software LLC<br>Copyright (c) 2017 Frommi<br>Copyright (c) 2017-2024 oyvindln<br>Copyright (c) 2020 Frommi | `LICENSE`, `LICENSE-APACHE.md`, `LICENSE-MIT.md`, `LICENSE-ZLIB.md` |

## Additional notices inside Rust packages

The available Rust sources contained no Apache `NOTICE` file. Several crates include separately credited code or data. The following entries preserve those notices alongside the package-level licences.

### RISC Zero and native libraries

- `risc0-zkvm 3.1.0/src/guest/memcpy.s` and `memset.s` credit musl libc at `37e18b7bf307fa4a8c745feebfcba54a0ba74f30`. Copyright © 2005-2020 Rich Felker, et al. [MIT](#mit). The crate’s `src/host/server/exec/profile.proto` carries Copyright 2016 Google Inc. All Rights Reserved. [Apache-2.0](#apache-20).
- `risc0-sys 1.5.1/cxx/vendor/nvtx3/nvToolsExt.h` carries Copyright 2009-2022 NVIDIA Corporation. All rights reserved. The copy in `nvtx 1.3.0/nvtx-sys/NVTX/c/include/nvtx3/nvToolsExt.h` carries Copyright 2009-2020 NVIDIA Corporation. All rights reserved. Both specify [Apache-2.0](#apache-20) with the [LLVM exception](#llvm-exception). `risc0-sys` also includes `cxx/vendor/nvtx3/nvtx3.hpp`, Copyright (c) 2020-2022, NVIDIA CORPORATION, under Apache-2.0.
- `risc0-sys 1.5.1/cxx/vendor/poolstl.hpp` carries Copyright (C) 2023 Adam Lugowski. Its alternatives are [BSD-2-Clause](#bsd-2-clause), [MIT](#mit) and the [Boost Software License](#bsl-10).
- `liblzma-sys 0.4.11/xz/COPYING` identifies the bundled liblzma library as [0BSD](#0bsd). Copyright (C) The XZ Utils authors and contributors. The same file describes separate terms for GNU getopt_long (LGPL-2.1-or-later), compression helper scripts (GPL-2.0-or-later) and build files (including [GPL-2.0-or-later](#gpl-20-or-later) and [GPL-3.0-or-later](#gpl-30)). Its licence files include `xz/COPYING.0BSD`, `xz/COPYING.LGPLv2.1`, `xz/COPYING.GPLv2` and `xz/COPYING.GPLv3`.

### Imported code and data

- `cfg_aliases 0.2.2/NOTICES.md` credits the [`tectonic_cfg_support::target_cfg!` macro](https://github.com/tectonic-typesetting/tectonic/blob/f2439b936470ad27bdf92882064bc4702ee01899/cfg_support/src/lib.rs#L166) for code used by `cfg_aliases!`. Its notice specifies [MIT](#mit).
- `glam 0.20.5/ATTRIBUTION.md` credits three [MIT](#mit) ports. DirectXMath, Copyright (c) 2011-2020 Microsoft Corp. Realtime Math, Copyright (c) 2018 Nicholas Frechette. GLM, Copyright (c) 2005 - G-Truc Creation.
- `tracing-core 0.1.37/src/spin/LICENSE` carries Copyright (c) 2014 Mathijs van de Nes, [MIT](#mit). `ureq 2.12.1/src/chunked` credits the tiny-http and rust-chunked-transfer contributors in `LICENSE-MIT` alongside `LICENSE-APACHE`.
- `regex-syntax 0.8.12/src/unicode_tables/LICENSE-UNICODE` contains the [earlier Unicode data terms](#unicode-data-files-and-software). The 18 crates listed under `Unicode-3.0` alone include the following notice in `LICENSE`.

```text
Portions of ICU4X may have been adapted from ICU4C and/or ICU4J.
ICU 1.8.1 to ICU 57.1 © 1995-2016 International Business Machines Corporation and others.
```

`gdbstub_arch 0.3.3` includes GDB XML files. The first copyright applies to `src/aarch64/core.xml` and `src/aarch64/fpu.xml`. The second applies to `src/riscv/rv32i.xml` and `src/riscv/rv64i.xml`. Each carries the same copying permission.

```text
Copyright (C) 2009-2022 Free Software Foundation, Inc.
Contributed by ARM Ltd.
Copyright (C) 2018-2024 Free Software Foundation, Inc.

Copying and distribution of this file, with or without modification,
are permitted in any medium without royalty provided the copyright
notice and this notice are preserved.
```

### Mathematical routines

`libm 0.2.16/LICENSE.txt` includes the following credits. The CORE-MATH implementation in `src/math/cbrt.rs` carries Copyright (c) 2021-2022 Alexei Sibidanov under [MIT](#mit).

```text
This Rust library contains the following copyrights:

    Copyright (c) 2018 Jorge Aparicio

Portions of this software are derived from third-party works licensed under
terms compatible with the above MIT license:

* musl libc https://www.musl-libc.org/. This library contains the following
  copyright:

      Copyright © 2005-2020 Rich Felker, et al.

* The CORE-MATH project https://core-math.gitlabpages.inria.fr/. CORE-MATH
  routines are available under the MIT license on a per-file basis.

The musl libc COPYRIGHT file also includes the following notice relevant to
math portions of the library:

------------------------------------------------------------------------------
Much of the math library code (src/math/* and src/complex/*) is
Copyright © 1993,2004 Sun Microsystems or
Copyright © 2003-2011 David Schultz or
Copyright © 2003-2009 Steven G. Kargl or
Copyright © 2003-2009 Bruce D. Evans or
Copyright © 2008 Stephen L. Moshier or
Copyright © 2017-2018 Arm Limited
and labelled as such in comments in the individual source files. All
have been licensed under extremely permissive terms.
------------------------------------------------------------------------------

Copyright notices are retained in src/* files where relevant.
```

Several `libm 0.2.16/src/math` files and `minimal-lexical 0.2.1/src/libm.rs` carry the following Sun notices. The source headers credit SunSoft and SunPro on different routines.

```text
Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
Developed at SunSoft, a Sun Microsystems, Inc. business.
Developed at SunPro, a Sun Microsystems, Inc. business.
Copyright (C) 2004 by Sun Microsystems, Inc. All rights reserved.
Copyright 2004 Sun Microsystems, Inc.  All Rights Reserved.

Permission to use, copy, modify, and distribute this
software is freely granted, provided that this notice
is preserved.
```

The `libm 0.2.16/src/math/exp2.rs` and `exp2f.rs` BSD notices have the following wording.

```text
Copyright (c) 2005 David Schultz [contact omitted]
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:
1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE AUTHOR AND CONTRIBUTORS ``AS IS'' AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED.  IN NO EVENT SHALL THE AUTHOR OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS
OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT
LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY
OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF
SUCH DAMAGE.
```

### Test fixtures and artwork

These notices belong to assets inside the dependency archives. The inventory verifies their presence in the dependency source archives. Executable inclusion is unverified.

- `circom-witnesscalc 0.2.1` includes [GPL version 3](#gpl-30) in `test_deps/iden3-circuits-authV2/LICENSE` and `test_deps/iden3-circuits-master/LICENSE`. Test sources credit Copyright 2018 0KIMS association.
- `petgraph 0.7.1/assets/LICENSE.md` identifies the Graphosaurus artwork separately from the crate.

```text
Graphosaurus (c) by the petgraph project.

Graphosaurus is licensed under a
Creative Commons Attribution-ShareAlike 4.0 International License.

You should have received a copy of the license along with this
work.  If not, see <http://creativecommons.org/licenses/by-sa/4.0/>.
```

The `petgraph` archive supplies the artwork notice and the licence URL. The CC BY-SA 4.0 legal code was not available at `assets/LICENSE.md` or elsewhere in that exact crate archive.

## Licence texts and notices

### MIT

Applies to rows identified as MIT and to MIT alternatives where applicable. The copyright notices in the tables accompany this text. The Node.js and Joyent notices in the `readable-stream` and `string_decoder` rows accompany identical MIT terms.

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### ISC

Applies to rows identified as ISC. The copyright notices in the tables accompany this text.

```text
Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

### BSD-2-Clause

Applies to rows identified as BSD-2-Clause. The copyright notices in the tables accompany this text.

```text
Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### 0BSD

Applies to rows identified as 0BSD where the wording matches, including all three `tslib` versions. Their `CopyrightNotice.txt` copies the Microsoft copyright and the terms below.

```text
Copyright (c) Microsoft Corporation.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

### Apache NOTICE for TypeScript 7.0.2

The complete notice below, with contact email addresses omitted, appears in both `app/node_modules/typescript/NOTICE.txt` and `app/node_modules/@typescript/typescript-win32-x64/NOTICE.txt`. The Apache-2.0 terms appear once in the licence texts.

```text
NOTICES AND INFORMATION
Do Not Translate or Localize

This software incorporates material from third parties.
Microsoft makes certain open source code available at https://3rdpartysource.microsoft.com,
or you may send a check or money order for US $5.00, including the product name,
the open source component name, platform, and version number, to:

Source Code Compliance Team
Microsoft Corporation
One Microsoft Way
Redmond, WA 98052
USA

Notwithstanding any other terms, you may reverse engineer this software to the extent
required to debug changes to any libraries licensed under the GNU Lesser General Public License.


------------------- DefinitelyTyped --------------------
This file is based on or incorporates material from the projects listed below (collectively "Third Party Code"). Microsoft is not the original author of the Third Party Code. The original copyright notice and the license, under which Microsoft received such Third Party Code, are set forth below. Such licenses and notices are provided for informational purposes only. Microsoft, not the third party, licenses the Third Party Code to you under the terms set forth in the EULA for the Microsoft Product. Microsoft reserves all other rights not expressly granted under this agreement, whether by implication, estoppel or otherwise.
DefinitelyTyped
This project is licensed under the MIT license. Copyrights are respective of each contributor listed at the beginning of each definition file. Provided for Informational Purposes Only

MIT License
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the ""Software""), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
--------------------------------------------------------------------------------------

------------------- Unicode --------------------
UNICODE, INC. LICENSE AGREEMENT - DATA FILES AND SOFTWARE

Unicode Data Files include all data files under the directories
http://www.unicode.org/Public/, http://www.unicode.org/reports/,
http://www.unicode.org/cldr/data/, http://source.icu-project.org/repos/icu/, and
http://www.unicode.org/utility/trac/browser/.

Unicode Data Files do not include PDF online code charts under the
directory http://www.unicode.org/Public/.

Software includes any source code published in the Unicode Standard
or under the directories
http://www.unicode.org/Public/, http://www.unicode.org/reports/,
http://www.unicode.org/cldr/data/, http://source.icu-project.org/repos/icu/, and
http://www.unicode.org/utility/trac/browser/.

NOTICE TO USER: Carefully read the following legal agreement.
BY DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING UNICODE INC.'S
DATA FILES ("DATA FILES"), AND/OR SOFTWARE ("SOFTWARE"),
YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT.
IF YOU DO NOT AGREE, DO NOT DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE
THE DATA FILES OR SOFTWARE.

COPYRIGHT AND PERMISSION NOTICE

Copyright (c) 1991-2017 Unicode, Inc. All rights reserved.
Distributed under the Terms of Use in http://www.unicode.org/copyright.html.

Permission is hereby granted, free of charge, to any person obtaining
a copy of the Unicode data files and any associated documentation
(the "Data Files") or Unicode software and any associated documentation
(the "Software") to deal in the Data Files or Software
without restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, and/or sell copies of
the Data Files or Software, and to permit persons to whom the Data Files
or Software are furnished to do so, provided that either
(a) this copyright and permission notice appear with all copies
of the Data Files or Software, or
(b) this copyright and permission notice appear in associated
Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF
ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT OF THIRD PARTY RIGHTS.
IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS
NOTICE BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL
DAMAGES, OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE,
DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THE DATA FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder
shall not be used in advertising or otherwise to promote the sale,
use or other dealings in these Data Files or Software without prior
written authorization of the copyright holder.
-------------------------------------------------------------------------------------

-------------------Document Object Model-----------------------------
DOM

W3C License
This work is being provided by the copyright holders under the following license.
By obtaining and/or copying this work, you (the licensee) agree that you have read, understood, and will comply with the following terms and conditions.
Permission to copy, modify, and distribute this work, with or without modification, for any purpose and without fee or royalty is hereby granted, provided that you include the following
on ALL copies of the work or portions thereof, including modifications:
* The full text of this NOTICE in a location viewable to users of the redistributed or derivative work.
* Any pre-existing intellectual property disclaimers, notices, or terms and conditions. If none exist, the W3C Software and Document Short Notice should be included.
* Notice of any changes or modifications, through a copyright statement on the new code or document such as "This software or document includes material copied from or derived
from [title and URI of the W3C document]. Copyright © [YEAR] W3C® (MIT, ERCIM, Keio, Beihang)."
Disclaimers
THIS WORK IS PROVIDED "AS IS," AND COPYRIGHT HOLDERS MAKE NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO, WARRANTIES OF MERCHANTABILITY OR
FITNESS FOR ANY PARTICULAR PURPOSE OR THAT THE USE OF THE SOFTWARE OR DOCUMENT WILL NOT INFRINGE ANY THIRD PARTY PATENTS, COPYRIGHTS, TRADEMARKS OR OTHER RIGHTS.
COPYRIGHT HOLDERS WILL NOT BE LIABLE FOR ANY DIRECT, INDIRECT, SPECIAL OR CONSEQUENTIAL DAMAGES ARISING OUT OF ANY USE OF THE SOFTWARE OR DOCUMENT.
The name and trademarks of copyright holders may NOT be used in advertising or publicity pertaining to the work without specific, written prior permission.
Title to copyright in this work will at all times remain with copyright holders.

---------

DOM
Copyright © 2018 WHATWG (Apple, Google, Mozilla, Microsoft). This work is licensed under a Creative Commons Attribution 4.0 International License: Attribution 4.0 International
=======================================================================
Creative Commons Corporation ("Creative Commons") is not a law firm and does not provide legal services or legal advice. Distribution of Creative Commons public licenses does not create a lawyer-client or other relationship. Creative Commons makes its licenses and related information available on an "as-is" basis. Creative Commons gives no warranties regarding its licenses, any material licensed under their terms and conditions, or any related information. Creative Commons disclaims all liability for damages resulting from their use to the fullest extent possible. Using Creative Commons Public Licenses Creative Commons public licenses provide a standard set of terms and conditions that creators and other rights holders may use to share original works of authorship and other material subject to copyright and certain other rights specified in the public license below. The following considerations are for informational purposes only, are not exhaustive, and do not form part of our licenses. Considerations for licensors: Our public licenses are intended for use by those authorized to give the public permission to use material in ways otherwise restricted by copyright and certain other rights. Our licenses are irrevocable. Licensors should read and understand the terms and conditions of the license they choose before applying it. Licensors should also secure all rights necessary before applying our licenses so that the public can reuse the material as expected. Licensors should clearly mark any material not subject to the license. This includes other CC- licensed material, or material used under an exception or limitation to copyright. More considerations for licensors:

wiki.creativecommons.org/Considerations_for_licensors Considerations for the public: By using one of our public licenses, a licensor grants the public permission to use the licensed material under specified terms and conditions. If the licensor's permission is not necessary for any reason--for example, because of any applicable exception or limitation to copyright--then that use is not regulated by the license. Our licenses grant only permissions under copyright and certain other rights that a licensor has authority to grant. Use of the licensed material may still be restricted for other reasons, including because others have copyright or other rights in the material. A licensor may make special requests, such as asking that all changes be marked or described. Although not required by our licenses, you are encouraged to respect those requests where reasonable. More_considerations for the public: wiki.creativecommons.org/Considerations_for_licensees =======================================================================
Creative Commons Attribution 4.0 International Public License By exercising the Licensed Rights (defined below), You accept and agree to be bound by the terms and conditions of this Creative Commons Attribution 4.0 International Public License ("Public License"). To the extent this Public License may be interpreted as a contract, You are granted the Licensed Rights in consideration of Your acceptance of these terms and conditions, and the Licensor grants You such rights in consideration of benefits the Licensor receives from making the Licensed Material available under these terms and conditions. Section 1 -- Definitions. a. Adapted Material means material subject to Copyright and Similar Rights that is derived from or based upon the Licensed Material and in which the Licensed Material is translated, altered, arranged, transformed, or otherwise modified in a manner requiring permission under the Copyright and Similar Rights held by the Licensor. For purposes of this Public License, where the Licensed Material is a musical work, performance, or sound recording, Adapted Material is always produced where the Licensed Material is synched in timed relation with a moving image. b. Adapter's License means the license You apply to Your Copyright and Similar Rights in Your contributions to Adapted Material in accordance with the terms and conditions of this Public License. c. Copyright and Similar Rights means copyright and/or similar rights closely related to copyright including, without limitation, performance, broadcast, sound recording, and Sui Generis Database Rights, without regard to how the rights are labeled or categorized. For purposes of this Public License, the rights specified in Section 2(b)(1)-(2) are not Copyright and Similar Rights. d. Effective Technological Measures means those measures that, in the absence of proper authority, may not be circumvented under laws fulfilling obligations under Article 11 of the WIPO Copyright Treaty adopted on December 20, 1996, and/or similar international agreements. e. Exceptions and Limitations means fair use, fair dealing, and/or any other exception or limitation to Copyright and Similar Rights that applies to Your use of the Licensed Material. f. Licensed Material means the artistic or literary work, database, or other material to which the Licensor applied this Public License. g. Licensed Rights means the rights granted to You subject to the terms and conditions of this Public License, which are limited to all Copyright and Similar Rights that apply to Your use of the Licensed Material and that the Licensor has authority to license. h. Licensor means the individual(s) or entity(ies) granting rights under this Public License. i. Share means to provide material to the public by any means or process that requires permission under the Licensed Rights, such as reproduction, public display, public performance, distribution, dissemination, communication, or importation, and to make material available to the public including in ways that members of the public may access the material from a place and at a time individually chosen by them. j. Sui Generis Database Rights means rights other than copyright resulting from Directive 96/9/EC of the European Parliament and of the Council of 11 March 1996 on the legal protection of databases, as amended and/or succeeded, as well as other essentially equivalent rights anywhere in the world. k. You means the individual or entity exercising the Licensed Rights under this Public License. Your has a corresponding meaning. Section 2 -- Scope. a. License grant. 1. Subject to the terms and conditions of this Public License, the Licensor hereby grants You a worldwide, royalty-free, non-sublicensable, non-exclusive, irrevocable license to exercise the Licensed Rights in the Licensed Material to: a. reproduce and Share the Licensed Material, in whole or in part; and b. produce, reproduce, and Share Adapted Material. 2. Exceptions and Limitations. For the avoidance of doubt, where Exceptions and Limitations apply to Your use, this Public License does not apply, and You do not need to comply with its terms and conditions. 3. Term. The term of this Public License is specified in Section 6(a). 4. Media and formats; technical modifications allowed. The Licensor authorizes You to exercise the Licensed Rights in all media and formats whether now known or hereafter created, and to make technical modifications necessary to do so. The Licensor waives and/or agrees not to assert any right or authority to forbid You from making technical modifications necessary to exercise the Licensed Rights, including technical modifications necessary to circumvent Effective Technological Measures. For purposes of this Public License, simply making modifications authorized by this Section 2(a) (4) never produces Adapted Material. 5. Downstream recipients. a. Offer from the Licensor -- Licensed Material. Every recipient of the Licensed Material automatically receives an offer from the Licensor to exercise the Licensed Rights under the terms and conditions of this Public License. b. No downstream restrictions. You may not offer or impose any additional or different terms or conditions on, or apply any Effective Technological Measures to, the Licensed Material if doing so restricts exercise of the Licensed Rights by any recipient of the Licensed Material. 6. No endorsement. Nothing in this Public License constitutes or may be construed as permission to assert or imply that You are, or that Your use of the Licensed Material is, connected with, or sponsored, endorsed, or granted official status by, the Licensor or others designated to receive attribution as provided in Section 3(a)(1)(A)(i). b. Other rights. 1. Moral rights, such as the right of integrity, are not licensed under this Public License, nor are publicity, privacy, and/or other similar personality rights; however, to the extent possible, the Licensor waives and/or agrees not to assert any such rights held by the Licensor to the limited extent necessary to allow You to exercise the Licensed Rights, but not otherwise. 2. Patent and trademark rights are not licensed under this Public License. 3. To the extent possible, the Licensor waives any right to collect royalties from You for the exercise of the Licensed Rights, whether directly or through a collecting society under any voluntary or waivable statutory or compulsory licensing scheme. In all other cases the Licensor expressly reserves any right to collect such royalties. Section 3 -- License Conditions. Your exercise of the Licensed Rights is expressly made subject to the following conditions. a. Attribution. 1. If You Share the Licensed Material (including in modified form), You must: a. retain the following if it is supplied by the Licensor with the Licensed Material: i. identification of the creator(s) of the Licensed Material and any others designated to receive attribution, in any reasonable manner requested by the Licensor (including by pseudonym if designated); ii. a copyright notice; iii. a notice that refers to this Public License; iv. a notice that refers to the disclaimer of warranties; v. a URI or hyperlink to the Licensed Material to the extent reasonably practicable; b. indicate if You modified the Licensed Material and retain an indication of any previous modifications; and c. indicate the Licensed Material is licensed under this Public License, and include the text of, or the URI or hyperlink to, this Public License. 2. You may satisfy the conditions in Section 3(a)(1) in any reasonable manner based on the medium, means, and context in which You Share the Licensed Material. For example, it may be reasonable to satisfy the conditions by providing a URI or hyperlink to a resource that includes the required information. 3. If requested by the Licensor, You must remove any of the information required by Section 3(a)(1)(A) to the extent reasonably practicable. 4. If You Share Adapted Material You produce, the Adapter's License You apply must not prevent recipients of the Adapted Material from complying with this Public License. Section 4 -- Sui Generis Database Rights. Where the Licensed Rights include Sui Generis Database Rights that apply to Your use of the Licensed Material: a. for the avoidance of doubt, Section 2(a)(1) grants You the right to extract, reuse, reproduce, and Share all or a substantial portion of the contents of the database; b. if You include all or a substantial portion of the database contents in a database in which You have Sui Generis Database Rights, then the database in which You have Sui Generis Database Rights (but not its individual contents) is Adapted Material; and c. You must comply with the conditions in Section 3(a) if You Share all or a substantial portion of the contents of the database. For the avoidance of doubt, this Section 4 supplements and does not replace Your obligations under this Public License where the Licensed Rights include other Copyright and Similar Rights. Section 5 -- Disclaimer of Warranties and Limitation of Liability. a. UNLESS OTHERWISE SEPARATELY UNDERTAKEN BY THE LICENSOR, TO THE EXTENT POSSIBLE, THE LICENSOR OFFERS THE LICENSED MATERIAL AS-IS AND AS-AVAILABLE, AND MAKES NO REPRESENTATIONS OR WARRANTIES OF ANY KIND CONCERNING THE LICENSED MATERIAL, WHETHER EXPRESS, IMPLIED, STATUTORY, OR OTHER. THIS INCLUDES, WITHOUT LIMITATION, WARRANTIES OF TITLE, MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, NON-INFRINGEMENT, ABSENCE OF LATENT OR OTHER DEFECTS, ACCURACY, OR THE PRESENCE OR ABSENCE OF ERRORS, WHETHER OR NOT KNOWN OR DISCOVERABLE. WHERE DISCLAIMERS OF WARRANTIES ARE NOT ALLOWED IN FULL OR IN PART, THIS DISCLAIMER MAY NOT APPLY TO YOU. b. TO THE EXTENT POSSIBLE, IN NO EVENT WILL THE LICENSOR BE LIABLE TO YOU ON ANY LEGAL THEORY (INCLUDING, WITHOUT LIMITATION, NEGLIGENCE) OR OTHERWISE FOR ANY DIRECT, SPECIAL, INDIRECT, INCIDENTAL, CONSEQUENTIAL, PUNITIVE, EXEMPLARY, OR OTHER LOSSES, COSTS, EXPENSES, OR DAMAGES ARISING OUT OF THIS PUBLIC LICENSE OR USE OF THE LICENSED MATERIAL, EVEN IF THE LICENSOR HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH LOSSES, COSTS, EXPENSES, OR DAMAGES. WHERE A LIMITATION OF LIABILITY IS NOT ALLOWED IN FULL OR IN PART, THIS LIMITATION MAY NOT APPLY TO YOU. c. The disclaimer of warranties and limitation of liability provided above shall be interpreted in a manner that, to the extent possible, most closely approximates an absolute disclaimer and waiver of all liability. Section 6 -- Term and Termination. a. This Public License applies for the term of the Copyright and Similar Rights licensed here. However, if You fail to comply with this Public License, then Your rights under this Public License terminate automatically. b. Where Your right to use the Licensed Material has terminated under Section 6(a), it reinstates: 1. automatically as of the date the violation is cured, provided it is cured within 30 days of Your discovery of the violation; or 2. upon express reinstatement by the Licensor. For the avoidance of doubt, this Section 6(b) does not affect any right the Licensor may have to seek remedies for Your violations of this Public License. c. For the avoidance of doubt, the Licensor may also offer the Licensed Material under separate terms or conditions or stop distributing the Licensed Material at any time; however, doing so will not terminate this Public License. d. Sections 1, 5, 6, 7, and 8 survive termination of this Public License. Section 7 -- Other Terms and Conditions. a. The Licensor shall not be bound by any additional or different terms or conditions communicated by You unless expressly agreed. b. Any arrangements, understandings, or agreements regarding the Licensed Material not stated herein are separate from and independent of the terms and conditions of this Public License. Section 8 -- Interpretation. a. For the avoidance of doubt, this Public License does not, and shall not be interpreted to, reduce, limit, restrict, or impose conditions on any use of the Licensed Material that could lawfully be made without permission under this Public License. b. To the extent possible, if any provision of this Public License is deemed unenforceable, it shall be automatically reformed to the minimum extent necessary to make it enforceable. If the provision cannot be reformed, it shall be severed from this Public License without affecting the enforceability of the remaining terms and conditions. c. No term or condition of this Public License will be waived and no failure to comply consented to unless expressly agreed to by the Licensor. d. Nothing in this Public License constitutes or may be interpreted as a limitation upon, or waiver of, any privileges and immunities that apply to the Licensor or You, including from the legal processes of any jurisdiction or authority. ======================================================================= Creative Commons is not a party to its public licenses. Notwithstanding, Creative Commons may elect to apply one of its public licenses to material it publishes and in those instances will be considered the "Licensor." Except for the limited purpose of indicating that material is shared under a Creative Commons public license or as otherwise permitted by the Creative Commons policies published at creativecommons.org/policies, Creative Commons does not authorize the use of the trademark "Creative Commons" or any other trademark or logo of Creative Commons without its prior written consent including, without limitation, in connection with any unauthorized modifications to any of its public licenses or any other arrangements, understandings, or agreements concerning use of licensed material. For the avoidance of doubt, this paragraph does not form part of the public licenses. Creative Commons may be contacted at creativecommons.org.

--------------------------------------------------------------------------------

----------------------Web Background Synchronization------------------------------

Web Background Synchronization Specification
Portions of spec © by W3C

W3C Community Final Specification Agreement
To secure commitments from participants for the full text of a Community or Business Group Report, the group may call for voluntary commitments to the following terms; a "summary" is
available. See also the related "W3C Community Contributor License Agreement".
1. The Purpose of this Agreement.
This Agreement sets forth the terms under which I make certain copyright and patent rights available to you for your implementation of the Specification.
Any other capitalized terms not specifically defined herein have the same meaning as those terms have in the "W3C Patent Policy", and if not defined there, in the "W3C Process Document".
2. Copyrights.
2.1. Copyright Grant. I grant to you a perpetual (for the duration of the applicable copyright), worldwide, non-exclusive, no-charge, royalty-free, copyright license, without any obligation for accounting to me, to reproduce, prepare derivative works of, publicly display, publicly perform, sublicense, distribute, and implement the Specification to the full extent of my copyright interest in the Specification.
2.2. Attribution. As a condition of the copyright grant, you must include an attribution to the Specification in any derivative work you make based on the Specification. That attribution must include, at minimum, the Specification name and version number.
3. Patents.
3.1. Patent Licensing Commitment. I agree to license my Essential Claims under the W3C Community RF Licensing Requirements. This requirement includes Essential Claims that I own and any that I have the right to license without obligation of payment or other consideration to an unrelated third party. W3C Community RF Licensing Requirements obligations made concerning the Specification and described in this policy are binding on me for the life of the patents in question and encumber the patents containing Essential Claims, regardless of changes in participation status or W3C Membership. I also agree to license my Essential Claims under the W3C Community RF Licensing Requirements in derivative works of the Specification so long as all normative portions of the Specification are maintained and that this licensing commitment does not extend to any portion of the derivative work that was not included in the Specification.
3.2. Optional, Additional Patent Grant. In addition to the provisions of Section 3.1, I may also, at my option, make certain intellectual property rights infringed by implementations of the Specification, including Essential Claims, available by providing those terms via the W3C Web site.
4. No Other Rights. Except as specifically set forth in this Agreement, no other express or implied patent, trademark, copyright, or other property rights are granted under this Agreement, including by implication, waiver, or estoppel.
5. Antitrust Compliance. I acknowledge that I may compete with other participants, that I am under no obligation to implement the Specification, that each participant is free to develop competing technologies and standards, and that each party is free to license its patent rights to third parties, including for the purpose of enabling competing technologies and standards.
6. Non-Circumvention. I agree that I will not intentionally take or willfully assist any third party to take any action for the purpose of circumventing my obligations under this Agreement.
7. Transition to W3C Recommendation Track. The Specification developed by the Project may transition to the W3C Recommendation Track. The W3C Team is responsible for notifying me that a Corresponding Working Group has been chartered. I have no obligation to join the Corresponding Working Group. If the Specification developed by the Project transitions to the W3C Recommendation Track, the following terms apply:
7.1. If I join the Corresponding Working Group. If I join the Corresponding Working Group, I will be subject to all W3C rules, obligations, licensing commitments, and policies that govern that Corresponding Working Group.
7.2. If I Do Not Join the Corresponding Working Group.
7.2.1. Licensing Obligations to Resulting Specification. If I do not join the Corresponding Working Group, I agree to offer patent licenses according to the W3C Royalty-Free licensing requirements described in Section 5 of the W3C Patent Policy for the portions of the Specification included in the resulting Recommendation. This licensing commitment does not extend to any portion of an implementation of the Recommendation that was not included in the Specification. This licensing commitment may not be revoked but may be modified through the exclusion process defined in Section 4 of the W3C Patent Policy. I am not required to join the Corresponding Working Group to exclude patents from the W3C Royalty-Free licensing commitment, but must otherwise follow the normal exclusion procedures defined by the W3C Patent Policy. The W3C Team will notify me of any Call for Exclusion in the Corresponding Working Group as set forth in Section 4.5 of the W3C Patent Policy.
7.2.2. No Disclosure Obligation. If I do not join the Corresponding Working Group, I have no patent disclosure obligations outside of those set forth in Section 6 of the W3C Patent Policy.
8. Conflict of Interest. I will disclose significant relationships when those relationships might reasonably be perceived as creating a conflict of interest with my role. I will notify W3C of any change in my affiliation using W3C-provided mechanisms.
9. Representations, Warranties and Disclaimers. I represent and warrant that I am legally entitled to grant the rights and promises set forth in this Agreement. IN ALL OTHER RESPECTS THE SPECIFICATION IS PROVIDED “AS IS.” The entire risk as to implementing or otherwise using the Specification is assumed by the implementer and user. Except as stated herein, I expressly disclaim any warranties (express, implied, or otherwise), including implied warranties of merchantability, non-infringement, fitness for a particular purpose, or title, related to the Specification. IN NO EVENT WILL ANY PARTY BE LIABLE TO ANY OTHER PARTY FOR LOST PROFITS OR ANY FORM OF INDIRECT, SPECIAL, INCIDENTAL, OR CONSEQUENTIAL DAMAGES OF ANY CHARACTER FROM ANY CAUSES OF ACTION OF ANY KIND WITH RESPECT TO THIS AGREEMENT, WHETHER BASED ON BREACH OF CONTRACT, TORT (INCLUDING NEGLIGENCE), OR OTHERWISE, AND WHETHER OR NOT THE OTHER PARTY HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGE. All of my obligations under Section 3 regarding the transfer, successors in interest, or assignment of Granted Claims will be satisfied if I notify the transferee or assignee of any patent that I know contains Granted Claims of the obligations under Section 3. Nothing in this Agreement requires me to undertake a patent search.
10. Definitions.
10.1. Agreement. “Agreement” means this W3C Community Final Specification Agreement.
10.2. Corresponding Working Group. “Corresponding Working Group” is a W3C Working Group that is chartered to develop a Recommendation, as defined in the W3C Process Document, that takes the Specification as an input.
10.3. Essential Claims. “Essential Claims” shall mean all claims in any patent or patent application in any jurisdiction in the world that would necessarily be infringed by implementation of the Specification. A claim is necessarily infringed hereunder only when it is not possible to avoid infringing it because there is no non-infringing alternative for implementing the normative portions of the Specification. Existence of a non-infringing alternative shall be judged based on the state of the art at the time of the publication of the Specification. The following are expressly excluded from and shall not be deemed to constitute Essential Claims:
10.3.1. any claims other than as set forth above even if contained in the same patent as Essential Claims; and
10.3.2. claims which would be infringed only by:
portions of an implementation that are not specified in the normative portions of the Specification, or
enabling technologies that may be necessary to make or use any product or portion thereof that complies with the Specification and are not themselves expressly set forth in the Specification (e.g., semiconductor manufacturing technology, compiler technology, object-oriented technology, basic operating system technology, and the like); or
the implementation of technology developed elsewhere and merely incorporated by reference in the body of the Specification.
10.3.3. design patents and design registrations.
For purposes of this definition, the normative portions of the Specification shall be deemed to include only architectural and interoperability requirements. Optional features in the RFC 2119 sense are considered normative unless they are specifically identified as informative. Implementation examples or any other material that merely illustrate the requirements of the Specification are informative, rather than normative.
10.4. I, Me, or My. “I,” “me,” or “my” refers to the signatory.
10.5 Project. “Project” means the W3C Community Group or Business Group for which I executed this Agreement.
10.6. Specification. “Specification” means the Specification identified by the Project as the target of this agreement in a call for Final Specification Commitments. W3C shall provide the authoritative mechanisms for the identification of this Specification.
10.7. W3C Community RF Licensing Requirements. “W3C Community RF Licensing Requirements” license shall mean a non-assignable, non-sublicensable license to make, have made, use, sell, have sold, offer to sell, import, and distribute and dispose of implementations of the Specification that:
10.7.1. shall be available to all, worldwide, whether or not they are W3C Members;
10.7.2. shall extend to all Essential Claims owned or controlled by me;
10.7.3. may be limited to implementations of the Specification, and to what is required by the Specification;
10.7.4. may be conditioned on a grant of a reciprocal RF license (as defined in this policy) to all Essential Claims owned or controlled by the licensee. A reciprocal license may be required to be available to all, and a reciprocal license may itself be conditioned on a further reciprocal license from all.
10.7.5. may not be conditioned on payment of royalties, fees or other consideration;
10.7.6. may be suspended with respect to any licensee when licensor issued by licensee for infringement of claims essential to implement the Specification or any W3C Recommendation;
10.7.7. may not impose any further conditions or restrictions on the use of any technology, intellectual property rights, or other restrictions on behavior of the licensee, but may include reasonable, customary terms relating to operation or maintenance of the license relationship such as the following: choice of law and dispute resolution;
10.7.8. shall not be considered accepted by an implementer who manifests an intent not to accept the terms of the W3C Community RF Licensing Requirements license as offered by the licensor.
10.7.9. The RF license conforming to the requirements in this policy shall be made available by the licensor as long as the Specification is in effect. The term of such license shall be for the life of the patents in question.
I am encouraged to provide a contact from which licensing information can be obtained and other relevant licensing information. Any such information will be made publicly available.
10.8. You or Your. “You,” “you,” or “your” means any person or entity who exercises copyright or patent rights granted under this Agreement, and any person that person or entity controls.

-------------------------------------------------------------------------------------

------------------- WebGL -----------------------------
Copyright (c) 2018 The Khronos Group Inc.

Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and/or associated documentation files (the
"Materials"), to deal in the Materials without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Materials, and to
permit persons to whom the Materials are furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be included
in all copies or substantial portions of the Materials.

THE MATERIALS ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
MATERIALS OR THE USE OR OTHER DEALINGS IN THE MATERIALS.
------------------------------------------------------

---------------------------------------------------------

github.com/zeebo/xxh3 v1.1.0 - BSD-2-Clause


Copyright (c) 2019, Jeff Wendling
Copyright (c) 2012-2014, Yann Collet

Copyright (c) <year> <owner> . All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

   1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

   2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

---------------------------------------------------------

---------------------------------------------------------

github.com/go-json-experiment/json v0.0.0-20260623181947-01eb4420fa68 - BSD-3-Clause


Copyright 2010 The Go Authors
Copyright 2011 The Go Authors
Copyright 2016 The Go Authors
Copyright 2018 The Go Authors
Copyright 2020 The Go Authors
Copyright 2021 The Go Authors
Copyright 2022 The Go Authors
Copyright 2023 The Go Authors
Copyright 2024 The Go Authors
Copyright (c) 2020 The Go Authors

Copyright (c) <year> <owner> . All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

   1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

   2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

   3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

---------------------------------------------------------

---------------------------------------------------------

golang.org/x/sync v0.21.0 - BSD-3-Clause AND LicenseRef-scancode-google-patent-license-golang


Copyright 2009 The Go Authors
Copyright 2013 The Go Authors
Copyright 2016 The Go Authors
Copyright 2017 The Go Authors
Copyright 2019 The Go Authors

BSD-3-Clause AND LicenseRef-scancode-google-patent-license-golang

---------------------------------------------------------

---------------------------------------------------------

golang.org/x/sys v0.46.0 - BSD-3-Clause AND LicenseRef-scancode-google-patent-license-golang


Copyright 2009 The Go Authors
Copyright 2010 The Go Authors
Copyright 2011 The Go Authors
Copyright 2012 The Go Authors
Copyright 2013 The Go Authors
Copyright 2014 The Go Authors
Copyright 2015 The Go Authors
Copyright 2016 The Go Authors
Copyright 2017 The Go Authors
Copyright 2018 The Go Authors
Copyright 2019 The Go Authors
Copyright 2020 The Go Authors
Copyright 2021 The Go Authors
Copyright 2022 The Go Authors
Copyright 2023 The Go Authors
Copyright 2024 The Go Authors
Copyright 2025 The Go Authors
Copyright 2009,2010 The Go Authors

BSD-3-Clause AND LicenseRef-scancode-google-patent-license-golang

---------------------------------------------------------

---------------------------------------------------------

golang.org/x/term v0.44.0 - BSD-3-Clause AND LicenseRef-scancode-google-patent-license-golang


Copyright 2009 The Go Authors
Copyright 2011 The Go Authors
Copyright 2013 The Go Authors
Copyright 2019 The Go Authors
Copyright 2021 The Go Authors

BSD-3-Clause AND LicenseRef-scancode-google-patent-license-golang

---------------------------------------------------------

---------------------------------------------------------

golang.org/x/text v0.38.0 - BSD-3-Clause AND LicenseRef-scancode-google-patent-license-golang


(c) AeHa (c)
(c) EeAoq (c)
(c) EAiE (c) A
(c) lEEe (c) AE
(c) (c) AAEE (c)
(c) oav!A (c) AY
(c) aA"AE (c) 1AE (c)
Copyright 2009 The Go Authors
Copyright 2011 The Go Authors
Copyright 2012 The Go Authors
Copyright 2013 The Go Authors
Copyright 2014 The Go Authors
Copyright 2015 The Go Authors
Copyright 2016 The Go Authors
Copyright 2017 The Go Authors
Copyright 2018 The Go Authors
Copyright 2019 The Go Authors
Copyright 2021 The Go Authors
Copyright 2025 The Go Authors

BSD-3-Clause AND LicenseRef-scancode-google-patent-license-golang

---------------------------------------------------------

---------------------------------------------------------

github.com/klauspost/cpuid/v2 v2.2.10 - MIT


Copyright (c) 2015 Klaus Post
Copyright (c) 2020 Klaus Post
Copyright (c) 2021 Klaus Post
Copyright 2018 The Go Authors
Copyright (c) 2015- Klaus Post & Contributors

MIT License

Copyright (c) <year> <copyright holders>

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

---------------------------------------------------------

---------------------------------------------------------

github.com/Microsoft/go-winio v0.6.2 - MIT


Copyright (c) 2015 Microsoft
Copyright 2013 The Go Authors

MIT License

Copyright (c) <year> <copyright holders>

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

---------------------------------------------------------

---------------------------------------------------------

github.com/mackerelio/go-osstat v0.2.7 - Apache-2.0


Copyright 2017-2019 Hatena Co., Ltd.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

---------------------------------------------------------

---------------------------------------------------------

parcel-bundler/watcher 8926bb8b281733bbfcaf69bb4e62ab7a1431c42a - MIT


Copyright Node.js contributors
Copyright 2012-2020 Facebook, Inc.
Copyright (c) 2017-present Devon Govett

MIT License

Copyright (c) 2017-present Devon Govett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.


---------------------------------------------------------
```

### Apache-2.0

The full text, including the appendix, is from `adler2 2.0.1/LICENSE-APACHE`. The Rust inventory names the packages that use these terms. The LLVM exceptions below apply only where specified.

```text
                              Apache License
                        Version 2.0, January 2004
                     https://www.apache.org/licenses/LICENSE-2.0

TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

1. Definitions.

   "License" shall mean the terms and conditions for use, reproduction,
   and distribution as defined by Sections 1 through 9 of this document.

   "Licensor" shall mean the copyright owner or entity authorized by
   the copyright owner that is granting the License.

   "Legal Entity" shall mean the union of the acting entity and all
   other entities that control, are controlled by, or are under common
   control with that entity. For the purposes of this definition,
   "control" means (i) the power, direct or indirect, to cause the
   direction or management of such entity, whether by contract or
   otherwise, or (ii) ownership of fifty percent (50%) or more of the
   outstanding shares, or (iii) beneficial ownership of such entity.

   "You" (or "Your") shall mean an individual or Legal Entity
   exercising permissions granted by this License.

   "Source" form shall mean the preferred form for making modifications,
   including but not limited to software source code, documentation
   source, and configuration files.

   "Object" form shall mean any form resulting from mechanical
   transformation or translation of a Source form, including but
   not limited to compiled object code, generated documentation,
   and conversions to other media types.

   "Work" shall mean the work of authorship, whether in Source or
   Object form, made available under the License, as indicated by a
   copyright notice that is included in or attached to the work
   (an example is provided in the Appendix below).

   "Derivative Works" shall mean any work, whether in Source or Object
   form, that is based on (or derived from) the Work and for which the
   editorial revisions, annotations, elaborations, or other modifications
   represent, as a whole, an original work of authorship. For the purposes
   of this License, Derivative Works shall not include works that remain
   separable from, or merely link (or bind by name) to the interfaces of,
   the Work and Derivative Works thereof.

   "Contribution" shall mean any work of authorship, including
   the original version of the Work and any modifications or additions
   to that Work or Derivative Works thereof, that is intentionally
   submitted to Licensor for inclusion in the Work by the copyright owner
   or by an individual or Legal Entity authorized to submit on behalf of
   the copyright owner. For the purposes of this definition, "submitted"
   means any form of electronic, verbal, or written communication sent
   to the Licensor or its representatives, including but not limited to
   communication on electronic mailing lists, source code control systems,
   and issue tracking systems that are managed by, or on behalf of, the
   Licensor for the purpose of discussing and improving the Work, but
   excluding communication that is conspicuously marked or otherwise
   designated in writing by the copyright owner as "Not a Contribution."

   "Contributor" shall mean Licensor and any individual or Legal Entity
   on behalf of whom a Contribution has been received by Licensor and
   subsequently incorporated within the Work.

2. Grant of Copyright License. Subject to the terms and conditions of
   this License, each Contributor hereby grants to You a perpetual,
   worldwide, non-exclusive, no-charge, royalty-free, irrevocable
   copyright license to reproduce, prepare Derivative Works of,
   publicly display, publicly perform, sublicense, and distribute the
   Work and such Derivative Works in Source or Object form.

3. Grant of Patent License. Subject to the terms and conditions of
   this License, each Contributor hereby grants to You a perpetual,
   worldwide, non-exclusive, no-charge, royalty-free, irrevocable
   (except as stated in this section) patent license to make, have made,
   use, offer to sell, sell, import, and otherwise transfer the Work,
   where such license applies only to those patent claims licensable
   by such Contributor that are necessarily infringed by their
   Contribution(s) alone or by combination of their Contribution(s)
   with the Work to which such Contribution(s) was submitted. If You
   institute patent litigation against any entity (including a
   cross-claim or counterclaim in a lawsuit) alleging that the Work
   or a Contribution incorporated within the Work constitutes direct
   or contributory patent infringement, then any patent licenses
   granted to You under this License for that Work shall terminate
   as of the date such litigation is filed.

4. Redistribution. You may reproduce and distribute copies of the
   Work or Derivative Works thereof in any medium, with or without
   modifications, and in Source or Object form, provided that You
   meet the following conditions:

   (a) You must give any other recipients of the Work or
       Derivative Works a copy of this License; and

   (b) You must cause any modified files to carry prominent notices
       stating that You changed the files; and

   (c) You must retain, in the Source form of any Derivative Works
       that You distribute, all copyright, patent, trademark, and
       attribution notices from the Source form of the Work,
       excluding those notices that do not pertain to any part of
       the Derivative Works; and

   (d) If the Work includes a "NOTICE" text file as part of its
       distribution, then any Derivative Works that You distribute must
       include a readable copy of the attribution notices contained
       within such NOTICE file, excluding those notices that do not
       pertain to any part of the Derivative Works, in at least one
       of the following places: within a NOTICE text file distributed
       as part of the Derivative Works; within the Source form or
       documentation, if provided along with the Derivative Works; or,
       within a display generated by the Derivative Works, if and
       wherever such third-party notices normally appear. The contents
       of the NOTICE file are for informational purposes only and
       do not modify the License. You may add Your own attribution
       notices within Derivative Works that You distribute, alongside
       or as an addendum to the NOTICE text from the Work, provided
       that such additional attribution notices cannot be construed
       as modifying the License.

   You may add Your own copyright statement to Your modifications and
   may provide additional or different license terms and conditions
   for use, reproduction, or distribution of Your modifications, or
   for any such Derivative Works as a whole, provided Your use,
   reproduction, and distribution of the Work otherwise complies with
   the conditions stated in this License.

5. Submission of Contributions. Unless You explicitly state otherwise,
   any Contribution intentionally submitted for inclusion in the Work
   by You to the Licensor shall be under the terms and conditions of
   this License, without any additional terms or conditions.
   Notwithstanding the above, nothing herein shall supersede or modify
   the terms of any separate license agreement you may have executed
   with Licensor regarding such Contributions.

6. Trademarks. This License does not grant permission to use the trade
   names, trademarks, service marks, or product names of the Licensor,
   except as required for reasonable and customary use in describing the
   origin of the Work and reproducing the content of the NOTICE file.

7. Disclaimer of Warranty. Unless required by applicable law or
   agreed to in writing, Licensor provides the Work (and each
   Contributor provides its Contributions) on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
   implied, including, without limitation, any warranties or conditions
   of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
   PARTICULAR PURPOSE. You are solely responsible for determining the
   appropriateness of using or redistributing the Work and assume any
   risks associated with Your exercise of permissions under this License.

8. Limitation of Liability. In no event and under no legal theory,
   whether in tort (including negligence), contract, or otherwise,
   unless required by applicable law (such as deliberate and grossly
   negligent acts) or agreed to in writing, shall any Contributor be
   liable to You for damages, including any direct, indirect, special,
   incidental, or consequential damages of any character arising as a
   result of this License or out of the use or inability to use the
   Work (including but not limited to damages for loss of goodwill,
   work stoppage, computer failure or malfunction, or any and all
   other commercial damages or losses), even if such Contributor
   has been advised of the possibility of such damages.

9. Accepting Warranty or Additional Liability. While redistributing
   the Work or Derivative Works thereof, You may choose to offer,
   and charge a fee for, acceptance of support, warranty, indemnity,
   or other liability obligations and/or rights consistent with this
   License. However, in accepting such obligations, You may act only
   on Your own behalf and on Your sole responsibility, not on behalf
   of any other Contributor, and only if You agree to indemnify,
   defend, and hold each Contributor harmless for any liability
   incurred by, or claims asserted against, such Contributor by reason
   of your accepting any such warranty or additional liability.

END OF TERMS AND CONDITIONS

APPENDIX: How to apply the Apache License to your work.

   To apply the Apache License to your work, attach the following
   boilerplate notice, with the fields enclosed by brackets "[]"
   replaced with your own identifying information. (Don't include
   the brackets!)  The text should be enclosed in the appropriate
   comment syntax for the file format. We also recommend that a
   file or class name and description of purpose be included on the
   same "printed page" as the copyright notice for easier
   identification within third-party archives.

Copyright [yyyy] [name of copyright owner]

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

	https://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### LLVM-exception

Use this exception together with [Apache-2.0](#apache-20) for `Apache-2.0 WITH LLVM-exception`. The text comes from `ar_archive_writer 0.5.5/LICENSE.txt`.

```text
--- LLVM Exceptions to the Apache 2.0 License ----

As an exception, if, as a result of your compiling your source code, portions
of this Software are embedded into an Object form of such source code, you
may redistribute such embedded portions in such Object form without complying
with the conditions of Sections 4(a), 4(b) and 4(d) of the License.

In addition, if you combine or link compiled forms of this Software with
software that is licensed under the GPLv2 ("Combined Software") and if a
court of competent jurisdiction determines that the patent provision (Section
3), the indemnity provision (Section 9) or other Section of the License
conflicts with the conditions of the GPLv2, you may retroactively and
prospectively choose to deem waived or otherwise exclude such Section(s) of
the License, but only in their entirety and only with respect to the Combined
Software.
```

### BSD-3-Clause

Read this text together with the copyright lines for `bindgen 0.72.1`, `subtle 2.6.1` and the WHATWG data in `encoding_rs 0.8.44`. Source file `encoding_rs 0.8.44/LICENSE-WHATWG`.

```text
Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### BSD-3-Clause for num_enum

The alternative in `num_enum 0.7.6` and `num_enum_derive 0.7.6` names the project in the third clause. Both `LICENSE-BSD` files contain this text.

```text
Copyright (c) 2018, Daniel Wagner-Hall
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of num_enum nor the names of its
  contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### BSD-3-Clause for Go code

`minimal-lexical 0.2.1/LICENSE.md` credits the Go implementation for `src/bellerophon.rs`, used with its `compact` feature. Its third clause names Google.

```text
Copyright (c) 2009 The Go Authors. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

   * Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.
   * Redistributions in binary form must reproduce the above
copyright notice, this list of conditions and the following disclaimer
in the documentation and/or other materials provided with the
distribution.
   * Neither the name of Google Inc. nor the names of its
contributors may be used to endorse or promote products derived from
this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### MIT with explicit disclaimer retention

`bytemuck 1.25.2`, `bytemuck_derive 1.12.1` and `safe_arch 0.7.4` include the words “including the next paragraph” in their MIT option. The text below comes from `bytemuck 1.25.2/LICENSE-MIT`. Copyright lines are in the inventory.

```text
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice (including the next paragraph) shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### BSL-1.0

The Boost Software License is one option for `ryu 1.0.23` and the poolSTL header in `risc0-sys 1.5.1`. Source file `ryu 1.0.23/LICENSE-BOOST`.

```text
Boost Software License - Version 1.0 - August 17th, 2003

Permission is hereby granted, free of charge, to any person or organization
obtaining a copy of the software and accompanying documentation covered by
this license (the "Software") to use, reproduce, display, distribute,
execute, and transmit the Software, and to prepare derivative works of the
Software, and to permit third-parties to whom the Software is furnished to
do so, all subject to the following:

The copyright notices in the Software and this entire statement, including
the above license grant, this restriction and the following disclaimer,
must be included in all copies of the Software, in whole or in part, and
all derivative works of the Software, unless such copies or derivative
works are solely in the form of machine-executable object code generated by
a source language processor.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE, TITLE AND NON-INFRINGEMENT. IN NO EVENT
SHALL THE COPYRIGHT HOLDERS OR ANYONE DISTRIBUTING THE SOFTWARE BE LIABLE
FOR ANY DAMAGES OR OTHER LIABILITY, WHETHER IN CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
```

### CC0-1.0

The text is reproduced from `enum-map 2.7.3/LICENSES/CC0-1.0.txt`. The presence of this file does not change the licence declared for the Rust crate.

```text
Creative Commons Legal Code

CC0 1.0 Universal

    CREATIVE COMMONS CORPORATION IS NOT A LAW FIRM AND DOES NOT PROVIDE
    LEGAL SERVICES. DISTRIBUTION OF THIS DOCUMENT DOES NOT CREATE AN
    ATTORNEY-CLIENT RELATIONSHIP. CREATIVE COMMONS PROVIDES THIS
    INFORMATION ON AN "AS-IS" BASIS. CREATIVE COMMONS MAKES NO WARRANTIES
    REGARDING THE USE OF THIS DOCUMENT OR THE INFORMATION OR WORKS
    PROVIDED HEREUNDER, AND DISCLAIMS LIABILITY FOR DAMAGES RESULTING FROM
    THE USE OF THIS DOCUMENT OR THE INFORMATION OR WORKS PROVIDED
    HEREUNDER.

Statement of Purpose

The laws of most jurisdictions throughout the world automatically confer
exclusive Copyright and Related Rights (defined below) upon the creator
and subsequent owner(s) (each and all, an "owner") of an original work of
authorship and/or a database (each, a "Work").

Certain owners wish to permanently relinquish those rights to a Work for
the purpose of contributing to a commons of creative, cultural and
scientific works ("Commons") that the public can reliably and without fear
of later claims of infringement build upon, modify, incorporate in other
works, reuse and redistribute as freely as possible in any form whatsoever
and for any purposes, including without limitation commercial purposes.
These owners may contribute to the Commons to promote the ideal of a free
culture and the further production of creative, cultural and scientific
works, or to gain reputation or greater distribution for their Work in
part through the use and efforts of others.

For these and/or other purposes and motivations, and without any
expectation of additional consideration or compensation, the person
associating CC0 with a Work (the "Affirmer"), to the extent that he or she
is an owner of Copyright and Related Rights in the Work, voluntarily
elects to apply CC0 to the Work and publicly distribute the Work under its
terms, with knowledge of his or her Copyright and Related Rights in the
Work and the meaning and intended legal effect of CC0 on those rights.

1. Copyright and Related Rights. A Work made available under CC0 may be
protected by copyright and related or neighboring rights ("Copyright and
Related Rights"). Copyright and Related Rights include, but are not
limited to, the following:

  i. the right to reproduce, adapt, distribute, perform, display,
     communicate, and translate a Work;
 ii. moral rights retained by the original author(s) and/or performer(s);
iii. publicity and privacy rights pertaining to a person's image or
     likeness depicted in a Work;
 iv. rights protecting against unfair competition in regards to a Work,
     subject to the limitations in paragraph 4(a), below;
  v. rights protecting the extraction, dissemination, use and reuse of data
     in a Work;
 vi. database rights (such as those arising under Directive 96/9/EC of the
     European Parliament and of the Council of 11 March 1996 on the legal
     protection of databases, and under any national implementation
     thereof, including any amended or successor version of such
     directive); and
vii. other similar, equivalent or corresponding rights throughout the
     world based on applicable law or treaty, and any national
     implementations thereof.

2. Waiver. To the greatest extent permitted by, but not in contravention
of, applicable law, Affirmer hereby overtly, fully, permanently,
irrevocably and unconditionally waives, abandons, and surrenders all of
Affirmer's Copyright and Related Rights and associated claims and causes
of action, whether now known or unknown (including existing as well as
future claims and causes of action), in the Work (i) in all territories
worldwide, (ii) for the maximum duration provided by applicable law or
treaty (including future time extensions), (iii) in any current or future
medium and for any number of copies, and (iv) for any purpose whatsoever,
including without limitation commercial, advertising or promotional
purposes (the "Waiver"). Affirmer makes the Waiver for the benefit of each
member of the public at large and to the detriment of Affirmer's heirs and
successors, fully intending that such Waiver shall not be subject to
revocation, rescission, cancellation, termination, or any other legal or
equitable action to disrupt the quiet enjoyment of the Work by the public
as contemplated by Affirmer's express Statement of Purpose.

3. Public License Fallback. Should any part of the Waiver for any reason
be judged legally invalid or ineffective under applicable law, then the
Waiver shall be preserved to the maximum extent permitted taking into
account Affirmer's express Statement of Purpose. In addition, to the
extent the Waiver is so judged Affirmer hereby grants to each affected
person a royalty-free, non transferable, non sublicensable, non exclusive,
irrevocable and unconditional license to exercise Affirmer's Copyright and
Related Rights in the Work (i) in all territories worldwide, (ii) for the
maximum duration provided by applicable law or treaty (including future
time extensions), (iii) in any current or future medium and for any number
of copies, and (iv) for any purpose whatsoever, including without
limitation commercial, advertising or promotional purposes (the
"License"). The License shall be deemed effective as of the date CC0 was
applied by Affirmer to the Work. Should any part of the License for any
reason be judged legally invalid or ineffective under applicable law, such
partial invalidity or ineffectiveness shall not invalidate the remainder
of the License, and in such case Affirmer hereby affirms that he or she
will not (i) exercise any of his or her remaining Copyright and Related
Rights in the Work or (ii) assert any associated claims and causes of
action with respect to the Work, in either case contrary to Affirmer's
express Statement of Purpose.

4. Limitations and Disclaimers.

 a. No trademark or patent rights held by Affirmer are waived, abandoned,
    surrendered, licensed or otherwise affected by this document.
 b. Affirmer offers the Work as-is and makes no representations or
    warranties of any kind concerning the Work, express, implied,
    statutory or otherwise, including without limitation warranties of
    title, merchantability, fitness for a particular purpose, non
    infringement, or the absence of latent or other defects, accuracy, or
    the present or absence of errors, whether or not discoverable, all to
    the greatest extent permissible under applicable law.
 c. Affirmer disclaims responsibility for clearing rights of other persons
    that may apply to the Work or any use thereof, including without
    limitation any person's Copyright and Related Rights in the Work.
    Further, Affirmer disclaims responsibility for obtaining any necessary
    consents, permissions or other rights required for any use of the
    Work.
 d. Affirmer understands and acknowledges that Creative Commons is not a
    party to this document and has no duty or obligation with respect to
    this CC0 or use of the Work.
```

### Unicode-3.0

Source file `unicode-ident 1.0.27/LICENSE-UNICODE`. Read it with the corresponding copyright line for each crate. The ICU4X packages also carry the adaptation notice in the Rust inventory.

```text
UNICODE LICENSE V3

COPYRIGHT AND PERMISSION NOTICE

Copyright © 1991-2023 Unicode, Inc.

NOTICE TO USER: Carefully read the following legal agreement. BY
DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS.

IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall
not be used in advertising or otherwise to promote the sale, use or other
dealings in these Data Files or Software without prior written
authorization of the copyright holder.
```

### Unicode data files and software

The tables in `regex-syntax 0.8.12` carry an earlier Unicode agreement in `src/unicode_tables/LICENSE-UNICODE`.

```text
UNICODE, INC. LICENSE AGREEMENT - DATA FILES AND SOFTWARE

Unicode Data Files include all data files under the directories
http://www.unicode.org/Public/, http://www.unicode.org/reports/,
http://www.unicode.org/cldr/data/, http://source.icu-project.org/repos/icu/, and
http://www.unicode.org/utility/trac/browser/.

Unicode Data Files do not include PDF online code charts under the
directory http://www.unicode.org/Public/.

Software includes any source code published in the Unicode Standard
or under the directories
http://www.unicode.org/Public/, http://www.unicode.org/reports/,
http://www.unicode.org/cldr/data/, http://source.icu-project.org/repos/icu/, and
http://www.unicode.org/utility/trac/browser/.

NOTICE TO USER: Carefully read the following legal agreement.
BY DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING UNICODE INC.'S
DATA FILES ("DATA FILES"), AND/OR SOFTWARE ("SOFTWARE"),
YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT.
IF YOU DO NOT AGREE, DO NOT DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE
THE DATA FILES OR SOFTWARE.

COPYRIGHT AND PERMISSION NOTICE

Copyright © 1991-2018 Unicode, Inc. All rights reserved.
Distributed under the Terms of Use in http://www.unicode.org/copyright.html.

Permission is hereby granted, free of charge, to any person obtaining
a copy of the Unicode data files and any associated documentation
(the "Data Files") or Unicode software and any associated documentation
(the "Software") to deal in the Data Files or Software
without restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, and/or sell copies of
the Data Files or Software, and to permit persons to whom the Data Files
or Software are furnished to do so, provided that either
(a) this copyright and permission notice appear with all copies
of the Data Files or Software, or
(b) this copyright and permission notice appear in associated
Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF
ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT OF THIRD PARTY RIGHTS.
IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS
NOTICE BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL
DAMAGES, OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE,
DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THE DATA FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder
shall not be used in advertising or otherwise to promote the sale,
use or other dealings in these Data Files or Software without prior
written authorization of the copyright holder.
```

### Unlicense

This is the alternative to MIT in the Rust packages listed under `Unlicense OR MIT`. Source file `memchr 2.8.4/UNLICENSE`.

```text
This is free and unencumbered software released into the public domain.

Anyone is free to copy, modify, publish, use, compile, sell, or
distribute this software, either in source code form or as a compiled
binary, for any purpose, commercial or non-commercial, and by any
means.

In jurisdictions that recognize copyright laws, the author or authors
of this software dedicate any and all copyright interest in the
software to the public domain. We make this dedication for the benefit
of the public at large and to the detriment of our heirs and
successors. We intend this dedication to be an overt act of
relinquishment in perpetuity of all present and future rights to this
software under copyright law.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS BE LIABLE FOR ANY CLAIM, DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.

For more information, please refer to <http://unlicense.org/>
```

### Zlib

The terms below follow `zlib-rs 0.6.9/LICENSE`. The copyright lines for the individual crates appear in the inventory.

```text
This software is provided 'as-is', without any express or implied
warranty. In no event will the authors be held liable for any damages
arising from the use of this software.

Permission is granted to anyone to use this software for any purpose,
including commercial applications, and to alter it and redistribute it
freely, subject to the following restrictions:

1. The origin of this software must not be misrepresented; you must not
   claim that you wrote the original software. If you use this software
   in a product, an acknowledgment in the product documentation would be
   appreciated but is not required.

2. Altered source versions must be plainly marked as such, and must not be
   misrepresented as being the original software.

3. This notice may not be removed or altered from any source distribution.
```

### MPL-2.0

`option-ext 0.2.0/LICENSE.txt` and `fastrlp 0.3.1` and `0.4.0` (`LICENSE`) supply the Mozilla Public License. The text below comes from `option-ext`.

```text
Mozilla Public License Version 2.0
==================================

1. Definitions
--------------

1.1. "Contributor"
    means each individual or legal entity that creates, contributes to
    the creation of, or owns Covered Software.

1.2. "Contributor Version"
    means the combination of the Contributions of others (if any) used
    by a Contributor and that particular Contributor's Contribution.

1.3. "Contribution"
    means Covered Software of a particular Contributor.

1.4. "Covered Software"
    means Source Code Form to which the initial Contributor has attached
    the notice in Exhibit A, the Executable Form of such Source Code
    Form, and Modifications of such Source Code Form, in each case
    including portions thereof.

1.5. "Incompatible With Secondary Licenses"
    means

    (a) that the initial Contributor has attached the notice described
        in Exhibit B to the Covered Software; or

    (b) that the Covered Software was made available under the terms of
        version 1.1 or earlier of the License, but not also under the
        terms of a Secondary License.

1.6. "Executable Form"
    means any form of the work other than Source Code Form.

1.7. "Larger Work"
    means a work that combines Covered Software with other material, in
    a separate file or files, that is not Covered Software.

1.8. "License"
    means this document.

1.9. "Licensable"
    means having the right to grant, to the maximum extent possible,
    whether at the time of the initial grant or subsequently, any and
    all of the rights conveyed by this License.

1.10. "Modifications"
    means any of the following:

    (a) any file in Source Code Form that results from an addition to,
        deletion from, or modification of the contents of Covered
        Software; or

    (b) any new file in Source Code Form that contains any Covered
        Software.

1.11. "Patent Claims" of a Contributor
    means any patent claim(s), including without limitation, method,
    process, and apparatus claims, in any patent Licensable by such
    Contributor that would be infringed, but for the grant of the
    License, by the making, using, selling, offering for sale, having
    made, import, or transfer of either its Contributions or its
    Contributor Version.

1.12. "Secondary License"
    means either the GNU General Public License, Version 2.0, the GNU
    Lesser General Public License, Version 2.1, the GNU Affero General
    Public License, Version 3.0, or any later versions of those
    licenses.

1.13. "Source Code Form"
    means the form of the work preferred for making modifications.

1.14. "You" (or "Your")
    means an individual or a legal entity exercising rights under this
    License. For legal entities, "You" includes any entity that
    controls, is controlled by, or is under common control with You. For
    purposes of this definition, "control" means (a) the power, direct
    or indirect, to cause the direction or management of such entity,
    whether by contract or otherwise, or (b) ownership of more than
    fifty percent (50%) of the outstanding shares or beneficial
    ownership of such entity.

2. License Grants and Conditions
--------------------------------

2.1. Grants

Each Contributor hereby grants You a world-wide, royalty-free,
non-exclusive license:

(a) under intellectual property rights (other than patent or trademark)
    Licensable by such Contributor to use, reproduce, make available,
    modify, display, perform, distribute, and otherwise exploit its
    Contributions, either on an unmodified basis, with Modifications, or
    as part of a Larger Work; and

(b) under Patent Claims of such Contributor to make, use, sell, offer
    for sale, have made, import, and otherwise transfer either its
    Contributions or its Contributor Version.

2.2. Effective Date

The licenses granted in Section 2.1 with respect to any Contribution
become effective for each Contribution on the date the Contributor first
distributes such Contribution.

2.3. Limitations on Grant Scope

The licenses granted in this Section 2 are the only rights granted under
this License. No additional rights or licenses will be implied from the
distribution or licensing of Covered Software under this License.
Notwithstanding Section 2.1(b) above, no patent license is granted by a
Contributor:

(a) for any code that a Contributor has removed from Covered Software;
    or

(b) for infringements caused by: (i) Your and any other third party's
    modifications of Covered Software, or (ii) the combination of its
    Contributions with other software (except as part of its Contributor
    Version); or

(c) under Patent Claims infringed by Covered Software in the absence of
    its Contributions.

This License does not grant any rights in the trademarks, service marks,
or logos of any Contributor (except as may be necessary to comply with
the notice requirements in Section 3.4).

2.4. Subsequent Licenses

No Contributor makes additional grants as a result of Your choice to
distribute the Covered Software under a subsequent version of this
License (see Section 10.2) or under the terms of a Secondary License (if
permitted under the terms of Section 3.3).

2.5. Representation

Each Contributor represents that the Contributor believes its
Contributions are its original creation(s) or it has sufficient rights
to grant the rights to its Contributions conveyed by this License.

2.6. Fair Use

This License is not intended to limit any rights You have under
applicable copyright doctrines of fair use, fair dealing, or other
equivalents.

2.7. Conditions

Sections 3.1, 3.2, 3.3, and 3.4 are conditions of the licenses granted
in Section 2.1.

3. Responsibilities
-------------------

3.1. Distribution of Source Form

All distribution of Covered Software in Source Code Form, including any
Modifications that You create or to which You contribute, must be under
the terms of this License. You must inform recipients that the Source
Code Form of the Covered Software is governed by the terms of this
License, and how they can obtain a copy of this License. You may not
attempt to alter or restrict the recipients' rights in the Source Code
Form.

3.2. Distribution of Executable Form

If You distribute Covered Software in Executable Form then:

(a) such Covered Software must also be made available in Source Code
    Form, as described in Section 3.1, and You must inform recipients of
    the Executable Form how they can obtain a copy of such Source Code
    Form by reasonable means in a timely manner, at a charge no more
    than the cost of distribution to the recipient; and

(b) You may distribute such Executable Form under the terms of this
    License, or sublicense it under different terms, provided that the
    license for the Executable Form does not attempt to limit or alter
    the recipients' rights in the Source Code Form under this License.

3.3. Distribution of a Larger Work

You may create and distribute a Larger Work under terms of Your choice,
provided that You also comply with the requirements of this License for
the Covered Software. If the Larger Work is a combination of Covered
Software with a work governed by one or more Secondary Licenses, and the
Covered Software is not Incompatible With Secondary Licenses, this
License permits You to additionally distribute such Covered Software
under the terms of such Secondary License(s), so that the recipient of
the Larger Work may, at their option, further distribute the Covered
Software under the terms of either this License or such Secondary
License(s).

3.4. Notices

You may not remove or alter the substance of any license notices
(including copyright notices, patent notices, disclaimers of warranty,
or limitations of liability) contained within the Source Code Form of
the Covered Software, except that You may alter any license notices to
the extent required to remedy known factual inaccuracies.

3.5. Application of Additional Terms

You may choose to offer, and to charge a fee for, warranty, support,
indemnity or liability obligations to one or more recipients of Covered
Software. However, You may do so only on Your own behalf, and not on
behalf of any Contributor. You must make it absolutely clear that any
such warranty, support, indemnity, or liability obligation is offered by
You alone, and You hereby agree to indemnify every Contributor for any
liability incurred by such Contributor as a result of warranty, support,
indemnity or liability terms You offer. You may include additional
disclaimers of warranty and limitations of liability specific to any
jurisdiction.

4. Inability to Comply Due to Statute or Regulation
---------------------------------------------------

If it is impossible for You to comply with any of the terms of this
License with respect to some or all of the Covered Software due to
statute, judicial order, or regulation then You must: (a) comply with
the terms of this License to the maximum extent possible; and (b)
describe the limitations and the code they affect. Such description must
be placed in a text file included with all distributions of the Covered
Software under this License. Except to the extent prohibited by statute
or regulation, such description must be sufficiently detailed for a
recipient of ordinary skill to be able to understand it.

5. Termination
--------------

5.1. The rights granted under this License will terminate automatically
if You fail to comply with any of its terms. However, if You become
compliant, then the rights granted under this License from a particular
Contributor are reinstated (a) provisionally, unless and until such
Contributor explicitly and finally terminates Your grants, and (b) on an
ongoing basis, if such Contributor fails to notify You of the
non-compliance by some reasonable means prior to 60 days after You have
come back into compliance. Moreover, Your grants from a particular
Contributor are reinstated on an ongoing basis if such Contributor
notifies You of the non-compliance by some reasonable means, this is the
first time You have received notice of non-compliance with this License
from such Contributor, and You become compliant prior to 30 days after
Your receipt of the notice.

5.2. If You initiate litigation against any entity by asserting a patent
infringement claim (excluding declaratory judgment actions,
counter-claims, and cross-claims) alleging that a Contributor Version
directly or indirectly infringes any patent, then the rights granted to
You by any and all Contributors for the Covered Software under Section
2.1 of this License shall terminate.

5.3. In the event of termination under Sections 5.1 or 5.2 above, all
end user license agreements (excluding distributors and resellers) which
have been validly granted by You or Your distributors under this License
prior to termination shall survive termination.

************************************************************************
*                                                                      *
*  6. Disclaimer of Warranty                                           *
*  -------------------------                                           *
*                                                                      *
*  Covered Software is provided under this License on an "as is"       *
*  basis, without warranty of any kind, either expressed, implied, or  *
*  statutory, including, without limitation, warranties that the       *
*  Covered Software is free of defects, merchantable, fit for a        *
*  particular purpose or non-infringing. The entire risk as to the     *
*  quality and performance of the Covered Software is with You.        *
*  Should any Covered Software prove defective in any respect, You     *
*  (not any Contributor) assume the cost of any necessary servicing,   *
*  repair, or correction. This disclaimer of warranty constitutes an   *
*  essential part of this License. No use of any Covered Software is   *
*  authorized under this License except under this disclaimer.         *
*                                                                      *
************************************************************************

************************************************************************
*                                                                      *
*  7. Limitation of Liability                                          *
*  --------------------------                                          *
*                                                                      *
*  Under no circumstances and under no legal theory, whether tort      *
*  (including negligence), contract, or otherwise, shall any           *
*  Contributor, or anyone who distributes Covered Software as          *
*  permitted above, be liable to You for any direct, indirect,         *
*  special, incidental, or consequential damages of any character      *
*  including, without limitation, damages for lost profits, loss of    *
*  goodwill, work stoppage, computer failure or malfunction, or any    *
*  and all other commercial damages or losses, even if such party      *
*  shall have been informed of the possibility of such damages. This   *
*  limitation of liability shall not apply to liability for death or   *
*  personal injury resulting from such party's negligence to the       *
*  extent applicable law prohibits such limitation. Some               *
*  jurisdictions do not allow the exclusion or limitation of           *
*  incidental or consequential damages, so this exclusion and          *
*  limitation may not apply to You.                                    *
*                                                                      *
************************************************************************

8. Litigation
-------------

Any litigation relating to this License may be brought only in the
courts of a jurisdiction where the defendant maintains its principal
place of business and such litigation shall be governed by laws of that
jurisdiction, without reference to its conflict-of-law provisions.
Nothing in this Section shall prevent a party's ability to bring
cross-claims or counter-claims.

9. Miscellaneous
----------------

This License represents the complete agreement concerning the subject
matter hereof. If any provision of this License is held to be
unenforceable, such provision shall be reformed only to the extent
necessary to make it enforceable. Any law or regulation which provides
that the language of a contract shall be construed against the drafter
shall not be used to construe this License against a Contributor.

10. Versions of the License
---------------------------

10.1. New Versions

Mozilla Foundation is the license steward. Except as provided in Section
10.3, no one other than the license steward has the right to modify or
publish new versions of this License. Each version will be given a
distinguishing version number.

10.2. Effect of New Versions

You may distribute the Covered Software under the terms of the version
of the License under which You originally received the Covered Software,
or under the terms of any subsequent version published by the license
steward.

10.3. Modified Versions

If you create software not governed by this License, and you want to
create a new license for such software, you may create and use a
modified version of this License if you rename the license and remove
any references to the name of the license steward (except to note that
such modified license differs from this License).

10.4. Distributing Source Code Form that is Incompatible With Secondary
Licenses

If You choose to distribute Source Code Form that is Incompatible With
Secondary Licenses under the terms of this version of the License, the
notice described in Exhibit B of this License must be attached.

Exhibit A - Source Code Form License Notice
-------------------------------------------

  This Source Code Form is subject to the terms of the Mozilla Public
  License, v. 2.0. If a copy of the MPL was not distributed with this
  file, You can obtain one at https://mozilla.org/MPL/2.0/.

If it is not possible or desirable to put the notice in a particular
file, then You may include the notice in a location (such as a LICENSE
file in a relevant directory) where a recipient would be likely to look
for such a notice.

You may add additional accurate notices of copyright ownership.

Exhibit B - "Incompatible With Secondary Licenses" Notice
---------------------------------------------------------

  This Source Code Form is "Incompatible With Secondary Licenses", as
  defined by the Mozilla Public License, v. 2.0.
```

### LGPL-3.0-only

The five Malachite 0.4.22 manifests specify this version. Their source headers allow version 3 or later. This copy of version 3 comes from the local GNU libunistring licence file `LICENSE.LIB`. It incorporates [GPL version 3](#gpl-30).

```text
		   GNU LESSER GENERAL PUBLIC LICENSE
                       Version 3, 29 June 2007

 Copyright (C) 2007 Free Software Foundation, Inc. <http://fsf.org/>
 Everyone is permitted to copy and distribute verbatim copies
 of this license document, but changing it is not allowed.


  This version of the GNU Lesser General Public License incorporates
the terms and conditions of version 3 of the GNU General Public
License, supplemented by the additional permissions listed below.

  0. Additional Definitions.

  As used herein, "this License" refers to version 3 of the GNU Lesser
General Public License, and the "GNU GPL" refers to version 3 of the GNU
General Public License.

  "The Library" refers to a covered work governed by this License,
other than an Application or a Combined Work as defined below.

  An "Application" is any work that makes use of an interface provided
by the Library, but which is not otherwise based on the Library.
Defining a subclass of a class defined by the Library is deemed a mode
of using an interface provided by the Library.

  A "Combined Work" is a work produced by combining or linking an
Application with the Library.  The particular version of the Library
with which the Combined Work was made is also called the "Linked
Version".

  The "Minimal Corresponding Source" for a Combined Work means the
Corresponding Source for the Combined Work, excluding any source code
for portions of the Combined Work that, considered in isolation, are
based on the Application, and not on the Linked Version.

  The "Corresponding Application Code" for a Combined Work means the
object code and/or source code for the Application, including any data
and utility programs needed for reproducing the Combined Work from the
Application, but excluding the System Libraries of the Combined Work.

  1. Exception to Section 3 of the GNU GPL.

  You may convey a covered work under sections 3 and 4 of this License
without being bound by section 3 of the GNU GPL.

  2. Conveying Modified Versions.

  If you modify a copy of the Library, and, in your modifications, a
facility refers to a function or data to be supplied by an Application
that uses the facility (other than as an argument passed when the
facility is invoked), then you may convey a copy of the modified
version:

   a) under this License, provided that you make a good faith effort to
   ensure that, in the event an Application does not supply the
   function or data, the facility still operates, and performs
   whatever part of its purpose remains meaningful, or

   b) under the GNU GPL, with none of the additional permissions of
   this License applicable to that copy.

  3. Object Code Incorporating Material from Library Header Files.

  The object code form of an Application may incorporate material from
a header file that is part of the Library.  You may convey such object
code under terms of your choice, provided that, if the incorporated
material is not limited to numerical parameters, data structure
layouts and accessors, or small macros, inline functions and templates
(ten or fewer lines in length), you do both of the following:

   a) Give prominent notice with each copy of the object code that the
   Library is used in it and that the Library and its use are
   covered by this License.

   b) Accompany the object code with a copy of the GNU GPL and this license
   document.

  4. Combined Works.

  You may convey a Combined Work under terms of your choice that,
taken together, effectively do not restrict modification of the
portions of the Library contained in the Combined Work and reverse
engineering for debugging such modifications, if you also do each of
the following:

   a) Give prominent notice with each copy of the Combined Work that
   the Library is used in it and that the Library and its use are
   covered by this License.

   b) Accompany the Combined Work with a copy of the GNU GPL and this license
   document.

   c) For a Combined Work that displays copyright notices during
   execution, include the copyright notice for the Library among
   these notices, as well as a reference directing the user to the
   copies of the GNU GPL and this license document.

   d) Do one of the following:

       0) Convey the Minimal Corresponding Source under the terms of this
       License, and the Corresponding Application Code in a form
       suitable for, and under terms that permit, the user to
       recombine or relink the Application with a modified version of
       the Linked Version to produce a modified Combined Work, in the
       manner specified by section 6 of the GNU GPL for conveying
       Corresponding Source.

       1) Use a suitable shared library mechanism for linking with the
       Library.  A suitable mechanism is one that (a) uses at run time
       a copy of the Library already present on the user's computer
       system, and (b) will operate properly with a modified version
       of the Library that is interface-compatible with the Linked
       Version.

   e) Provide Installation Information, but only if you would otherwise
   be required to provide such information under section 6 of the
   GNU GPL, and only to the extent that such information is
   necessary to install and execute a modified version of the
   Combined Work produced by recombining or relinking the
   Application with a modified version of the Linked Version. (If
   you use option 4d0, the Installation Information must accompany
   the Minimal Corresponding Source and Corresponding Application
   Code. If you use option 4d1, you must provide the Installation
   Information in the manner specified by section 6 of the GNU GPL
   for conveying Corresponding Source.)

  5. Combined Libraries.

  You may place library facilities that are a work based on the
Library side by side in a single library together with other library
facilities that are not Applications and are not covered by this
License, and convey such a combined library under terms of your
choice, if you do both of the following:

   a) Accompany the combined library with a copy of the same work based
   on the Library, uncombined with any other library facilities,
   conveyed under the terms of this License.

   b) Give prominent notice with the combined library that part of it
   is a work based on the Library, and explaining where to find the
   accompanying uncombined form of the same work.

  6. Revised Versions of the GNU Lesser General Public License.

  The Free Software Foundation may publish revised and/or new versions
of the GNU Lesser General Public License from time to time. Such new
versions will be similar in spirit to the present version, but may
differ in detail to address new problems or concerns.

  Each version is given a distinguishing version number. If the
Library as you received it specifies that a certain numbered version
of the GNU Lesser General Public License "or any later version"
applies to it, you have the option of following the terms and
conditions either of that published version or of any later version
published by the Free Software Foundation. If the Library as you
received it does not specify a version number of the GNU Lesser
General Public License, you may choose any version of the GNU Lesser
General Public License ever published by the Free Software Foundation.

  If the Library as you received it specifies that a proxy can decide
whether future versions of the GNU Lesser General Public License shall
apply, that proxy's public statement of acceptance of any version is
permanent authorization for you to choose that version for the
Library.
```

### GPL-3.0

LGPL version 3 incorporates these terms. `liblzma-sys 0.4.11/xz/COPYING.GPLv3` and both iden3 test directories in `circom-witnesscalc 0.2.1` supply the same licence document.

```text
                    GNU GENERAL PUBLIC LICENSE
                       Version 3, 29 June 2007

 Copyright (C) 2007 Free Software Foundation, Inc. <https://fsf.org/>
 Everyone is permitted to copy and distribute verbatim copies
 of this license document, but changing it is not allowed.

                            Preamble

  The GNU General Public License is a free, copyleft license for
software and other kinds of works.

  The licenses for most software and other practical works are designed
to take away your freedom to share and change the works.  By contrast,
the GNU General Public License is intended to guarantee your freedom to
share and change all versions of a program--to make sure it remains free
software for all its users.  We, the Free Software Foundation, use the
GNU General Public License for most of our software; it applies also to
any other work released this way by its authors.  You can apply it to
your programs, too.

  When we speak of free software, we are referring to freedom, not
price.  Our General Public Licenses are designed to make sure that you
have the freedom to distribute copies of free software (and charge for
them if you wish), that you receive source code or can get it if you
want it, that you can change the software or use pieces of it in new
free programs, and that you know you can do these things.

  To protect your rights, we need to prevent others from denying you
these rights or asking you to surrender the rights.  Therefore, you have
certain responsibilities if you distribute copies of the software, or if
you modify it: responsibilities to respect the freedom of others.

  For example, if you distribute copies of such a program, whether
gratis or for a fee, you must pass on to the recipients the same
freedoms that you received.  You must make sure that they, too, receive
or can get the source code.  And you must show them these terms so they
know their rights.

  Developers that use the GNU GPL protect your rights with two steps:
(1) assert copyright on the software, and (2) offer you this License
giving you legal permission to copy, distribute and/or modify it.

  For the developers' and authors' protection, the GPL clearly explains
that there is no warranty for this free software.  For both users' and
authors' sake, the GPL requires that modified versions be marked as
changed, so that their problems will not be attributed erroneously to
authors of previous versions.

  Some devices are designed to deny users access to install or run
modified versions of the software inside them, although the manufacturer
can do so.  This is fundamentally incompatible with the aim of
protecting users' freedom to change the software.  The systematic
pattern of such abuse occurs in the area of products for individuals to
use, which is precisely where it is most unacceptable.  Therefore, we
have designed this version of the GPL to prohibit the practice for those
products.  If such problems arise substantially in other domains, we
stand ready to extend this provision to those domains in future versions
of the GPL, as needed to protect the freedom of users.

  Finally, every program is threatened constantly by software patents.
States should not allow patents to restrict development and use of
software on general-purpose computers, but in those that do, we wish to
avoid the special danger that patents applied to a free program could
make it effectively proprietary.  To prevent this, the GPL assures that
patents cannot be used to render the program non-free.

  The precise terms and conditions for copying, distribution and
modification follow.

                       TERMS AND CONDITIONS

  0. Definitions.

  "This License" refers to version 3 of the GNU General Public License.

  "Copyright" also means copyright-like laws that apply to other kinds of
works, such as semiconductor masks.

  "The Program" refers to any copyrightable work licensed under this
License.  Each licensee is addressed as "you".  "Licensees" and
"recipients" may be individuals or organizations.

  To "modify" a work means to copy from or adapt all or part of the work
in a fashion requiring copyright permission, other than the making of an
exact copy.  The resulting work is called a "modified version" of the
earlier work or a work "based on" the earlier work.

  A "covered work" means either the unmodified Program or a work based
on the Program.

  To "propagate" a work means to do anything with it that, without
permission, would make you directly or secondarily liable for
infringement under applicable copyright law, except executing it on a
computer or modifying a private copy.  Propagation includes copying,
distribution (with or without modification), making available to the
public, and in some countries other activities as well.

  To "convey" a work means any kind of propagation that enables other
parties to make or receive copies.  Mere interaction with a user through
a computer network, with no transfer of a copy, is not conveying.

  An interactive user interface displays "Appropriate Legal Notices"
to the extent that it includes a convenient and prominently visible
feature that (1) displays an appropriate copyright notice, and (2)
tells the user that there is no warranty for the work (except to the
extent that warranties are provided), that licensees may convey the
work under this License, and how to view a copy of this License.  If
the interface presents a list of user commands or options, such as a
menu, a prominent item in the list meets this criterion.

  1. Source Code.

  The "source code" for a work means the preferred form of the work
for making modifications to it.  "Object code" means any non-source
form of a work.

  A "Standard Interface" means an interface that either is an official
standard defined by a recognized standards body, or, in the case of
interfaces specified for a particular programming language, one that
is widely used among developers working in that language.

  The "System Libraries" of an executable work include anything, other
than the work as a whole, that (a) is included in the normal form of
packaging a Major Component, but which is not part of that Major
Component, and (b) serves only to enable use of the work with that
Major Component, or to implement a Standard Interface for which an
implementation is available to the public in source code form.  A
"Major Component", in this context, means a major essential component
(kernel, window system, and so on) of the specific operating system
(if any) on which the executable work runs, or a compiler used to
produce the work, or an object code interpreter used to run it.

  The "Corresponding Source" for a work in object code form means all
the source code needed to generate, install, and (for an executable
work) run the object code and to modify the work, including scripts to
control those activities.  However, it does not include the work's
System Libraries, or general-purpose tools or generally available free
programs which are used unmodified in performing those activities but
which are not part of the work.  For example, Corresponding Source
includes interface definition files associated with source files for
the work, and the source code for shared libraries and dynamically
linked subprograms that the work is specifically designed to require,
such as by intimate data communication or control flow between those
subprograms and other parts of the work.

  The Corresponding Source need not include anything that users
can regenerate automatically from other parts of the Corresponding
Source.

  The Corresponding Source for a work in source code form is that
same work.

  2. Basic Permissions.

  All rights granted under this License are granted for the term of
copyright on the Program, and are irrevocable provided the stated
conditions are met.  This License explicitly affirms your unlimited
permission to run the unmodified Program.  The output from running a
covered work is covered by this License only if the output, given its
content, constitutes a covered work.  This License acknowledges your
rights of fair use or other equivalent, as provided by copyright law.

  You may make, run and propagate covered works that you do not
convey, without conditions so long as your license otherwise remains
in force.  You may convey covered works to others for the sole purpose
of having them make modifications exclusively for you, or provide you
with facilities for running those works, provided that you comply with
the terms of this License in conveying all material for which you do
not control copyright.  Those thus making or running the covered works
for you must do so exclusively on your behalf, under your direction
and control, on terms that prohibit them from making any copies of
your copyrighted material outside their relationship with you.

  Conveying under any other circumstances is permitted solely under
the conditions stated below.  Sublicensing is not allowed; section 10
makes it unnecessary.

  3. Protecting Users' Legal Rights From Anti-Circumvention Law.

  No covered work shall be deemed part of an effective technological
measure under any applicable law fulfilling obligations under article
11 of the WIPO copyright treaty adopted on 20 December 1996, or
similar laws prohibiting or restricting circumvention of such
measures.

  When you convey a covered work, you waive any legal power to forbid
circumvention of technological measures to the extent such circumvention
is effected by exercising rights under this License with respect to
the covered work, and you disclaim any intention to limit operation or
modification of the work as a means of enforcing, against the work's
users, your or third parties' legal rights to forbid circumvention of
technological measures.

  4. Conveying Verbatim Copies.

  You may convey verbatim copies of the Program's source code as you
receive it, in any medium, provided that you conspicuously and
appropriately publish on each copy an appropriate copyright notice;
keep intact all notices stating that this License and any
non-permissive terms added in accord with section 7 apply to the code;
keep intact all notices of the absence of any warranty; and give all
recipients a copy of this License along with the Program.

  You may charge any price or no price for each copy that you convey,
and you may offer support or warranty protection for a fee.

  5. Conveying Modified Source Versions.

  You may convey a work based on the Program, or the modifications to
produce it from the Program, in the form of source code under the
terms of section 4, provided that you also meet all of these conditions:

    a) The work must carry prominent notices stating that you modified
    it, and giving a relevant date.

    b) The work must carry prominent notices stating that it is
    released under this License and any conditions added under section
    7.  This requirement modifies the requirement in section 4 to
    "keep intact all notices".

    c) You must license the entire work, as a whole, under this
    License to anyone who comes into possession of a copy.  This
    License will therefore apply, along with any applicable section 7
    additional terms, to the whole of the work, and all its parts,
    regardless of how they are packaged.  This License gives no
    permission to license the work in any other way, but it does not
    invalidate such permission if you have separately received it.

    d) If the work has interactive user interfaces, each must display
    Appropriate Legal Notices; however, if the Program has interactive
    interfaces that do not display Appropriate Legal Notices, your
    work need not make them do so.

  A compilation of a covered work with other separate and independent
works, which are not by their nature extensions of the covered work,
and which are not combined with it such as to form a larger program,
in or on a volume of a storage or distribution medium, is called an
"aggregate" if the compilation and its resulting copyright are not
used to limit the access or legal rights of the compilation's users
beyond what the individual works permit.  Inclusion of a covered work
in an aggregate does not cause this License to apply to the other
parts of the aggregate.

  6. Conveying Non-Source Forms.

  You may convey a covered work in object code form under the terms
of sections 4 and 5, provided that you also convey the
machine-readable Corresponding Source under the terms of this License,
in one of these ways:

    a) Convey the object code in, or embodied in, a physical product
    (including a physical distribution medium), accompanied by the
    Corresponding Source fixed on a durable physical medium
    customarily used for software interchange.

    b) Convey the object code in, or embodied in, a physical product
    (including a physical distribution medium), accompanied by a
    written offer, valid for at least three years and valid for as
    long as you offer spare parts or customer support for that product
    model, to give anyone who possesses the object code either (1) a
    copy of the Corresponding Source for all the software in the
    product that is covered by this License, on a durable physical
    medium customarily used for software interchange, for a price no
    more than your reasonable cost of physically performing this
    conveying of source, or (2) access to copy the
    Corresponding Source from a network server at no charge.

    c) Convey individual copies of the object code with a copy of the
    written offer to provide the Corresponding Source.  This
    alternative is allowed only occasionally and noncommercially, and
    only if you received the object code with such an offer, in accord
    with subsection 6b.

    d) Convey the object code by offering access from a designated
    place (gratis or for a charge), and offer equivalent access to the
    Corresponding Source in the same way through the same place at no
    further charge.  You need not require recipients to copy the
    Corresponding Source along with the object code.  If the place to
    copy the object code is a network server, the Corresponding Source
    may be on a different server (operated by you or a third party)
    that supports equivalent copying facilities, provided you maintain
    clear directions next to the object code saying where to find the
    Corresponding Source.  Regardless of what server hosts the
    Corresponding Source, you remain obligated to ensure that it is
    available for as long as needed to satisfy these requirements.

    e) Convey the object code using peer-to-peer transmission, provided
    you inform other peers where the object code and Corresponding
    Source of the work are being offered to the general public at no
    charge under subsection 6d.

  A separable portion of the object code, whose source code is excluded
from the Corresponding Source as a System Library, need not be
included in conveying the object code work.

  A "User Product" is either (1) a "consumer product", which means any
tangible personal property which is normally used for personal, family,
or household purposes, or (2) anything designed or sold for incorporation
into a dwelling.  In determining whether a product is a consumer product,
doubtful cases shall be resolved in favor of coverage.  For a particular
product received by a particular user, "normally used" refers to a
typical or common use of that class of product, regardless of the status
of the particular user or of the way in which the particular user
actually uses, or expects or is expected to use, the product.  A product
is a consumer product regardless of whether the product has substantial
commercial, industrial or non-consumer uses, unless such uses represent
the only significant mode of use of the product.

  "Installation Information" for a User Product means any methods,
procedures, authorization keys, or other information required to install
and execute modified versions of a covered work in that User Product from
a modified version of its Corresponding Source.  The information must
suffice to ensure that the continued functioning of the modified object
code is in no case prevented or interfered with solely because
modification has been made.

  If you convey an object code work under this section in, or with, or
specifically for use in, a User Product, and the conveying occurs as
part of a transaction in which the right of possession and use of the
User Product is transferred to the recipient in perpetuity or for a
fixed term (regardless of how the transaction is characterized), the
Corresponding Source conveyed under this section must be accompanied
by the Installation Information.  But this requirement does not apply
if neither you nor any third party retains the ability to install
modified object code on the User Product (for example, the work has
been installed in ROM).

  The requirement to provide Installation Information does not include a
requirement to continue to provide support service, warranty, or updates
for a work that has been modified or installed by the recipient, or for
the User Product in which it has been modified or installed.  Access to a
network may be denied when the modification itself materially and
adversely affects the operation of the network or violates the rules and
protocols for communication across the network.

  Corresponding Source conveyed, and Installation Information provided,
in accord with this section must be in a format that is publicly
documented (and with an implementation available to the public in
source code form), and must require no special password or key for
unpacking, reading or copying.

  7. Additional Terms.

  "Additional permissions" are terms that supplement the terms of this
License by making exceptions from one or more of its conditions.
Additional permissions that are applicable to the entire Program shall
be treated as though they were included in this License, to the extent
that they are valid under applicable law.  If additional permissions
apply only to part of the Program, that part may be used separately
under those permissions, but the entire Program remains governed by
this License without regard to the additional permissions.

  When you convey a copy of a covered work, you may at your option
remove any additional permissions from that copy, or from any part of
it.  (Additional permissions may be written to require their own
removal in certain cases when you modify the work.)  You may place
additional permissions on material, added by you to a covered work,
for which you have or can give appropriate copyright permission.

  Notwithstanding any other provision of this License, for material you
add to a covered work, you may (if authorized by the copyright holders of
that material) supplement the terms of this License with terms:

    a) Disclaiming warranty or limiting liability differently from the
    terms of sections 15 and 16 of this License; or

    b) Requiring preservation of specified reasonable legal notices or
    author attributions in that material or in the Appropriate Legal
    Notices displayed by works containing it; or

    c) Prohibiting misrepresentation of the origin of that material, or
    requiring that modified versions of such material be marked in
    reasonable ways as different from the original version; or

    d) Limiting the use for publicity purposes of names of licensors or
    authors of the material; or

    e) Declining to grant rights under trademark law for use of some
    trade names, trademarks, or service marks; or

    f) Requiring indemnification of licensors and authors of that
    material by anyone who conveys the material (or modified versions of
    it) with contractual assumptions of liability to the recipient, for
    any liability that these contractual assumptions directly impose on
    those licensors and authors.

  All other non-permissive additional terms are considered "further
restrictions" within the meaning of section 10.  If the Program as you
received it, or any part of it, contains a notice stating that it is
governed by this License along with a term that is a further
restriction, you may remove that term.  If a license document contains
a further restriction but permits relicensing or conveying under this
License, you may add to a covered work material governed by the terms
of that license document, provided that the further restriction does
not survive such relicensing or conveying.

  If you add terms to a covered work in accord with this section, you
must place, in the relevant source files, a statement of the
additional terms that apply to those files, or a notice indicating
where to find the applicable terms.

  Additional terms, permissive or non-permissive, may be stated in the
form of a separately written license, or stated as exceptions;
the above requirements apply either way.

  8. Termination.

  You may not propagate or modify a covered work except as expressly
provided under this License.  Any attempt otherwise to propagate or
modify it is void, and will automatically terminate your rights under
this License (including any patent licenses granted under the third
paragraph of section 11).

  However, if you cease all violation of this License, then your
license from a particular copyright holder is reinstated (a)
provisionally, unless and until the copyright holder explicitly and
finally terminates your license, and (b) permanently, if the copyright
holder fails to notify you of the violation by some reasonable means
prior to 60 days after the cessation.

  Moreover, your license from a particular copyright holder is
reinstated permanently if the copyright holder notifies you of the
violation by some reasonable means, this is the first time you have
received notice of violation of this License (for any work) from that
copyright holder, and you cure the violation prior to 30 days after
your receipt of the notice.

  Termination of your rights under this section does not terminate the
licenses of parties who have received copies or rights from you under
this License.  If your rights have been terminated and not permanently
reinstated, you do not qualify to receive new licenses for the same
material under section 10.

  9. Acceptance Not Required for Having Copies.

  You are not required to accept this License in order to receive or
run a copy of the Program.  Ancillary propagation of a covered work
occurring solely as a consequence of using peer-to-peer transmission
to receive a copy likewise does not require acceptance.  However,
nothing other than this License grants you permission to propagate or
modify any covered work.  These actions infringe copyright if you do
not accept this License.  Therefore, by modifying or propagating a
covered work, you indicate your acceptance of this License to do so.

  10. Automatic Licensing of Downstream Recipients.

  Each time you convey a covered work, the recipient automatically
receives a license from the original licensors, to run, modify and
propagate that work, subject to this License.  You are not responsible
for enforcing compliance by third parties with this License.

  An "entity transaction" is a transaction transferring control of an
organization, or substantially all assets of one, or subdividing an
organization, or merging organizations.  If propagation of a covered
work results from an entity transaction, each party to that
transaction who receives a copy of the work also receives whatever
licenses to the work the party's predecessor in interest had or could
give under the previous paragraph, plus a right to possession of the
Corresponding Source of the work from the predecessor in interest, if
the predecessor has it or can get it with reasonable efforts.

  You may not impose any further restrictions on the exercise of the
rights granted or affirmed under this License.  For example, you may
not impose a license fee, royalty, or other charge for exercise of
rights granted under this License, and you may not initiate litigation
(including a cross-claim or counterclaim in a lawsuit) alleging that
any patent claim is infringed by making, using, selling, offering for
sale, or importing the Program or any portion of it.

  11. Patents.

  A "contributor" is a copyright holder who authorizes use under this
License of the Program or a work on which the Program is based.  The
work thus licensed is called the contributor's "contributor version".

  A contributor's "essential patent claims" are all patent claims
owned or controlled by the contributor, whether already acquired or
hereafter acquired, that would be infringed by some manner, permitted
by this License, of making, using, or selling its contributor version,
but do not include claims that would be infringed only as a
consequence of further modification of the contributor version.  For
purposes of this definition, "control" includes the right to grant
patent sublicenses in a manner consistent with the requirements of
this License.

  Each contributor grants you a non-exclusive, worldwide, royalty-free
patent license under the contributor's essential patent claims, to
make, use, sell, offer for sale, import and otherwise run, modify and
propagate the contents of its contributor version.

  In the following three paragraphs, a "patent license" is any express
agreement or commitment, however denominated, not to enforce a patent
(such as an express permission to practice a patent or covenant not to
sue for patent infringement).  To "grant" such a patent license to a
party means to make such an agreement or commitment not to enforce a
patent against the party.

  If you convey a covered work, knowingly relying on a patent license,
and the Corresponding Source of the work is not available for anyone
to copy, free of charge and under the terms of this License, through a
publicly available network server or other readily accessible means,
then you must either (1) cause the Corresponding Source to be so
available, or (2) arrange to deprive yourself of the benefit of the
patent license for this particular work, or (3) arrange, in a manner
consistent with the requirements of this License, to extend the patent
license to downstream recipients.  "Knowingly relying" means you have
actual knowledge that, but for the patent license, your conveying the
covered work in a country, or your recipient's use of the covered work
in a country, would infringe one or more identifiable patents in that
country that you have reason to believe are valid.

  If, pursuant to or in connection with a single transaction or
arrangement, you convey, or propagate by procuring conveyance of, a
covered work, and grant a patent license to some of the parties
receiving the covered work authorizing them to use, propagate, modify
or convey a specific copy of the covered work, then the patent license
you grant is automatically extended to all recipients of the covered
work and works based on it.

  A patent license is "discriminatory" if it does not include within
the scope of its coverage, prohibits the exercise of, or is
conditioned on the non-exercise of one or more of the rights that are
specifically granted under this License.  You may not convey a covered
work if you are a party to an arrangement with a third party that is
in the business of distributing software, under which you make payment
to the third party based on the extent of your activity of conveying
the work, and under which the third party grants, to any of the
parties who would receive the covered work from you, a discriminatory
patent license (a) in connection with copies of the covered work
conveyed by you (or copies made from those copies), or (b) primarily
for and in connection with specific products or compilations that
contain the covered work, unless you entered into that arrangement,
or that patent license was granted, prior to 28 March 2007.

  Nothing in this License shall be construed as excluding or limiting
any implied license or other defenses to infringement that may
otherwise be available to you under applicable patent law.

  12. No Surrender of Others' Freedom.

  If conditions are imposed on you (whether by court order, agreement or
otherwise) that contradict the conditions of this License, they do not
excuse you from the conditions of this License.  If you cannot convey a
covered work so as to satisfy simultaneously your obligations under this
License and any other pertinent obligations, then as a consequence you may
not convey it at all.  For example, if you agree to terms that obligate you
to collect a royalty for further conveying from those to whom you convey
the Program, the only way you could satisfy both those terms and this
License would be to refrain entirely from conveying the Program.

  13. Use with the GNU Affero General Public License.

  Notwithstanding any other provision of this License, you have
permission to link or combine any covered work with a work licensed
under version 3 of the GNU Affero General Public License into a single
combined work, and to convey the resulting work.  The terms of this
License will continue to apply to the part which is the covered work,
but the special requirements of the GNU Affero General Public License,
section 13, concerning interaction through a network will apply to the
combination as such.

  14. Revised Versions of this License.

  The Free Software Foundation may publish revised and/or new versions of
the GNU General Public License from time to time.  Such new versions will
be similar in spirit to the present version, but may differ in detail to
address new problems or concerns.

  Each version is given a distinguishing version number.  If the
Program specifies that a certain numbered version of the GNU General
Public License "or any later version" applies to it, you have the
option of following the terms and conditions either of that numbered
version or of any later version published by the Free Software
Foundation.  If the Program does not specify a version number of the
GNU General Public License, you may choose any version ever published
by the Free Software Foundation.

  If the Program specifies that a proxy can decide which future
versions of the GNU General Public License can be used, that proxy's
public statement of acceptance of a version permanently authorizes you
to choose that version for the Program.

  Later license versions may give you additional or different
permissions.  However, no additional obligations are imposed on any
author or copyright holder as a result of your choosing to follow a
later version.

  15. Disclaimer of Warranty.

  THERE IS NO WARRANTY FOR THE PROGRAM, TO THE EXTENT PERMITTED BY
APPLICABLE LAW.  EXCEPT WHEN OTHERWISE STATED IN WRITING THE COPYRIGHT
HOLDERS AND/OR OTHER PARTIES PROVIDE THE PROGRAM "AS IS" WITHOUT WARRANTY
OF ANY KIND, EITHER EXPRESSED OR IMPLIED, INCLUDING, BUT NOT LIMITED TO,
THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
PURPOSE.  THE ENTIRE RISK AS TO THE QUALITY AND PERFORMANCE OF THE PROGRAM
IS WITH YOU.  SHOULD THE PROGRAM PROVE DEFECTIVE, YOU ASSUME THE COST OF
ALL NECESSARY SERVICING, REPAIR OR CORRECTION.

  16. Limitation of Liability.

  IN NO EVENT UNLESS REQUIRED BY APPLICABLE LAW OR AGREED TO IN WRITING
WILL ANY COPYRIGHT HOLDER, OR ANY OTHER PARTY WHO MODIFIES AND/OR CONVEYS
THE PROGRAM AS PERMITTED ABOVE, BE LIABLE TO YOU FOR DAMAGES, INCLUDING ANY
GENERAL, SPECIAL, INCIDENTAL OR CONSEQUENTIAL DAMAGES ARISING OUT OF THE
USE OR INABILITY TO USE THE PROGRAM (INCLUDING BUT NOT LIMITED TO LOSS OF
DATA OR DATA BEING RENDERED INACCURATE OR LOSSES SUSTAINED BY YOU OR THIRD
PARTIES OR A FAILURE OF THE PROGRAM TO OPERATE WITH ANY OTHER PROGRAMS),
EVEN IF SUCH HOLDER OR OTHER PARTY HAS BEEN ADVISED OF THE POSSIBILITY OF
SUCH DAMAGES.

  17. Interpretation of Sections 15 and 16.

  If the disclaimer of warranty and limitation of liability provided
above cannot be given local legal effect according to their terms,
reviewing courts shall apply local law that most closely approximates
an absolute waiver of all civil liability in connection with the
Program, unless a warranty or assumption of liability accompanies a
copy of the Program in return for a fee.

                     END OF TERMS AND CONDITIONS

            How to Apply These Terms to Your New Programs

  If you develop a new program, and you want it to be of the greatest
possible use to the public, the best way to achieve this is to make it
free software which everyone can redistribute and change under these terms.

  To do so, attach the following notices to the program.  It is safest
to attach them to the start of each source file to most effectively
state the exclusion of warranty; and each file should have at least
the "copyright" line and a pointer to where the full notice is found.

    <one line to give the program's name and a brief idea of what it does.>
    Copyright (C) <year>  <name of author>

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.

Also add information on how to contact you by electronic and paper mail.

  If the program does terminal interaction, make it output a short
notice like this when it starts in an interactive mode:

    <program>  Copyright (C) <year>  <name of author>
    This program comes with ABSOLUTELY NO WARRANTY; for details type `show w'.
    This is free software, and you are welcome to redistribute it
    under certain conditions; type `show c' for details.

The hypothetical commands `show w' and `show c' should show the appropriate
parts of the General Public License.  Of course, your program's commands
might be different; for a GUI interface, you would use an "about box".

  You should also get your employer (if you work as a programmer) or school,
if any, to sign a "copyright disclaimer" for the program, if necessary.
For more information on this, and how to apply and follow the GNU GPL, see
<https://www.gnu.org/licenses/>.

  The GNU General Public License does not permit incorporating your program
into proprietary programs.  If your program is a subroutine library, you
may consider it more useful to permit linking proprietary applications with
the library.  If this is what you want to do, use the GNU Lesser General
Public License instead of this License.  But first, please read
<https://www.gnu.org/licenses/why-not-lgpl.html>.
```

### LGPL-2.1-or-later

This is one alternative for `r-efi 5.3.0` and `7.2.0`. The copy of version 2.1 below comes from `liblzma-sys 0.4.11/xz/COPYING.LGPLv2.1`.

```text
                  GNU LESSER GENERAL PUBLIC LICENSE
                       Version 2.1, February 1999

 Copyright (C) 1991, 1999 Free Software Foundation, Inc.
 <https://fsf.org/>
 Everyone is permitted to copy and distribute verbatim copies
 of this license document, but changing it is not allowed.

[This is the first released version of the Lesser GPL.  It also counts
 as the successor of the GNU Library Public License, version 2, hence
 the version number 2.1.]

                            Preamble

  The licenses for most software are designed to take away your
freedom to share and change it.  By contrast, the GNU General Public
Licenses are intended to guarantee your freedom to share and change
free software--to make sure the software is free for all its users.

  This license, the Lesser General Public License, applies to some
specially designated software packages--typically libraries--of the
Free Software Foundation and other authors who decide to use it.  You
can use it too, but we suggest you first think carefully about whether
this license or the ordinary General Public License is the better
strategy to use in any particular case, based on the explanations below.

  When we speak of free software, we are referring to freedom of use,
not price.  Our General Public Licenses are designed to make sure that
you have the freedom to distribute copies of free software (and charge
for this service if you wish); that you receive source code or can get
it if you want it; that you can change the software and use pieces of
it in new free programs; and that you are informed that you can do
these things.

  To protect your rights, we need to make restrictions that forbid
distributors to deny you these rights or to ask you to surrender these
rights.  These restrictions translate to certain responsibilities for
you if you distribute copies of the library or if you modify it.

  For example, if you distribute copies of the library, whether gratis
or for a fee, you must give the recipients all the rights that we gave
you.  You must make sure that they, too, receive or can get the source
code.  If you link other code with the library, you must provide
complete object files to the recipients, so that they can relink them
with the library after making changes to the library and recompiling
it.  And you must show them these terms so they know their rights.

  We protect your rights with a two-step method: (1) we copyright the
library, and (2) we offer you this license, which gives you legal
permission to copy, distribute and/or modify the library.

  To protect each distributor, we want to make it very clear that
there is no warranty for the free library.  Also, if the library is
modified by someone else and passed on, the recipients should know
that what they have is not the original version, so that the original
author's reputation will not be affected by problems that might be
introduced by others.


  Finally, software patents pose a constant threat to the existence of
any free program.  We wish to make sure that a company cannot
effectively restrict the users of a free program by obtaining a
restrictive license from a patent holder.  Therefore, we insist that
any patent license obtained for a version of the library must be
consistent with the full freedom of use specified in this license.

  Most GNU software, including some libraries, is covered by the
ordinary GNU General Public License.  This license, the GNU Lesser
General Public License, applies to certain designated libraries, and
is quite different from the ordinary General Public License.  We use
this license for certain libraries in order to permit linking those
libraries into non-free programs.

  When a program is linked with a library, whether statically or using
a shared library, the combination of the two is legally speaking a
combined work, a derivative of the original library.  The ordinary
General Public License therefore permits such linking only if the
entire combination fits its criteria of freedom.  The Lesser General
Public License permits more lax criteria for linking other code with
the library.

  We call this license the "Lesser" General Public License because it
does Less to protect the user's freedom than the ordinary General
Public License.  It also provides other free software developers Less
of an advantage over competing non-free programs.  These disadvantages
are the reason we use the ordinary General Public License for many
libraries.  However, the Lesser license provides advantages in certain
special circumstances.

  For example, on rare occasions, there may be a special need to
encourage the widest possible use of a certain library, so that it becomes
a de-facto standard.  To achieve this, non-free programs must be
allowed to use the library.  A more frequent case is that a free
library does the same job as widely used non-free libraries.  In this
case, there is little to gain by limiting the free library to free
software only, so we use the Lesser General Public License.

  In other cases, permission to use a particular library in non-free
programs enables a greater number of people to use a large body of
free software.  For example, permission to use the GNU C Library in
non-free programs enables many more people to use the whole GNU
operating system, as well as its variant, the GNU/Linux operating
system.

  Although the Lesser General Public License is Less protective of the
users' freedom, it does ensure that the user of a program that is
linked with the Library has the freedom and the wherewithal to run
that program using a modified version of the Library.

  The precise terms and conditions for copying, distribution and
modification follow.  Pay close attention to the difference between a
"work based on the library" and a "work that uses the library".  The
former contains code derived from the library, whereas the latter must
be combined with the library in order to run.


                  GNU LESSER GENERAL PUBLIC LICENSE
   TERMS AND CONDITIONS FOR COPYING, DISTRIBUTION AND MODIFICATION

  0. This License Agreement applies to any software library or other
program which contains a notice placed by the copyright holder or
other authorized party saying it may be distributed under the terms of
this Lesser General Public License (also called "this License").
Each licensee is addressed as "you".

  A "library" means a collection of software functions and/or data
prepared so as to be conveniently linked with application programs
(which use some of those functions and data) to form executables.

  The "Library", below, refers to any such software library or work
which has been distributed under these terms.  A "work based on the
Library" means either the Library or any derivative work under
copyright law: that is to say, a work containing the Library or a
portion of it, either verbatim or with modifications and/or translated
straightforwardly into another language.  (Hereinafter, translation is
included without limitation in the term "modification".)

  "Source code" for a work means the preferred form of the work for
making modifications to it.  For a library, complete source code means
all the source code for all modules it contains, plus any associated
interface definition files, plus the scripts used to control compilation
and installation of the library.

  Activities other than copying, distribution and modification are not
covered by this License; they are outside its scope.  The act of
running a program using the Library is not restricted, and output from
such a program is covered only if its contents constitute a work based
on the Library (independent of the use of the Library in a tool for
writing it).  Whether that is true depends on what the Library does
and what the program that uses the Library does.

  1. You may copy and distribute verbatim copies of the Library's
complete source code as you receive it, in any medium, provided that
you conspicuously and appropriately publish on each copy an
appropriate copyright notice and disclaimer of warranty; keep intact
all the notices that refer to this License and to the absence of any
warranty; and distribute a copy of this License along with the
Library.

  You may charge a fee for the physical act of transferring a copy,
and you may at your option offer warranty protection in exchange for a
fee.


  2. You may modify your copy or copies of the Library or any portion
of it, thus forming a work based on the Library, and copy and
distribute such modifications or work under the terms of Section 1
above, provided that you also meet all of these conditions:

    a) The modified work must itself be a software library.

    b) You must cause the files modified to carry prominent notices
    stating that you changed the files and the date of any change.

    c) You must cause the whole of the work to be licensed at no
    charge to all third parties under the terms of this License.

    d) If a facility in the modified Library refers to a function or a
    table of data to be supplied by an application program that uses
    the facility, other than as an argument passed when the facility
    is invoked, then you must make a good faith effort to ensure that,
    in the event an application does not supply such function or
    table, the facility still operates, and performs whatever part of
    its purpose remains meaningful.

    (For example, a function in a library to compute square roots has
    a purpose that is entirely well-defined independent of the
    application.  Therefore, Subsection 2d requires that any
    application-supplied function or table used by this function must
    be optional: if the application does not supply it, the square
    root function must still compute square roots.)

These requirements apply to the modified work as a whole.  If
identifiable sections of that work are not derived from the Library,
and can be reasonably considered independent and separate works in
themselves, then this License, and its terms, do not apply to those
sections when you distribute them as separate works.  But when you
distribute the same sections as part of a whole which is a work based
on the Library, the distribution of the whole must be on the terms of
this License, whose permissions for other licensees extend to the
entire whole, and thus to each and every part regardless of who wrote
it.

Thus, it is not the intent of this section to claim rights or contest
your rights to work written entirely by you; rather, the intent is to
exercise the right to control the distribution of derivative or
collective works based on the Library.

In addition, mere aggregation of another work not based on the Library
with the Library (or with a work based on the Library) on a volume of
a storage or distribution medium does not bring the other work under
the scope of this License.

  3. You may opt to apply the terms of the ordinary GNU General Public
License instead of this License to a given copy of the Library.  To do
this, you must alter all the notices that refer to this License, so
that they refer to the ordinary GNU General Public License, version 2,
instead of to this License.  (If a newer version than version 2 of the
ordinary GNU General Public License has appeared, then you can specify
that version instead if you wish.)  Do not make any other change in
these notices.


  Once this change is made in a given copy, it is irreversible for
that copy, so the ordinary GNU General Public License applies to all
subsequent copies and derivative works made from that copy.

  This option is useful when you wish to copy part of the code of
the Library into a program that is not a library.

  4. You may copy and distribute the Library (or a portion or
derivative of it, under Section 2) in object code or executable form
under the terms of Sections 1 and 2 above provided that you accompany
it with the complete corresponding machine-readable source code, which
must be distributed under the terms of Sections 1 and 2 above on a
medium customarily used for software interchange.

  If distribution of object code is made by offering access to copy
from a designated place, then offering equivalent access to copy the
source code from the same place satisfies the requirement to
distribute the source code, even though third parties are not
compelled to copy the source along with the object code.

  5. A program that contains no derivative of any portion of the
Library, but is designed to work with the Library by being compiled or
linked with it, is called a "work that uses the Library".  Such a
work, in isolation, is not a derivative work of the Library, and
therefore falls outside the scope of this License.

  However, linking a "work that uses the Library" with the Library
creates an executable that is a derivative of the Library (because it
contains portions of the Library), rather than a "work that uses the
library".  The executable is therefore covered by this License.
Section 6 states terms for distribution of such executables.

  When a "work that uses the Library" uses material from a header file
that is part of the Library, the object code for the work may be a
derivative work of the Library even though the source code is not.
Whether this is true is especially significant if the work can be
linked without the Library, or if the work is itself a library.  The
threshold for this to be true is not precisely defined by law.

  If such an object file uses only numerical parameters, data
structure layouts and accessors, and small macros and small inline
functions (ten lines or less in length), then the use of the object
file is unrestricted, regardless of whether it is legally a derivative
work.  (Executables containing this object code plus portions of the
Library will still fall under Section 6.)

  Otherwise, if the work is a derivative of the Library, you may
distribute the object code for the work under the terms of Section 6.
Any executables containing that work also fall under Section 6,
whether or not they are linked directly with the Library itself.


  6. As an exception to the Sections above, you may also combine or
link a "work that uses the Library" with the Library to produce a
work containing portions of the Library, and distribute that work
under terms of your choice, provided that the terms permit
modification of the work for the customer's own use and reverse
engineering for debugging such modifications.

  You must give prominent notice with each copy of the work that the
Library is used in it and that the Library and its use are covered by
this License.  You must supply a copy of this License.  If the work
during execution displays copyright notices, you must include the
copyright notice for the Library among them, as well as a reference
directing the user to the copy of this License.  Also, you must do one
of these things:

    a) Accompany the work with the complete corresponding
    machine-readable source code for the Library including whatever
    changes were used in the work (which must be distributed under
    Sections 1 and 2 above); and, if the work is an executable linked
    with the Library, with the complete machine-readable "work that
    uses the Library", as object code and/or source code, so that the
    user can modify the Library and then relink to produce a modified
    executable containing the modified Library.  (It is understood
    that the user who changes the contents of definitions files in the
    Library will not necessarily be able to recompile the application
    to use the modified definitions.)

    b) Use a suitable shared library mechanism for linking with the
    Library.  A suitable mechanism is one that (1) uses at run time a
    copy of the library already present on the user's computer system,
    rather than copying library functions into the executable, and (2)
    will operate properly with a modified version of the library, if
    the user installs one, as long as the modified version is
    interface-compatible with the version that the work was made with.

    c) Accompany the work with a written offer, valid for at
    least three years, to give the same user the materials
    specified in Subsection 6a, above, for a charge no more
    than the cost of performing this distribution.

    d) If distribution of the work is made by offering access to copy
    from a designated place, offer equivalent access to copy the above
    specified materials from the same place.

    e) Verify that the user has already received a copy of these
    materials or that you have already sent this user a copy.

  For an executable, the required form of the "work that uses the
Library" must include any data and utility programs needed for
reproducing the executable from it.  However, as a special exception,
the materials to be distributed need not include anything that is
normally distributed (in either source or binary form) with the major
components (compiler, kernel, and so on) of the operating system on
which the executable runs, unless that component itself accompanies
the executable.

  It may happen that this requirement contradicts the license
restrictions of other proprietary libraries that do not normally
accompany the operating system.  Such a contradiction means you cannot
use both them and the Library together in an executable that you
distribute.


  7. You may place library facilities that are a work based on the
Library side-by-side in a single library together with other library
facilities not covered by this License, and distribute such a combined
library, provided that the separate distribution of the work based on
the Library and of the other library facilities is otherwise
permitted, and provided that you do these two things:

    a) Accompany the combined library with a copy of the same work
    based on the Library, uncombined with any other library
    facilities.  This must be distributed under the terms of the
    Sections above.

    b) Give prominent notice with the combined library of the fact
    that part of it is a work based on the Library, and explaining
    where to find the accompanying uncombined form of the same work.

  8. You may not copy, modify, sublicense, link with, or distribute
the Library except as expressly provided under this License.  Any
attempt otherwise to copy, modify, sublicense, link with, or
distribute the Library is void, and will automatically terminate your
rights under this License.  However, parties who have received copies,
or rights, from you under this License will not have their licenses
terminated so long as such parties remain in full compliance.

  9. You are not required to accept this License, since you have not
signed it.  However, nothing else grants you permission to modify or
distribute the Library or its derivative works.  These actions are
prohibited by law if you do not accept this License.  Therefore, by
modifying or distributing the Library (or any work based on the
Library), you indicate your acceptance of this License to do so, and
all its terms and conditions for copying, distributing or modifying
the Library or works based on it.

  10. Each time you redistribute the Library (or any work based on the
Library), the recipient automatically receives a license from the
original licensor to copy, distribute, link with or modify the Library
subject to these terms and conditions.  You may not impose any further
restrictions on the recipients' exercise of the rights granted herein.
You are not responsible for enforcing compliance by third parties with
this License.


  11. If, as a consequence of a court judgment or allegation of patent
infringement or for any other reason (not limited to patent issues),
conditions are imposed on you (whether by court order, agreement or
otherwise) that contradict the conditions of this License, they do not
excuse you from the conditions of this License.  If you cannot
distribute so as to satisfy simultaneously your obligations under this
License and any other pertinent obligations, then as a consequence you
may not distribute the Library at all.  For example, if a patent
license would not permit royalty-free redistribution of the Library by
all those who receive copies directly or indirectly through you, then
the only way you could satisfy both it and this License would be to
refrain entirely from distribution of the Library.

If any portion of this section is held invalid or unenforceable under any
particular circumstance, the balance of the section is intended to apply,
and the section as a whole is intended to apply in other circumstances.

It is not the purpose of this section to induce you to infringe any
patents or other property right claims or to contest validity of any
such claims; this section has the sole purpose of protecting the
integrity of the free software distribution system which is
implemented by public license practices.  Many people have made
generous contributions to the wide range of software distributed
through that system in reliance on consistent application of that
system; it is up to the author/donor to decide if he or she is willing
to distribute software through any other system and a licensee cannot
impose that choice.

This section is intended to make thoroughly clear what is believed to
be a consequence of the rest of this License.

  12. If the distribution and/or use of the Library is restricted in
certain countries either by patents or by copyrighted interfaces, the
original copyright holder who places the Library under this License may add
an explicit geographical distribution limitation excluding those countries,
so that distribution is permitted only in or among countries not thus
excluded.  In such case, this License incorporates the limitation as if
written in the body of this License.

  13. The Free Software Foundation may publish revised and/or new
versions of the Lesser General Public License from time to time.
Such new versions will be similar in spirit to the present version,
but may differ in detail to address new problems or concerns.

Each version is given a distinguishing version number.  If the Library
specifies a version number of this License which applies to it and
"any later version", you have the option of following the terms and
conditions either of that version or of any later version published by
the Free Software Foundation.  If the Library does not specify a
license version number, you may choose any version ever published by
the Free Software Foundation.


  14. If you wish to incorporate parts of the Library into other free
programs whose distribution conditions are incompatible with these,
write to the author to ask for permission.  For software which is
copyrighted by the Free Software Foundation, write to the Free
Software Foundation; we sometimes make exceptions for this.  Our
decision will be guided by the two goals of preserving the free status
of all derivatives of our free software and of promoting the sharing
and reuse of software generally.

                            NO WARRANTY

  15. BECAUSE THE LIBRARY IS LICENSED FREE OF CHARGE, THERE IS NO
WARRANTY FOR THE LIBRARY, TO THE EXTENT PERMITTED BY APPLICABLE LAW.
EXCEPT WHEN OTHERWISE STATED IN WRITING THE COPYRIGHT HOLDERS AND/OR
OTHER PARTIES PROVIDE THE LIBRARY "AS IS" WITHOUT WARRANTY OF ANY
KIND, EITHER EXPRESSED OR IMPLIED, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
PURPOSE.  THE ENTIRE RISK AS TO THE QUALITY AND PERFORMANCE OF THE
LIBRARY IS WITH YOU.  SHOULD THE LIBRARY PROVE DEFECTIVE, YOU ASSUME
THE COST OF ALL NECESSARY SERVICING, REPAIR OR CORRECTION.

  16. IN NO EVENT UNLESS REQUIRED BY APPLICABLE LAW OR AGREED TO IN
WRITING WILL ANY COPYRIGHT HOLDER, OR ANY OTHER PARTY WHO MAY MODIFY
AND/OR REDISTRIBUTE THE LIBRARY AS PERMITTED ABOVE, BE LIABLE TO YOU
FOR DAMAGES, INCLUDING ANY GENERAL, SPECIAL, INCIDENTAL OR
CONSEQUENTIAL DAMAGES ARISING OUT OF THE USE OR INABILITY TO USE THE
LIBRARY (INCLUDING BUT NOT LIMITED TO LOSS OF DATA OR DATA BEING
RENDERED INACCURATE OR LOSSES SUSTAINED BY YOU OR THIRD PARTIES OR A
FAILURE OF THE LIBRARY TO OPERATE WITH ANY OTHER SOFTWARE), EVEN IF
SUCH HOLDER OR OTHER PARTY HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH
DAMAGES.

                     END OF TERMS AND CONDITIONS


           How to Apply These Terms to Your New Libraries

  If you develop a new library, and you want it to be of the greatest
possible use to the public, we recommend making it free software that
everyone can redistribute and change.  You can do so by permitting
redistribution under these terms (or, alternatively, under the terms of the
ordinary General Public License).

  To apply these terms, attach the following notices to the library.  It is
safest to attach them to the start of each source file to most effectively
convey the exclusion of warranty; and each file should have at least the
"copyright" line and a pointer to where the full notice is found.

    <one line to give the library's name and a brief idea of what it does.>
    Copyright (C) <year>  <name of author>

    This library is free software; you can redistribute it and/or
    modify it under the terms of the GNU Lesser General Public
    License as published by the Free Software Foundation; either
    version 2.1 of the License, or (at your option) any later version.

    This library is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
    Lesser General Public License for more details.

    You should have received a copy of the GNU Lesser General Public
    License along with this library; if not, see <https://www.gnu.org/licenses/>.

Also add information on how to contact you by electronic and paper mail.

You should also get your employer (if you work as a programmer) or your
school, if any, to sign a "copyright disclaimer" for the library, if
necessary.  Here is a sample; alter the names:

  Yoyodyne, Inc., hereby disclaims all copyright interest in the
  library `Frob' (a library for tweaking knobs) written by James Random Hacker.

  <signature of Moe Ghoul>, 1 April 1990
  Moe Ghoul, President of Vice

That's all there is to it!
```

### GPL-2.0-or-later

Version 2 is reproduced from `liblzma-sys 0.4.11/xz/COPYING.GPLv2` for the separate XZ helper and build files identified above.

```text
                    GNU GENERAL PUBLIC LICENSE
                       Version 2, June 1991

 Copyright (C) 1989, 1991 Free Software Foundation, Inc.,
 <https://fsf.org/>
 Everyone is permitted to copy and distribute verbatim copies
 of this license document, but changing it is not allowed.

                            Preamble

  The licenses for most software are designed to take away your
freedom to share and change it.  By contrast, the GNU General Public
License is intended to guarantee your freedom to share and change free
software--to make sure the software is free for all its users.  This
General Public License applies to most of the Free Software
Foundation's software and to any other program whose authors commit to
using it.  (Some other Free Software Foundation software is covered by
the GNU Lesser General Public License instead.)  You can apply it to
your programs, too.

  When we speak of free software, we are referring to freedom, not
price.  Our General Public Licenses are designed to make sure that you
have the freedom to distribute copies of free software (and charge for
this service if you wish), that you receive source code or can get it
if you want it, that you can change the software or use pieces of it
in new free programs; and that you know you can do these things.

  To protect your rights, we need to make restrictions that forbid
anyone to deny you these rights or to ask you to surrender the rights.
These restrictions translate to certain responsibilities for you if you
distribute copies of the software, or if you modify it.

  For example, if you distribute copies of such a program, whether
gratis or for a fee, you must give the recipients all the rights that
you have.  You must make sure that they, too, receive or can get the
source code.  And you must show them these terms so they know their
rights.

  We protect your rights with two steps: (1) copyright the software, and
(2) offer you this license which gives you legal permission to copy,
distribute and/or modify the software.

  Also, for each author's protection and ours, we want to make certain
that everyone understands that there is no warranty for this free
software.  If the software is modified by someone else and passed on, we
want its recipients to know that what they have is not the original, so
that any problems introduced by others will not reflect on the original
authors' reputations.

  Finally, any free program is threatened constantly by software
patents.  We wish to avoid the danger that redistributors of a free
program will individually obtain patent licenses, in effect making the
program proprietary.  To prevent this, we have made it clear that any
patent must be licensed for everyone's free use or not licensed at all.

  The precise terms and conditions for copying, distribution and
modification follow.

                    GNU GENERAL PUBLIC LICENSE
   TERMS AND CONDITIONS FOR COPYING, DISTRIBUTION AND MODIFICATION

  0. This License applies to any program or other work which contains
a notice placed by the copyright holder saying it may be distributed
under the terms of this General Public License.  The "Program", below,
refers to any such program or work, and a "work based on the Program"
means either the Program or any derivative work under copyright law:
that is to say, a work containing the Program or a portion of it,
either verbatim or with modifications and/or translated into another
language.  (Hereinafter, translation is included without limitation in
the term "modification".)  Each licensee is addressed as "you".

Activities other than copying, distribution and modification are not
covered by this License; they are outside its scope.  The act of
running the Program is not restricted, and the output from the Program
is covered only if its contents constitute a work based on the
Program (independent of having been made by running the Program).
Whether that is true depends on what the Program does.

  1. You may copy and distribute verbatim copies of the Program's
source code as you receive it, in any medium, provided that you
conspicuously and appropriately publish on each copy an appropriate
copyright notice and disclaimer of warranty; keep intact all the
notices that refer to this License and to the absence of any warranty;
and give any other recipients of the Program a copy of this License
along with the Program.

You may charge a fee for the physical act of transferring a copy, and
you may at your option offer warranty protection in exchange for a fee.

  2. You may modify your copy or copies of the Program or any portion
of it, thus forming a work based on the Program, and copy and
distribute such modifications or work under the terms of Section 1
above, provided that you also meet all of these conditions:

    a) You must cause the modified files to carry prominent notices
    stating that you changed the files and the date of any change.

    b) You must cause any work that you distribute or publish, that in
    whole or in part contains or is derived from the Program or any
    part thereof, to be licensed as a whole at no charge to all third
    parties under the terms of this License.

    c) If the modified program normally reads commands interactively
    when run, you must cause it, when started running for such
    interactive use in the most ordinary way, to print or display an
    announcement including an appropriate copyright notice and a
    notice that there is no warranty (or else, saying that you provide
    a warranty) and that users may redistribute the program under
    these conditions, and telling the user how to view a copy of this
    License.  (Exception: if the Program itself is interactive but
    does not normally print such an announcement, your work based on
    the Program is not required to print an announcement.)

These requirements apply to the modified work as a whole.  If
identifiable sections of that work are not derived from the Program,
and can be reasonably considered independent and separate works in
themselves, then this License, and its terms, do not apply to those
sections when you distribute them as separate works.  But when you
distribute the same sections as part of a whole which is a work based
on the Program, the distribution of the whole must be on the terms of
this License, whose permissions for other licensees extend to the
entire whole, and thus to each and every part regardless of who wrote it.

Thus, it is not the intent of this section to claim rights or contest
your rights to work written entirely by you; rather, the intent is to
exercise the right to control the distribution of derivative or
collective works based on the Program.

In addition, mere aggregation of another work not based on the Program
with the Program (or with a work based on the Program) on a volume of
a storage or distribution medium does not bring the other work under
the scope of this License.

  3. You may copy and distribute the Program (or a work based on it,
under Section 2) in object code or executable form under the terms of
Sections 1 and 2 above provided that you also do one of the following:

    a) Accompany it with the complete corresponding machine-readable
    source code, which must be distributed under the terms of Sections
    1 and 2 above on a medium customarily used for software interchange; or,

    b) Accompany it with a written offer, valid for at least three
    years, to give any third party, for a charge no more than your
    cost of physically performing source distribution, a complete
    machine-readable copy of the corresponding source code, to be
    distributed under the terms of Sections 1 and 2 above on a medium
    customarily used for software interchange; or,

    c) Accompany it with the information you received as to the offer
    to distribute corresponding source code.  (This alternative is
    allowed only for noncommercial distribution and only if you
    received the program in object code or executable form with such
    an offer, in accord with Subsection b above.)

The source code for a work means the preferred form of the work for
making modifications to it.  For an executable work, complete source
code means all the source code for all modules it contains, plus any
associated interface definition files, plus the scripts used to
control compilation and installation of the executable.  However, as a
special exception, the source code distributed need not include
anything that is normally distributed (in either source or binary
form) with the major components (compiler, kernel, and so on) of the
operating system on which the executable runs, unless that component
itself accompanies the executable.

If distribution of executable or object code is made by offering
access to copy from a designated place, then offering equivalent
access to copy the source code from the same place counts as
distribution of the source code, even though third parties are not
compelled to copy the source along with the object code.

  4. You may not copy, modify, sublicense, or distribute the Program
except as expressly provided under this License.  Any attempt
otherwise to copy, modify, sublicense or distribute the Program is
void, and will automatically terminate your rights under this License.
However, parties who have received copies, or rights, from you under
this License will not have their licenses terminated so long as such
parties remain in full compliance.

  5. You are not required to accept this License, since you have not
signed it.  However, nothing else grants you permission to modify or
distribute the Program or its derivative works.  These actions are
prohibited by law if you do not accept this License.  Therefore, by
modifying or distributing the Program (or any work based on the
Program), you indicate your acceptance of this License to do so, and
all its terms and conditions for copying, distributing or modifying
the Program or works based on it.

  6. Each time you redistribute the Program (or any work based on the
Program), the recipient automatically receives a license from the
original licensor to copy, distribute or modify the Program subject to
these terms and conditions.  You may not impose any further
restrictions on the recipients' exercise of the rights granted herein.
You are not responsible for enforcing compliance by third parties to
this License.

  7. If, as a consequence of a court judgment or allegation of patent
infringement or for any other reason (not limited to patent issues),
conditions are imposed on you (whether by court order, agreement or
otherwise) that contradict the conditions of this License, they do not
excuse you from the conditions of this License.  If you cannot
distribute so as to satisfy simultaneously your obligations under this
License and any other pertinent obligations, then as a consequence you
may not distribute the Program at all.  For example, if a patent
license would not permit royalty-free redistribution of the Program by
all those who receive copies directly or indirectly through you, then
the only way you could satisfy both it and this License would be to
refrain entirely from distribution of the Program.

If any portion of this section is held invalid or unenforceable under
any particular circumstance, the balance of the section is intended to
apply and the section as a whole is intended to apply in other
circumstances.

It is not the purpose of this section to induce you to infringe any
patents or other property right claims or to contest validity of any
such claims; this section has the sole purpose of protecting the
integrity of the free software distribution system, which is
implemented by public license practices.  Many people have made
generous contributions to the wide range of software distributed
through that system in reliance on consistent application of that
system; it is up to the author/donor to decide if he or she is willing
to distribute software through any other system and a licensee cannot
impose that choice.

This section is intended to make thoroughly clear what is believed to
be a consequence of the rest of this License.

  8. If the distribution and/or use of the Program is restricted in
certain countries either by patents or by copyrighted interfaces, the
original copyright holder who places the Program under this License
may add an explicit geographical distribution limitation excluding
those countries, so that distribution is permitted only in or among
countries not thus excluded.  In such case, this License incorporates
the limitation as if written in the body of this License.

  9. The Free Software Foundation may publish revised and/or new versions
of the General Public License from time to time.  Such new versions will
be similar in spirit to the present version, but may differ in detail to
address new problems or concerns.

Each version is given a distinguishing version number.  If the Program
specifies a version number of this License which applies to it and "any
later version", you have the option of following the terms and conditions
either of that version or of any later version published by the Free
Software Foundation.  If the Program does not specify a version number of
this License, you may choose any version ever published by the Free Software
Foundation.

  10. If you wish to incorporate parts of the Program into other free
programs whose distribution conditions are different, write to the author
to ask for permission.  For software which is copyrighted by the Free
Software Foundation, write to the Free Software Foundation; we sometimes
make exceptions for this.  Our decision will be guided by the two goals
of preserving the free status of all derivatives of our free software and
of promoting the sharing and reuse of software generally.

                            NO WARRANTY

  11. BECAUSE THE PROGRAM IS LICENSED FREE OF CHARGE, THERE IS NO WARRANTY
FOR THE PROGRAM, TO THE EXTENT PERMITTED BY APPLICABLE LAW.  EXCEPT WHEN
OTHERWISE STATED IN WRITING THE COPYRIGHT HOLDERS AND/OR OTHER PARTIES
PROVIDE THE PROGRAM "AS IS" WITHOUT WARRANTY OF ANY KIND, EITHER EXPRESSED
OR IMPLIED, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE.  THE ENTIRE RISK AS
TO THE QUALITY AND PERFORMANCE OF THE PROGRAM IS WITH YOU.  SHOULD THE
PROGRAM PROVE DEFECTIVE, YOU ASSUME THE COST OF ALL NECESSARY SERVICING,
REPAIR OR CORRECTION.

  12. IN NO EVENT UNLESS REQUIRED BY APPLICABLE LAW OR AGREED TO IN WRITING
WILL ANY COPYRIGHT HOLDER, OR ANY OTHER PARTY WHO MAY MODIFY AND/OR
REDISTRIBUTE THE PROGRAM AS PERMITTED ABOVE, BE LIABLE TO YOU FOR DAMAGES,
INCLUDING ANY GENERAL, SPECIAL, INCIDENTAL OR CONSEQUENTIAL DAMAGES ARISING
OUT OF THE USE OR INABILITY TO USE THE PROGRAM (INCLUDING BUT NOT LIMITED
TO LOSS OF DATA OR DATA BEING RENDERED INACCURATE OR LOSSES SUSTAINED BY
YOU OR THIRD PARTIES OR A FAILURE OF THE PROGRAM TO OPERATE WITH ANY OTHER
PROGRAMS), EVEN IF SUCH HOLDER OR OTHER PARTY HAS BEEN ADVISED OF THE
POSSIBILITY OF SUCH DAMAGES.

                     END OF TERMS AND CONDITIONS

            How to Apply These Terms to Your New Programs

  If you develop a new program, and you want it to be of the greatest
possible use to the public, the best way to achieve this is to make it
free software which everyone can redistribute and change under these terms.

  To do so, attach the following notices to the program.  It is safest
to attach them to the start of each source file to most effectively
convey the exclusion of warranty; and each file should have at least
the "copyright" line and a pointer to where the full notice is found.

    <one line to give the program's name and a brief idea of what it does.>
    Copyright (C) <year>  <name of author>

    This program is free software; you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation; either version 2 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License along
    with this program; if not, see <https://www.gnu.org/licenses/>.

Also add information on how to contact you by electronic and paper mail.

If the program is interactive, make it output a short notice like this
when it starts in an interactive mode:

    Gnomovision version 69, Copyright (C) year name of author
    Gnomovision comes with ABSOLUTELY NO WARRANTY; for details type `show w'.
    This is free software, and you are welcome to redistribute it
    under certain conditions; type `show c' for details.

The hypothetical commands `show w' and `show c' should show the appropriate
parts of the General Public License.  Of course, the commands you use may
be called something other than `show w' and `show c'; they could even be
mouse-clicks or menu items--whatever suits your program.

You should also get your employer (if you work as a programmer) or your
school, if any, to sign a "copyright disclaimer" for the program, if
necessary.  Here is a sample; alter the names:

  Yoyodyne, Inc., hereby disclaims all copyright interest in the program
  `Gnomovision' (which makes passes at compilers) written by James Hacker.

  <signature of Moe Ghoul>, 1 April 1989
  Moe Ghoul, President of Vice

This General Public License does not permit incorporating your program into
proprietary programs.  If your program is a subroutine library, you may
consider it more useful to permit linking proprietary applications with the
library.  If this is what you want to do, use the GNU Lesser General
Public License instead of this License.
```

## Interface typeface

Proofdesk includes the unmodified Public Sans Regular and SemiBold WOFF2 assets from the [upstream v2.001 release](https://github.com/uswds/public-sans/releases/tag/v2.001). Copyright 2015 The Public Sans Project Authors. See the [SIL Open Font License 1.1](app/web/css/fonts/PublicSans-OFL.txt). Both files are served from the same origin; the interface does not use a font CDN.

The landing page self-hosts an unmodified Latin WOFF2 build of [Newsreader](https://github.com/productiontype/Newsreader), distributed via Google Fonts as v26. See the [SIL Open Font License 1.1](app/web/css/fonts/Newsreader-OFL.txt). No runtime font CDN is used.
