import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const read = name => readFileSync(new URL(name, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const hash = (bytes, encoding = "hex") => createHash("sha256").update(bytes).digest(encoding);
const fallbackName = "proofdesk-offline.html";
const replaceOnce = (text, marker, replacement) => {
  assert.equal(text.split(marker).length, 2, "one expected template marker: " + marker);
  return text.replace(marker, () => replacement);
};

export function buildJudgeReview(out) {
  const template = read("./judge-review/template.html");
  const style = "\n" + read("./judge-review/judge.css");
  const fixedData = read("../app/web/js/release-qa.js")
    .replace(/^export (?=(?:async )?function )/gm, "");
  const script = "\n" + fixedData + "\n" + read("./judge-review/judge.js");
  assert.doesNotMatch(style, /<\/style\b/i);
  assert.doesNotMatch(script, /<\/script\b|^\s*(?:import|export)\b/m);
  const csp = "default-src 'none'; script-src 'sha256-" + hash(script, "base64")
    + "'; style-src 'sha256-" + hash(style, "base64")
    + "'; base-uri 'none'; form-action 'none'";
  const page = (offline = false) => {
    let html = replaceOnce(template, "<!-- fixed-styles -->",
      '<meta http-equiv="Content-Security-Policy" content="' + csp + '">\n  <style>' + style + "</style>");
    html = replaceOnce(html, "<!-- fixed-script -->", '<script type="module">' + script + "</script>");
    html = replaceOnce(html, "<!-- fallback-link -->", offline
      ? '<p class="quiet">You are opening the independent offline copy. No service is required.</p>'
      : '<p><a download href="./' + fallbackName + '">Download the offline copy</a></p>');
    if (offline) {
      html = replaceOnce(html, 'data-review-mode="hosted"', 'data-review-mode="offline"');
      html = replaceOnce(html, "Read-only judge demo", "Offline judge copy");
    }
    return html;
  };
  const assets = new Map([
    ["index.html", page()],
    [fallbackName, page(true)],
    ["README.txt", read("./judge-review/README.txt")],
  ]);
  const manifest = [...assets].map(([name, content]) => hash(content) + "  " + name).join("\n") + "\n";
  const dir = path.resolve(out);
  mkdirSync(dir, { recursive: false });
  for (const [name, content] of assets) writeFileSync(path.join(dir, name), content, { flag: "wx" });
  writeFileSync(path.join(dir, "SHA256SUMS.txt"), manifest, { flag: "wx" });
  return dir;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length !== 3) throw Error("Usage: node deploy/build-judge-review.mjs <new output directory>");
  console.log(buildJudgeReview(process.argv[2]));
}
