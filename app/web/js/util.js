// Small helpers shared by the page modules. No HTML is ever built from strings: text goes
// in through textContent, so report contents cannot inject markup.
export const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

export function unhex(s) {
  const clean = String(s).replace(/^0x/, "");
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) throw new Error("not hex");
  return Uint8Array.from(clean.match(/../g) ?? [], (h) => parseInt(h, 16));
}

export const strip0x = (s) => String(s ?? "").replace(/^0x/, "").toLowerCase();

export async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

export const sha256Hex = async (bytes) => hex(await sha256(bytes));

export function fromBase64(b64) {
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const shannonsToCkb = (shannons) => {
  const n = BigInt(shannons);
  const whole = n / 100000000n;
  const frac = (n % 100000000n).toString().padStart(8, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
};

// Hex dump, 16 bytes a row, for the evidence panels.
export function hexdump(bytes) {
  const rows = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const chunk = bytes.subarray(i, i + 16);
    const ascii = [...chunk].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("");
    rows.push(`${i.toString(16).padStart(4, "0")}  ${hex(chunk).replace(/(..)/g, "$1 ").padEnd(48, " ")} ${ascii}`);
  }
  return rows.join("\n");
}

// el("div", {class: "x"}, "text", child) builds DOM; strings become text nodes.
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v == null) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

// Replace a node's children. Arrays are flattened and null/false skipped, which the DOM's
// own replaceChildren would print as "null" or "[object HTMLElement]".
export function fill(node, ...children) {
  node.replaceChildren(...children.flat(Infinity).filter((c) => c != null && c !== false).map((c) => (c instanceof Node ? c : document.createTextNode(String(c)))));
  return node;
}

// The input as text when it is readable: trailing zero padding removed, internal NUL bytes
// (field separators in the challenge inputs) shown as ?. Null when anything else is binary.
export function printable(x) {
  let end = x.length;
  while (end > 0 && x[end - 1] === 0) end--;
  if (end === 0) return null;
  const body = x.subarray(0, end);
  if (![...body].every((b) => b === 0 || b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127))) return null;
  return new TextDecoder().decode(body).replaceAll("\0", "\u2400");
}

// Routing fee limit for a payment of `amount` shannons: Fiber's default 0.5%, raised to
// twice the hub's proportional fee when that is higher. Rounded up.
export function maxFeeShannons(amount, hubFeePpm) {
  const ppm = BigInt(Math.max(5000, 2 * Number(hubFeePpm || 0)));
  const a = BigInt(amount);
  return (a * ppm + 999999n) / 1000000n;
}

export function download(filename, bytesOrText, type = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([bytesOrText], { type }));
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
