// Version 2: proving jobs from the researcher's desk, taken by the prover worker
// (prover/worker/) over the worker routes. Kept in one JSON file so a restart loses nothing.
//
// Job states: queued -> proving -> ready | failed.
//   - at most `maxWaiting` queued jobs in total;
//   - a job taken but not finished within `takeTimeoutMs` (10 min) fails;
//   - a job nobody takes within `queueTimeoutMs` (2 h) fails, so the queue cannot fill up
//     with work for a prover that is gone.
import crypto from "node:crypto";
import fs from "node:fs";
import { programOf } from "./visitor.mjs";

export const JOB_ID = /^[0-9a-f]{32}$/;
export const MAX_INPUT_BYTES = 4096;
const WORKER_ONLINE_MS = 30000;

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

// A worker's failure reason as shown to visitors: no file paths (the prover's staging and
// secret folders), one line, at most 300 characters.
export function safeReason(s) {
  return String(s ?? "")
    .replace(/[A-Za-z]:\\[^\s"'):,;]*/g, "<path>")
    .replace(/(?:~|\/(?:home|mnt|tmp|root|var|usr|opt|run|Users|private))(?:\/[^\s"'):,;]*)?/g, "<path>")
    .replace(/[\r\n]+/g, " ")
    .slice(0, 300);
}

// The CLI's input JSON shapes (prover/host/src/input.rs). Returns a clean copy or throws.
export function validateInput(program, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw bad("input must be a JSON object");
  if (Buffer.byteLength(JSON.stringify(input), "utf8") > MAX_INPUT_BYTES) throw bad(`input must be at most ${MAX_INPUT_BYTES} bytes as JSON`);
  const keys = Object.keys(input).sort().join(",");
  if (program === "chrono-1705") {
    if (keys !== "format,text") throw bad('chrono input is {"format": ..., "text": ...}');
    const { format, text } = input;
    if (typeof format !== "string" || typeof text !== "string") throw bad("format and text must be strings");
    if (format.length === 0) throw bad("the format must not be empty");
    if (format.includes("\0") || text.includes("\0")) throw bad("format and text may not contain NUL");
    if (Buffer.byteLength(format, "utf8") + Buffer.byteLength(text, "utf8") > 1022) throw bad("format and text must fit in 1022 bytes together");
    return { format, text };
  }
  if (program === "molecule-117") {
    if (keys !== "buffer_hex") throw bad('molecule input is {"buffer_hex": ...}');
    if (typeof input.buffer_hex !== "string") throw bad("buffer_hex must be a string");
    const hex = input.buffer_hex.replace(/[ \t\r\n]/g, "");
    if (!/^([0-9a-fA-F]{2})*$/.test(hex)) throw bad("buffer_hex must be hex (spaces allowed between bytes)");
    if (hex.length / 2 > 1022) throw bad("the buffer must be at most 1022 bytes");
    return { buffer_hex: input.buffer_hex };
  }
  throw bad(`unknown program ${program}`);
}

export class JobQueue {
  constructor({ file, maxWaiting = 10, takeTimeoutMs = 600000, queueTimeoutMs = 7200000, now = () => Date.now() }) {
    this.file = file;
    this.maxWaiting = maxWaiting;
    this.takeTimeoutMs = takeTimeoutMs;
    this.queueTimeoutMs = queueTimeoutMs;
    this.now = now;
    this.workerSeenAt = 0;
    try {
      this.jobs = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      this.jobs = [];
    }
  }

  save() {
    // drop finished jobs older than a day
    const cut = this.now() - 86400000;
    this.jobs = this.jobs.filter((j) => !["ready", "failed"].includes(j.status) || j.finished_at > cut);
    const tmp = `${this.file}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.jobs), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  sweep() {
    const now = this.now();
    let changed = false;
    for (const j of this.jobs) {
      if (j.status === "proving" && now - j.taken_at > this.takeTimeoutMs) {
        Object.assign(j, { status: "failed", error: "the prover took the job but did not finish within 10 minutes", finished_at: now });
        changed = true;
      } else if (j.status === "queued" && now - j.created_at > this.queueTimeoutMs) {
        Object.assign(j, { status: "failed", error: "no prover took the job within 2 hours", finished_at: now });
        changed = true;
      }
    }
    if (changed) this.save();
  }

  waiting() {
    return this.jobs.filter((j) => j.status === "queued");
  }

  find(id) {
    return JOB_ID.test(id ?? "") ? this.jobs.find((j) => j.job_id === id) ?? null : null;
  }

  add(challengeId, input, client = "") {
    this.sweep();
    if (this.waiting().length >= this.maxWaiting) throw Object.assign(new Error(`the prover queue is full (${this.maxWaiting} waiting); try again in a few minutes`), { status: 503 });
    if (client && this.activeFor(client)) throw Object.assign(new Error("you already have a job waiting or being proved; wait for it to finish"), { status: 429 });
    const job = { job_id: crypto.randomBytes(16).toString("hex"), challenge_id: challengeId, input: validateInput(programOf(challengeId), input), client, status: "queued", created_at: this.now(), taken_at: null, finished_at: null, offer_id: null, error: null };
    this.jobs.push(job);
    this.save();
    return job.job_id;
  }

  // Whether this client (a hash of its address) has a job queued or proving. One at a time
  // per address keeps the plain first-in-first-out queue fair between visitors.
  activeFor(client) {
    return this.jobs.some((j) => j.client === client && (j.status === "queued" || j.status === "proving"));
  }

  // Throws as add() would, without adding: lets the server refuse before using up a
  // visitor's hourly quota.
  precheck(challengeId, client) {
    this.sweep();
    if (client && this.activeFor(client)) throw Object.assign(new Error("you already have a job waiting or being proved; wait for it to finish"), { status: 429 });
    if (this.waiting().length >= this.maxWaiting) throw Object.assign(new Error(`the prover queue is full (${this.maxWaiting} waiting); try again in a few minutes`), { status: 503 });
    if (this.jobs.filter((j) => j.challenge_id === challengeId && (j.status === "queued" || j.status === "proving")).length >= 3) throw Object.assign(new Error("this challenge already has 3 proofs in progress; wait for one to finish"), { status: 429 });
  }

  // The public view of one job.
  view(id) {
    this.sweep();
    const j = this.find(id);
    if (!j) return null;
    const now = this.now();
    const position = j.status === "queued" ? this.waiting().findIndex((w) => w.job_id === j.job_id) + 1 : 0;
    const elapsed = j.status === "queued" ? now - j.created_at : j.status === "proving" ? now - j.taken_at : (j.finished_at ?? now) - (j.taken_at ?? j.created_at);
    return { status: j.status, position, elapsed_ms: elapsed, offer_id: j.offer_id, error: j.error };
  }

  proverOnline() {
    return this.now() - this.workerSeenAt < WORKER_ONLINE_MS;
  }

  // Worker side.
  next() {
    this.workerSeenAt = this.now();
    this.sweep();
    const j = this.waiting()[0];
    if (!j) return null;
    Object.assign(j, { status: "proving", taken_at: this.now() });
    this.save();
    return j;
  }

  taken(id) {
    const j = this.find(id);
    if (!j) throw Object.assign(new Error("unknown job"), { status: 404 });
    if (j.status !== "proving") throw Object.assign(new Error(`the job is ${j.status}, not proving`), { status: 409 });
    return j;
  }

  done(id, offerId) {
    this.workerSeenAt = this.now();
    const j = this.taken(id);
    Object.assign(j, { status: "ready", offer_id: offerId, finished_at: this.now() });
    this.save();
  }

  fail(id, error) {
    this.workerSeenAt = this.now();
    const j = this.taken(id);
    Object.assign(j, { status: "failed", error: safeReason(error), finished_at: this.now() });
    this.save();
  }
}
