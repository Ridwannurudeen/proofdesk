// Hand-off of a browser node's whole state: every IndexedDB database plus the node keys.
// Binary values are encoded as hex so a dump survives JSON. The old copy must be stopped
// (Fiber.stop() resolved) before export, and must never run again afterwards.
import { hex, unhex } from "./util.js";

export const KEYS_ITEM = "proofdesk.keys";

function enc(v) {
  if (v instanceof Uint8Array) return { $u8: hex(v) };
  if (v instanceof ArrayBuffer) return { $ab: hex(new Uint8Array(v)) };
  if (Array.isArray(v)) return v.map(enc);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)]));
  return v;
}

function dec(v) {
  if (Array.isArray(v)) return v.map(dec);
  if (v && typeof v === "object") {
    if ("$u8" in v) return unhex(v.$u8);
    if ("$ab" in v) return unhex(v.$ab).buffer;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)]));
  }
  return v;
}

const req = (r) =>
  new Promise((ok, fail) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });

export async function exportState() {
  const dbs = [];
  for (const { name, version } of await indexedDB.databases()) {
    const db = await req(indexedDB.open(name, version));
    const stores = [];
    for (const sn of db.objectStoreNames) {
      const st = db.transaction(sn).objectStore(sn);
      const indexes = [...st.indexNames].map((n) => {
        const ix = st.index(n);
        return { name: n, keyPath: ix.keyPath, unique: ix.unique };
      });
      const [ks, vs] = await Promise.all([req(st.getAllKeys()), req(st.getAll())]);
      stores.push({ name: sn, keyPath: st.keyPath, autoIncrement: st.autoIncrement, indexes, rows: ks.map((k, i) => [enc(k), enc(vs[i])]) });
    }
    db.close();
    dbs.push({ name, version, stores });
  }
  return { keys: localStorage.getItem(KEYS_ITEM), dbs };
}

// The keys are stored last: a node only starts from imported state when every database
// imported completely (hasNodeState() checks the keys).
export async function importState(dump) {
  let rows = 0;
  for (const d of dump.dbs) {
    // Start from nothing: a retry after a failed import must not merge onto leftovers.
    await new Promise((ok, fail) => {
      const del = indexedDB.deleteDatabase(d.name);
      del.onsuccess = ok;
      del.onerror = () => fail(del.error);
      del.onblocked = () => fail(new Error(`database ${d.name} is open elsewhere; close other Proofdesk tabs`));
    });
    const open = indexedDB.open(d.name, d.version);
    open.onupgradeneeded = () => {
      for (const s of d.stores) {
        const st = open.result.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.autoIncrement });
        for (const ix of s.indexes) st.createIndex(ix.name, ix.keyPath, { unique: ix.unique });
      }
    };
    const db = await req(open);
    try {
      for (const s of d.stores) {
        const tx = db.transaction(s.name, "readwrite");
        const done = new Promise((ok, fail) => {
          tx.oncomplete = ok;
          tx.onerror = () => fail(tx.error);
          tx.onabort = () => fail(tx.error ?? new Error("import aborted"));
        });
        const st = tx.objectStore(s.name);
        try {
          for (const [key, val] of s.rows) {
            if (s.keyPath === null) st.put(dec(val), dec(key));
            else st.put(dec(val));
            rows++;
          }
        } catch (e) {
          tx.abort();
          done.catch(() => {});
          throw e;
        }
        await done;
      }
    } finally {
      db.close();
    }
  }
  localStorage.setItem(KEYS_ITEM, dump.keys);
  return rows;
}
