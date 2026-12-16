// Run from app/. This journey stays on the catalogue, desk and recording.
import assert from "node:assert/strict";
import { isIP } from "node:net";
import { chromium } from "playwright-core";
import { rehearse, siteUrl } from "../../../deploy/rehearse.mjs";
import { findChrome } from "../../tools/lib.mjs";
import { step } from "./hosted-journey.mjs";

const stock = "(?:chrono-1705|molecule-117)";
const deskLink = new RegExp("^#/desk/" + stock + "$");
const stockLink = new RegExp("^#/c/" + stock + "$");
const catalogueOffer = /^Review the sealed report · \d+(?:\.\d+)? test CKB$/;
const allowedAppPath = new RegExp(
  "^/(?:$|index\\.html$|app$|favicon\\.ico$|(?:js|css|wasm|vendor|vendor-bundle)/|api/(?:config|demo-maintainer-key|prover|recorded-run|programs|challenges(?:/" + stock + "(?:/file|/signature)?)?)$)",
);
const paymentControl = /^(?:Pay\b|Review the sealed report\b)/i;
const videoType = /^(?:video\/[\w.+-]+|application\/(?:vnd\.apple\.mpegurl|x-mpegurl))$/i;
const verifierType = /^(?:text\/html|application\/(?:xhtml\+xml|zip|x-zip-compressed|gzip|x-tar|octet-stream))$/i;

function chromeArgs(resolve) {
  if (!resolve) return [];
  const rules = resolve.split(",").map((entry) => {
    const [host, address, extra] = entry.trim().split("=");
    assert(/^[a-z\d][a-z\d.-]*$/i.test(host) && isIP(address ?? "") === 4 && extra == null,
      "HOSTED_RESOLVE must contain comma-separated hostname=IPv4 pairs");
    return "MAP " + host + " " + address;
  });
  return ["--host-resolver-rules=" + rules.join(",")];
}

function isChainRead(request) {
  try {
    const body = request.postDataJSON();
    const calls = Array.isArray(body) ? body : [body];
    return calls.length > 0 && calls.every((call) => call?.jsonrpc === "2.0" && call.method === "get_cells");
  } catch {
    return false;
  }
}

async function open(page, url) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded" });
  assert(response?.ok(), "page returned HTTP " + (response?.status() ?? "unknown"));
  assert.equal(page.url(), url, "page redirected away from the requested route");
}

async function fallback(base, name, mime, timeout) {
  assert(process.env[name], name + " is required");
  const url = new URL(process.env[name]);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  assert(!url.username && !url.password && (url.protocol === "https:" || (loopback && url.protocol === "http:")),
    name + " must be HTTPS, or loopback HTTP for tests");
  assert(url.hostname !== base.hostname || (loopback && url.origin !== base.origin),
    name + " must be hosted independently of HOSTED_URL");
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(timeout) });
  try {
    assert.equal(response.status, 200, name + " returned HTTP " + response.status);
    const type = response.headers.get("content-type")?.split(";")[0].trim();
    assert(mime.test(type ?? ""), name + " returned unexpected content-type " + (type ?? "(missing)"));
    return type;
  } finally {
    await response.body?.cancel();
  }
}

function fail(error) {
  console.log("FAIL " + error.message.replace(/\s*\r?\n\s*/g, " | "));
  process.exitCode = 1;
}

async function main() {
  const expected = process.env.EXPECT_STATE;
  assert(["A", "B", "C", "D"].includes(expected), "EXPECT_STATE must be A, B, C or D");
  assert(process.env.HOSTED_URL, "HOSTED_URL is required");
  const base = siteUrl(process.env.HOSTED_URL);
  const timeoutText = process.env.HOSTED_TIMEOUT_MS ?? "15000";
  const timeout = Number(timeoutText);
  assert(/^\d+$/.test(timeoutText) && timeout > 0 && timeout <= 2147483647,
    "HOSTED_TIMEOUT_MS must be a positive integer no greater than 2147483647");
  const browser = await chromium.launch({
    executablePath: findChrome(), headless: true, args: chromeArgs(process.env.HOSTED_RESOLVE),
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    context.setDefaultTimeout(timeout);
    let ckbRpc;
    const blocked = new Set();
    await context.routeWebSocket("**/*", (socket) => {
      blocked.add("WebSocket");
      return socket.close();
    });
    await context.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if (url.origin === base.origin && method === "GET" && !url.search && allowedAppPath.test(url.pathname)) {
        return route.continue();
      }
      if (url.href === ckbRpc && url.origin !== base.origin && (method === "OPTIONS" ||
          (method === "POST" && isChainRead(request)))) return route.continue();
      blocked.add(method + " " + url.pathname);
      return route.abort();
    });

    // Chrome performs the probe so the hostname overrides also apply to state detection.
    async function newPage() {
      const page = await context.newPage();
      const network = await context.newCDPSession(page);
      await network.send("Network.enable");
      // Playwright routes only the first URL in a redirect chain.
      await network.send("Network.setBlockedURLs", { urls: [
        "*/api/worker/*", "*/api/jobs*", "*/api/offers/*", "*/api/handoff*", "*/api/admin/*",
      ] });
      return page;
    }

    let result;
    await step("Hosting state", async () => {
      const probe = await newPage();
      try {
        await probe.route(base.href, (route) => route.fulfill({ contentType: "text/html", body: "<title>Hosting state probe</title>" }));
        await probe.goto(base.href);
        result = await rehearse(base, async (path) => {
          const response = await probe.evaluate(async ({ path, timeout }) => {
            let response;
            try {
              response = await fetch(path, { redirect: "manual", signal: AbortSignal.timeout(timeout) });
            } catch (error) {
              if (path === "/api/config" && ["TypeError", "TimeoutError"].includes(error.name)) return null;
              throw error;
            }
            if (response.type === "opaqueredirect") throw new Error(path + " redirected");
            const type = response.headers.get("content-type");
            const isJson = type?.split(";")[0].trim() === "application/json";
            return { status: response.status, type, data: response.status === 200 && isJson ? await response.json() : null };
          }, { path, timeout });
          return response && {
            status: response.status, headers: new Headers(response.type ? { "content-type": response.type } : {}),
            json: () => response.data,
          };
        });
      } finally {
        await probe.close();
      }
      assert.equal(result.state, expected, "expected " + expected + ", observed " + result.state + ". " + result.detail);
      return result.state + ": " + result.detail;
    });

    if (result.state === "D") {
      for (const [label, name, mime] of [
        ["Fallback video", "FALLBACK_VIDEO_URL", videoType],
        ["Fallback verifier", "VERIFIER_URL", verifierType],
      ]) {
        await step(label, () => fallback(base, name, mime, timeout)).catch(fail);
      }
      return;
    }
    if (result.config.ckbRpc) ckbRpc = new URL(result.config.ckbRpc).href;
    const page = await newPage();
    const main = page.getByRole("main");
    try {
      await open(page, new URL("/app#/", base).href);
      if (result.state === "C") {
        await step("Catalogue explains the payment pause and links to the recording", async () => {
          await main.getByText(/^The payment desk is paused\b/i).waitFor();
          const recorded = main.getByRole("link", { name: "See a recorded purchase", exact: true });
          assert.equal(await recorded.getAttribute("href"), "#/recorded");
          assert.equal(await main.getByRole("link", { name: paymentControl }).count(), 0, "catalogue still advertises purchases");
          assert.equal(await main.getByRole("button", { name: paymentControl }).count(), 0, "catalogue still shows a payment button");
          await recorded.click();
        });
        await step("Recorded payment is labelled and has no Pay button", async () => {
          await main.getByRole("heading", { name: "The payment, as recorded", exact: true }).waitFor();
          assert.equal(page.url(), new URL("/app#/recorded", base).href);
          assert(result.detail.includes(page.url()), "the state C detail does not link to the recording");
          await main.getByRole("note").filter({ hasText: /RECORDED RUN, NOT LIVE.*No payment happens now/ }).waitFor();
          await main.getByText(/^Recorded \d{4}-\d\d-\d\dT/).waitFor();
          await main.getByRole("heading", { name: /^Replay, (?:now|as recorded)/ }).waitFor();
          assert.equal(await main.getByRole("button", { name: paymentControl }).count(), 0, "recording still shows a payment button");
        });
        return;
      }

      const challenge = await step("Catalogue shows stocked offers with prices", async () => {
        const offer = main.getByRole("link", { name: catalogueOffer });
        await offer.waitFor();
        const href = await offer.getAttribute("href");
        assert.match(href, stockLink);
        const card = main.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Review the sealed report", exact: true }).and(page.locator("a[href='" + href + "']")) });
        await card.getByText(/^\d+(?:\.\d+)? CKB$/).waitFor();
        const desk = card.getByRole("link", { name: "Prove it (researcher)", exact: true });
        assert.match(await desk.getAttribute("href"), deskLink);
        return desk.getAttribute("href");
      });
      await main.getByRole("link", { name: "Prove it (researcher)", exact: true })
        .and(page.locator("a[href='" + challenge + "']")).click();
      await main.getByRole("heading", { name: "Researcher's desk", exact: true }).waitFor();
      const prove = main.getByRole("button", { name: "Prove and send sealed offer", exact: true });
      if (result.state === "A") {
        await step("Desk is online without a warning banner", async () => {
          await main.getByText("Prover online", { exact: true }).waitFor();
          assert.equal(await main.locator(".notice:visible, .recording-banner:visible, .badge-fail:visible").count(), 0,
            "desk shows a warning or failed check");
        });
      } else {
        await step("Fresh proofs are paused and the desk offers a working alternative", async () => {
          await main.getByText(/Fresh proofs are paused/i).waitFor();
          const alternative = main.getByRole("link", { name: "Browse precomputed offers", exact: true });
          assert.equal(await alternative.getAttribute("href"), "#/");
          assert(await alternative.isEnabled());
        });
      }
      await step(result.state === "A" ? "Proof submission is enabled after a local replay" : "The desk still supports local replay", async () => {
        assert(await prove.isDisabled(), "proof submission is enabled before trying the input");
        await main.getByRole("button", { name: "Use the known public example", exact: true }).click();
        await main.getByRole("button", { name: "Try it", exact: true }).click();
        await main.getByText("Rule broken", { exact: true }).waitFor();
        if (result.state === "A") {
          assert(result.prover.waiting < result.prover.max_waiting, "the proving queue is full");
          assert(await prove.isEnabled(), "proof submission is disabled after the local replay");
        } else {
          await main.getByRole("link", { name: "Browse precomputed offers", exact: true }).click();
          await main.getByRole("link", { name: catalogueOffer }).waitFor();
        }
      });
    } finally {
      await step("Browser stayed on read-only routes", async () => {
        assert.equal(blocked.size, 0, [...blocked].join(", "));
      });
    }
  } finally {
    await browser.close();
  }
}

main().catch(fail);
