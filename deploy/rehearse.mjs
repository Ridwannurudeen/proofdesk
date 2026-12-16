import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { RECORDING_KIND } from "../app/server/recording.mjs";
import { PROGRAMS } from "../app/server/visitor.mjs";

export function siteUrl(value) {
  const base = new URL(value);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname);
  assert(base.protocol === "https:" || (base.protocol === "http:" && local));
  assert(!base.username && !base.password && base.pathname === "/" && !base.search && !base.hash);
  return base;
}

async function json(response, route) {
  assert.equal(response.status, 200, `${route}: HTTP ${response.status}`);
  assert.equal(response.headers.get("content-type")?.split(";")[0].trim(), "application/json", `${route}: expected JSON`);
  return response.json();
}

export async function rehearse(base, get) {
  const response = await get("/api/config");
  if (!response) {
    return { state: "D", detail: "App unavailable from this probe. Open the independently hosted video and verification bundle." };
  }
  if ([502, 503, 504].includes(response.status)) {
    return { state: "D", detail: `App unavailable (HTTP ${response.status}). Open the independently hosted video and verification bundle.` };
  }
  const config = await json(response, "/api/config");
  assert(config?.network === "testnet", "/api/config: expected Testnet");
  assert(typeof config.researcherOnline === "boolean", "/api/config: receiver monitoring is not configured");
  assert(typeof config.recordedRun === "boolean" && Number.isSafeInteger(config.poolAvailable) && config.poolAvailable >= 0,
    "/api/config: invalid recording flag or pool count");
  const [prover, challenges, recording] = await Promise.all([
    get("/api/prover").then((res) => json(res, "/api/prover")),
    get("/api/challenges").then((res) => json(res, "/api/challenges")),
    get("/api/recorded-run").then((res) => res.status === 404 ? null : json(res, "/api/recorded-run")),
  ]);
  assert(typeof prover?.configured === "boolean" && typeof prover.online === "boolean" && (!prover.online || prover.configured),
    "/api/prover: invalid worker status");
  assert(Array.isArray(challenges), "/api/challenges: expected the stock challenge listing");
  const stock = PROGRAMS.reduce((total, id) => {
    const row = challenges.find((entry) => entry?.id === id);
    assert(Number.isSafeInteger(row?.offers_open) && row.offers_open >= 0, `/api/challenges: missing stock count for ${id}`);
    return total + row.offers_open;
  }, 0);
  const recorded = recording?.kind === RECORDING_KIND && Number.isFinite(Date.parse(recording.recorded_at));
  assert(config.recordedRun === recorded && (recorded || recording === null), "/api/recorded-run: response disagrees with config or is malformed");
  if (!config.researcherOnline) {
    assert(recorded, "receiving node unavailable and the recorded fallback is missing");
    return { state: "C", config, prover, detail: `Receiving node unavailable. Open ${new URL("/app#/recorded", base).href}.` };
  }
  assert(stock > 0, "no unpaid stock offers listed");
  assert(config.poolAvailable > 0, "no funded browser channels available");
  const inventory = `${stock} unpaid stock offer(s) listed, ${config.poolAvailable} funded channel(s). Verify offer expiry and routing in the browser.`;
  return { state: prover.online ? "A" : "B", config, prover,
    detail: `${prover.online ? "All online." : "GPU worker offline or idle between check-ins."} ${inventory}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let base;
  try {
    base = siteUrl(process.argv[2]);
  } catch {
    console.error("Usage: node deploy/rehearse.mjs https://<site-host> (HTTP is allowed on loopback for tests)");
    process.exit(2);
  }
  try {
    const result = await rehearse(base, async (route) => {
      try {
        return await fetch(new URL(route, base), { redirect: "manual", signal: AbortSignal.timeout(10000) });
      } catch (error) {
        if (route === "/api/config") return null;
        throw error;
      }
    });
    console.log(`${result.state}: ${result.detail}`);
  } catch (e) {
    console.error(`Rehearsal gate failed: ${e.message}`);
    process.exitCode = 1;
  }
}
