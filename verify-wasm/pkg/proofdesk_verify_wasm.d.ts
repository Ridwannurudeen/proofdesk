/* tslint:disable */
/* eslint-disable */

/**
 * The 1024-byte input x the CLI builds from the same JSON (program or challenge id).
 */
export function encode_input(program: string, input_json: string): Uint8Array;

/**
 * Compressed public key (66 hex) of a maintainer private key (64 hex). Throws on an invalid key.
 */
export function maintainer_public_key(privkey_hex: string): string;

/**
 * Decrypts the sealed input x with k (the payment preimage) and the maintainer private key.
 * Throws on wrong k, wrong key or bad tag.
 */
export function open_report(journal_json: string, k_hex: string, maintainer_privkey_hex: string): Uint8Array;

/**
 * Replays the challenge's rule on x against the "old" or "fixed" revision.
 * Returns JSON {verdict: "fails" | "passes", detail}.
 */
export function replay(challenge_id: string, x: Uint8Array | number[], which: string): string;

/**
 * Signs the exact challenge file bytes, same scheme as challenges/sign.mjs. Returns 128 hex.
 */
export function sign_challenge(challenge: Uint8Array | number[], privkey_hex: string): string;

/**
 * Checks the maintainer's signature on the exact challenge file bytes (SPEC, "Changes after
 * review 3"). Returns false for a wrong signature or key; throws on malformed hex.
 */
export function verify_challenge_signature(challenge: Uint8Array | number[], signature_hex: string, pubkey_hex: string): boolean;

/**
 * Verifies a bincode-serialized succinct receipt against the challenge's image id.
 * Returns the journal as JSON {H, E, M, challenge_sha256, payee, tag, C} in hex. Throws on failure.
 */
export function verify_receipt(receipt: Uint8Array | number[], image_id_hex: string): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly encode_input: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly maintainer_public_key: (a: number, b: number) => [number, number, number, number];
    readonly open_report: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly replay: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly sign_challenge: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly verify_challenge_signature: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly verify_receipt: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly sys_verify_integrity: (a: number, b: number) => void;
    readonly sys_verify_integrity2: (a: number, b: number) => void;
    readonly sys_prove_keccak: (a: number, b: number) => void;
    readonly sys_read: (a: number, b: number, c: number) => number;
    readonly sys_read_words: (a: number, b: number, c: number) => number;
    readonly sys_panic: (a: number, b: number) => void;
    readonly sys_cycle_count: () => bigint;
    readonly sys_input: (a: number) => number;
    readonly sys_log: (a: number, b: number) => void;
    readonly sys_rand: (a: number, b: number) => void;
    readonly syscall_2_nr: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly sys_halt: (a: number, b: number) => void;
    readonly sys_pause: (a: number, b: number) => void;
    readonly sys_sha_buffer: (a: number, b: number, c: number, d: number) => void;
    readonly sys_sha_compress: (a: number, b: number, c: number, d: number) => void;
    readonly sys_alloc_aligned: (a: number, b: number) => number;
    readonly sys_alloc_words: (a: number) => number;
    readonly sys_argc: () => number;
    readonly sys_argv: (a: number, b: number, c: number) => number;
    readonly sys_bigint: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly sys_bigint2_1: (a: number, b: number) => void;
    readonly sys_bigint2_2: (a: number, b: number, c: number) => void;
    readonly sys_bigint2_3: (a: number, b: number, c: number, d: number) => void;
    readonly sys_bigint2_4: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly sys_bigint2_5: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly sys_bigint2_6: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly sys_exit: (a: number) => void;
    readonly sys_fork: () => number;
    readonly sys_getenv: (a: number, b: number, c: number, d: number) => number;
    readonly sys_keccak: (a: number, b: number) => number;
    readonly sys_pipe: (a: number) => number;
    readonly sys_poseidon2: (a: number, b: number, c: number, d: number) => void;
    readonly sys_write: (a: number, b: number, c: number) => void;
    readonly syscall_0: (a: number, b: number, c: number, d: number) => void;
    readonly syscall_0_nr: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly syscall_1: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly syscall_1_nr: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly syscall_2: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly syscall_3: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly syscall_3_nr: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly syscall_4: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly syscall_4_nr: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly syscall_5: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly syscall_5_nr: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
