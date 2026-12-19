/**
 * Self-hosted document store that replaces Cloud Firestore.
 *
 * Data lives in a SQLite file on the server's own disk (no daily read quota,
 * no per-read billing). The browser talks to it through /api/store/* using a
 * small Firestore-compatible client (src/lib/docstore/firestore.ts).
 *
 * - Sign-in stays on Firebase Authentication: every request carries the user's
 *   Firebase ID token, verified here against Google's public keys.
 * - Values are stored as JSON. Firestore Timestamps are encoded as {"__ts": ms}.
 * - Write sentinels from the client: {"__op":"inc","n":x}, {"__op":"now"}, {"__op":"del"}.
 * - A change feed (seq numbers per collection) lets open pages refresh live.
 * - POST /api/store/migrate copies all data out of Firestore once.
 */
import { Router, type Request, type Response, type NextFunction } from "express";
import type { DatabaseSync } from "node:sqlite";
import { createRemoteJWKSet, jwtVerify } from "jose";
import fs from "fs";
import os from "os";
import path from "path";
import firebaseConfig from "../firebase-applet-config.json";

type Json = any;

const PROJECT_ID: string = (firebaseConfig as any).projectId;
const FIRESTORE_DB_ID: string = (firebaseConfig as any).firestoreDatabaseId || "(default)";

/** Collections the app uses (also the list copied from Firestore). */
export const KNOWN_COLLECTIONS = [
  "transactions", "supplierTransactions", "banks", "stockLedger", "products", "employees",
  "counterSales", "attendance", "categories", "suppliers", "purchases", "customers",
  "customerPayments", "users", "departments", "roles", "purchaseAttachments",
  "activityNotifications", "settings",
];

/** Documents readable without signing in (the login screen shows the company branding). */
const PUBLIC_DOCS = new Set(["settings/company"]);

const NAME_RE = /^[A-Za-z0-9_\-]{1,120}$/;
const ID_RE = /^[^/]{1,500}$/;

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export function resolveDataDir(): string {
  return process.env.MPRO_DATA_DIR || path.join(os.homedir(), "mpro-data");
}

let sqlite: DatabaseSync | null = null;
function store(): DatabaseSync {
  if (sqlite) return sqlite;
  const dir = resolveDataDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "modern-pro.db");
  // Loaded lazily so a Node build without SQLite only disables the store, not the whole site.
  const sqliteMod = (process as any).getBuiltinModule?.("node:sqlite") as typeof import("node:sqlite") | undefined;
  if (!sqliteMod) throw new Error(`node:sqlite is not available in Node ${process.version} (needs 22.13 or newer)`);
  const db = new sqliteMod.DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 10000;
    CREATE TABLE IF NOT EXISTS docs (
      col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY (col, id)
    );
    CREATE TABLE IF NOT EXISTS changes (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, col TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS changes_col ON changes (col, seq);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  console.log(`[docstore] using ${file}`);
  sqlite = db;
  return db;
}

function getMeta(key: string): string | null {
  const row = store().prepare("SELECT value FROM meta WHERE key = ?").get(key) as any;
  return row ? row.value : null;
}
function setMeta(key: string, value: string) {
  store().prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

function colVersion(col: string): number {
  const row = store().prepare("SELECT MAX(seq) AS v FROM changes WHERE col = ?").get(col) as any;
  return Number(row?.v || 0);
}
function maxSeq(): number {
  const row = store().prepare("SELECT MAX(seq) AS v FROM changes").get() as any;
  return Number(row?.v || 0);
}

// Parsed collection cache, invalidated by the change feed (safe across processes).
const cache = new Map<string, { ver: number; docs: Map<string, Json> }>();
function loadCollection(col: string): Map<string, Json> {
  const ver = colVersion(col);
  const hit = cache.get(col);
  if (hit && hit.ver === ver) return hit.docs;
  const rows = store().prepare("SELECT id, data FROM docs WHERE col = ?").all(col) as any[];
  const docs = new Map<string, Json>();
  for (const r of rows) docs.set(r.id, JSON.parse(r.data));
  cache.set(col, { ver, docs });
  return docs;
}

// ---------------------------------------------------------------------------
// Values, comparison and queries (Firestore semantics for what the app uses)
// ---------------------------------------------------------------------------

const isPlainObject = (v: unknown): v is Record<string, Json> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const isTs = (v: unknown): v is { __ts: number } =>
  isPlainObject(v) && typeof (v as any).__ts === "number" && Object.keys(v).length === 1;

function getField(data: Json, fieldPath: string): Json {
  if (fieldPath === "__name__") return undefined;
  let cur = data;
  for (const part of fieldPath.split(".")) {
    if (!isPlainObject(cur) || !(part in cur)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function typeRank(v: Json): number {
  if (v === null) return 0;
  if (typeof v === "boolean") return 1;
  if (typeof v === "number") return 2;
  if (isTs(v)) return 3;
  if (typeof v === "string") return 4;
  if (Array.isArray(v)) return 6;
  return 7;
}

function compareValues(a: Json, b: Json): number {
  const ra = typeRank(a), rb = typeRank(b);
  if (ra !== rb) return ra - rb;
  switch (ra) {
    case 0: return 0;
    case 1: return (a ? 1 : 0) - (b ? 1 : 0);
    case 2: return a === b ? 0 : (Number.isNaN(a) ? -1 : Number.isNaN(b) ? 1 : a < b ? -1 : 1);
    case 3: return a.__ts - b.__ts;
    case 4: return a < b ? -1 : a > b ? 1 : 0;
    case 6: {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        const c = compareValues(a[i], b[i]);
        if (c) return c;
      }
      return a.length - b.length;
    }
    default: {
      const sa = JSON.stringify(a), sb = JSON.stringify(b);
      return sa < sb ? -1 : sa > sb ? 1 : 0;
    }
  }
}
const equalValues = (a: Json, b: Json) => typeRank(a) === typeRank(b) && compareValues(a, b) === 0;

type Filter = { field: string; op: string; value: Json };
type Order = { field: string; dir: "asc" | "desc" };
export type QuerySpec = { col: string; where?: Filter[]; orderBy?: Order[]; limit?: number; limitToLast?: number };

function matches(id: string, data: Json, f: Filter): boolean {
  const v = f.field === "__name__" ? id : getField(data, f.field);
  const target = f.value;
  switch (f.op) {
    case "==": return v !== undefined && equalValues(v, target);
    case "!=": return v !== undefined && v !== null && !equalValues(v, target);
    case "<": return v !== undefined && typeRank(v) === typeRank(target) && compareValues(v, target) < 0;
    case "<=": return v !== undefined && typeRank(v) === typeRank(target) && compareValues(v, target) <= 0;
    case ">": return v !== undefined && typeRank(v) === typeRank(target) && compareValues(v, target) > 0;
    case ">=": return v !== undefined && typeRank(v) === typeRank(target) && compareValues(v, target) >= 0;
    case "in": return v !== undefined && Array.isArray(target) && target.some((t) => equalValues(v, t));
    case "not-in": return v !== undefined && v !== null && Array.isArray(target) && !target.some((t) => equalValues(v, t));
    case "array-contains": return Array.isArray(v) && v.some((x) => equalValues(x, target));
    case "array-contains-any": return Array.isArray(v) && Array.isArray(target) && v.some((x) => target.some((t) => equalValues(x, t)));
    default: throw httpError(400, "invalid-argument", `Unsupported operator ${f.op}`);
  }
}

export function runQuery(spec: QuerySpec): { id: string; data: Json }[] {
  const docs = loadCollection(spec.col);
  const filters = spec.where || [];
  let out: { id: string; data: Json }[] = [];
  for (const [id, data] of docs) {
    if (filters.every((f) => matches(id, data, f))) out.push({ id, data });
  }
  // Firestore: inequality filters imply an order on that field first, then document id.
  const orders: Order[] = [...(spec.orderBy || [])];
  const ineq = filters.find((f) => ["<", "<=", ">", ">=", "!=", "not-in"].includes(f.op));
  if (ineq && !orders.some((o) => o.field === ineq.field)) orders.unshift({ field: ineq.field, dir: "asc" });
  // Documents missing an ordered field are excluded, as in Firestore.
  for (const o of orders) if (o.field !== "__name__") out = out.filter((d) => getField(d.data, o.field) !== undefined);
  const lastDir = orders.length ? orders[orders.length - 1].dir : "asc";
  out.sort((a, b) => {
    for (const o of orders) {
      const c = o.field === "__name__" ? compareValues(a.id, b.id) : compareValues(getField(a.data, o.field), getField(b.data, o.field));
      if (c) return o.dir === "desc" ? -c : c;
    }
    const c = a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    return lastDir === "desc" ? -c : c;
  });
  if (typeof spec.limit === "number") out = out.slice(0, Math.max(0, spec.limit));
  if (typeof spec.limitToLast === "number") out = out.slice(Math.max(0, out.length - spec.limitToLast));
  return out;
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

const isOp = (v: unknown, op: string) => isPlainObject(v) && (v as any).__op === op;

/** Resolve sentinels in a value that has no previous value to build on. */
function resolveFresh(v: Json, now: number): Json {
  if (isOp(v, "now")) return { __ts: now };
  if (isOp(v, "inc")) return Number((v as any).n) || 0;
  if (Array.isArray(v)) return v.map((x) => resolveFresh(x, now));
  if (isPlainObject(v) && !isTs(v)) {
    const o: Record<string, Json> = {};
    for (const [k, x] of Object.entries(v)) if (!isOp(x, "del")) o[k] = resolveFresh(x, now);
    return o;
  }
  return v;
}

function applyValue(prev: Json, v: Json, now: number): Json | typeof DELETE {
  if (isOp(v, "del")) return DELETE;
  if (isOp(v, "inc")) return (typeof prev === "number" ? prev : 0) + (Number((v as any).n) || 0);
  return resolveFresh(v, now);
}
const DELETE = Symbol("delete");

/** set(..., {merge:true}): deep-merge maps. */
function mergeDeep(target: Record<string, Json>, patch: Record<string, Json>, now: number) {
  for (const [k, v] of Object.entries(patch)) {
    if (isPlainObject(v) && !isTs(v) && !("__op" in v)) {
      if (!isPlainObject(target[k]) || isTs(target[k])) target[k] = {};
      mergeDeep(target[k], v, now);
    } else {
      const r = applyValue(target[k], v, now);
      if (r === DELETE) delete target[k]; else target[k] = r;
    }
  }
}

/** update(): keys are field paths ("a.b"), values replace. */
function applyUpdate(target: Record<string, Json>, patch: Record<string, Json>, now: number) {
  for (const [fieldPath, v] of Object.entries(patch)) {
    const parts = fieldPath.split(".");
    let cur: Record<string, Json> = target;
    for (const p of parts.slice(0, -1)) {
      if (!isPlainObject(cur[p]) || isTs(cur[p])) cur[p] = {};
      cur = cur[p];
    }
    const last = parts[parts.length - 1];
    const r = applyValue(cur[last], v, now);
    if (r === DELETE) delete cur[last]; else cur[last] = r;
  }
}

type Write = { op: "set" | "update" | "delete"; col: string; id: string; data?: Json; merge?: boolean };

export function commit(writes: Write[]): number {
  const db = store();
  const now = Date.now();
  const getStmt = db.prepare("SELECT data FROM docs WHERE col = ? AND id = ?");
  const putStmt = db.prepare("INSERT INTO docs (col, id, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(col, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at");
  const delStmt = db.prepare("DELETE FROM docs WHERE col = ? AND id = ?");
  const chgStmt = db.prepare("INSERT INTO changes (col, id, at) VALUES (?, ?, ?)");
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const w of writes) {
      if (!NAME_RE.test(w.col) || !ID_RE.test(w.id)) throw httpError(400, "invalid-argument", "Bad document path");
      const row = getStmt.get(w.col, w.id) as any;
      const prev = row ? JSON.parse(row.data) : null;
      if (w.op === "delete") {
        delStmt.run(w.col, w.id);
      } else if (w.op === "update") {
        if (!prev) throw httpError(404, "not-found", `No document to update: ${w.col}/${w.id}`);
        if (!isPlainObject(w.data)) throw httpError(400, "invalid-argument", "Update data must be an object");
        applyUpdate(prev, w.data, now);
        putStmt.run(w.col, w.id, JSON.stringify(prev), now);
      } else if (w.op === "set") {
        if (!isPlainObject(w.data)) throw httpError(400, "invalid-argument", "Document data must be an object");
        let next: Record<string, Json>;
        if (w.merge && prev) { next = prev; mergeDeep(next, w.data, now); }
        else next = resolveFresh(w.data, now);
        putStmt.run(w.col, w.id, JSON.stringify(next), now);
      } else {
        throw httpError(400, "invalid-argument", "Unknown write");
      }
      chgStmt.run(w.col, w.id, now);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return maxSeq();
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

const JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));

async function verifyToken(req: Request): Promise<{ uid: string; token: string } | null> {
  const header = req.headers.authorization || "";
  const m = header.match(/^Bearer (.+)$/);
  if (!m) return null;
  try {
    const { payload } = await jwtVerify(m[1], JWKS, {
      issuer: `https://securetoken.google.com/${PROJECT_ID}`,
      audience: PROJECT_ID,
    });
    if (!payload.sub) return null;
    return { uid: String(payload.sub), token: m[1] };
  } catch {
    return null;
  }
}

async function requireUser(req: Request, res: Response, next: NextFunction) {
  const user = await verifyToken(req);
  if (!user) return res.status(401).json({ code: "unauthenticated", message: "Please sign in again." });
  (req as any).user = user;
  next();
}

function httpError(status: number, code: string, message: string) {
  const e: any = new Error(message);
  e.status = status;
  e.code = code;
  return e;
}
function sendError(res: Response, e: any) {
  const status = e?.status || 500;
  if (status >= 500) console.error("[docstore]", e);
  res.status(status).json({ code: e?.code || "internal", message: e?.message || "Server error" });
}

function requireMigrated(_req: Request, res: Response, next: NextFunction) {
  if (!getMeta("migratedAt")) return res.status(409).json({ code: "failed-precondition", message: "Database transfer not finished yet." });
  next();
}

// ---------------------------------------------------------------------------
// One-time copy from Firestore (REST API, using the signed-in user's token)
// ---------------------------------------------------------------------------

function fromFirestoreValue(v: any): Json {
  if (!v || typeof v !== "object") return null;
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return !!v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("timestampValue" in v) return { __ts: Date.parse(v.timestampValue) };
  if ("stringValue" in v) return v.stringValue;
  if ("bytesValue" in v) return v.bytesValue;
  if ("referenceValue" in v) return String(v.referenceValue).split("/documents/")[1] || v.referenceValue;
  if ("geoPointValue" in v) return { latitude: v.geoPointValue.latitude ?? 0, longitude: v.geoPointValue.longitude ?? 0 };
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromFirestoreValue);
  if ("mapValue" in v) return fromFirestoreFields(v.mapValue.fields || {});
  return null;
}
function fromFirestoreFields(fields: Record<string, any>): Record<string, Json> {
  const o: Record<string, Json> = {};
  for (const [k, v] of Object.entries(fields)) o[k] = fromFirestoreValue(v);
  return o;
}

async function fetchFirestoreCollection(col: string, token: string | undefined, onPage: (n: number) => void) {
  // runQuery, not the list endpoint: Firestore rules refuse ListDocuments for client tokens.
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(FIRESTORE_DB_ID)}/documents:runQuery`;
  const out: { id: string; data: Json }[] = [];
  let last = "";
  for (;;) {
    const structuredQuery: any = {
      from: [{ collectionId: col }],
      orderBy: [{ field: { fieldPath: "__name__" }, direction: "ASCENDING" }],
      limit: 300,
    };
    if (last) structuredQuery.startAt = { values: [{ referenceValue: last }], before: false };
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ structuredQuery }),
    });
    const body: any = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = Array.isArray(body) ? body[0]?.error : body?.error;
      const status = err?.status || r.status;
      if (r.status === 429 || status === "RESOURCE_EXHAUSTED") {
        throw httpError(429, "resource-exhausted", "Firebase's free daily read limit is used up. It resets at 2:00 PM Bangladesh time; start the transfer again after that.");
      }
      throw httpError(502, "unavailable", `Firestore refused to send "${col}" (${status}): ${err?.message || ""}`);
    }
    const docs = (Array.isArray(body) ? body : []).map((x: any) => x.document).filter(Boolean);
    for (const d of docs) {
      const id = decodeURIComponent(String(d.name).split("/").pop() || "");
      out.push({ id, data: fromFirestoreFields(d.fields || {}) });
    }
    onPage(out.length);
    if (docs.length < 300) break;
    last = docs[docs.length - 1].name;
  }
  return out;
}

let migrationRunning = false;
async function runMigration(token?: string) {
  migrationRunning = true;
  const counts: Record<string, number> = {};
  const all: { col: string; id: string; data: Json }[] = [];
  const progress = (current: string) =>
    setMeta("migration", JSON.stringify({ state: "running", current, counts, startedAt: Date.now() }));
  try {
    const denied: string[] = [];
    for (const col of KNOWN_COLLECTIONS) {
      progress(col);
      try {
        const docs = await fetchFirestoreCollection(col, token, (n) => { counts[col] = n; progress(col); });
        counts[col] = docs.length;
        for (const d of docs) all.push({ col, ...d });
      } catch (e: any) {
        if (!/PERMISSION_DENIED|403/.test(String(e?.message))) throw e;
        denied.push(col); // keep going so the report lists every refused collection
      }
    }
    if (denied.length) {
      throw httpError(502, "permission-denied", `Firebase refused to send ${denied.join(", ")} (${token ? "even with your sign-in" : "without a sign-in"}). Nothing was copied yet.`);
    }
    const db = store();
    const now = Date.now();
    const putStmt = db.prepare("INSERT INTO docs (col, id, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(col, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at");
    const chgStmt = db.prepare("INSERT INTO changes (col, id, at) VALUES (?, ?, ?)");
    db.exec("BEGIN IMMEDIATE");
    try {
      // Another server process may have finished first; never overwrite newer data.
      if (db.prepare("SELECT value FROM meta WHERE key = 'migratedAt'").get()) {
        db.exec("ROLLBACK");
        return;
      }
      for (const d of all) putStmt.run(d.col, d.id, JSON.stringify(d.data), now);
      for (const col of KNOWN_COLLECTIONS) chgStmt.run(col, "*", now);
      db.exec("INSERT INTO meta (key, value) VALUES ('migratedAt', " + now + ") ON CONFLICT(key) DO UPDATE SET value = excluded.value");
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    setMeta("migration", JSON.stringify({ state: "done", counts, finishedAt: Date.now(), total: all.length }));
    console.log(`[docstore] copied ${all.length} documents from Firestore`);
  } catch (e: any) {
    setMeta("migration", JSON.stringify({ state: "error", counts, message: e?.message || String(e), code: e?.code || "internal", signedIn: !!token, at: Date.now() }));
    console.error("[docstore] migration failed:", e?.message || e);
  } finally {
    migrationRunning = false;
  }
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export const storeRouter = Router();
storeRouter.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });

storeRouter.get("/status", (_req, res) => {
  try {
    const migratedAt = getMeta("migratedAt");
    const migration = JSON.parse(getMeta("migration") || "null");
    if (migration?.state === "running" && !migrationRunning && Date.now() - (migration.startedAt || 0) > 10 * 60_000) {
      migration.state = "error";
      migration.message = "The transfer stopped unexpectedly. Start it again.";
    }
    const docCount = (store().prepare("SELECT COUNT(*) AS n FROM docs").get() as any).n;
    res.json({ ok: true, migrated: !!migratedAt, migratedAt: migratedAt ? Number(migratedAt) : null, migration, docCount, seq: maxSeq(), checks });
  } catch (e) { sendError(res, e); }
});

storeRouter.post("/migrate", requireUser, (req, res) => {
  if (getMeta("migratedAt")) return res.status(409).json({ code: "already-exists", message: "Data was already transferred." });
  if (migrationRunning) return res.json({ ok: true, started: false });
  runMigration((req as any).user.token);
  res.json({ ok: true, started: true });
});

// Public branding document for the sign-in screen.
storeRouter.get("/public/:col/:id", (req, res) => {
  const key = `${req.params.col}/${req.params.id}`;
  if (!PUBLIC_DOCS.has(key)) return res.status(403).json({ code: "permission-denied", message: "Sign in required" });
  try {
    const data = loadCollection(req.params.col).get(req.params.id);
    res.json({ exists: data !== undefined, data: data ?? null, seq: maxSeq() });
  } catch (e) { sendError(res, e); }
});

function changedSince(since: number) {
  const seq = maxSeq();
  if (!since) return { seq, cols: [] as string[] };
  const minRow = store().prepare("SELECT MIN(seq) AS v FROM changes").get() as any;
  if (since < Number(minRow?.v || 0) - 1) return { seq, reset: true, cols: [] as string[] };
  const rows = store().prepare("SELECT DISTINCT col FROM changes WHERE seq > ?").all(since) as any[];
  return { seq, cols: rows.map((r) => r.col as string) };
}

// Long poll: with ?wait=N (max 25 s) the request is held until something changes,
// so each open tab makes ~2 requests a minute instead of one every few seconds.
// Checks SQLite every second, so writes from any server process wake it.
storeRouter.get("/changes", requireUser, async (req, res) => {
  try {
    const since = Number(req.query.since || 0);
    const wait = Math.min(Math.max(Number(req.query.wait || 0), 0), 25) * 1000;
    let gone = false;
    req.on("close", () => { gone = true; });
    const deadline = Date.now() + wait;
    while (since && maxSeq() <= since && Date.now() < deadline && !gone) {
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (gone) return;
    res.json(changedSince(since));
  } catch (e) { sendError(res, e); }
});

/** Several queries and document reads in one request (a page load needs dozens). */
storeRouter.post("/batch", requireUser, requireMigrated, (req, res) => {
  try {
    const queries = (req.body?.queries || []) as QuerySpec[];
    const docs = (req.body?.docs || []) as { col: string; id: string }[];
    if (!Array.isArray(queries) || !Array.isArray(docs) || queries.length + docs.length > 300) {
      throw httpError(400, "invalid-argument", "Bad batch");
    }
    const one = <T,>(fn: () => T) => {
      try { return { ok: fn() }; } catch (e: any) { return { error: { code: e?.code || "internal", message: e?.message || "Server error" } }; }
    };
    res.json({
      queries: queries.map((q) => one(() => {
        if (!q || !NAME_RE.test(q.col)) throw httpError(400, "invalid-argument", "Bad collection");
        return runQuery(q);
      })),
      docs: docs.map((d) => one(() => {
        if (!d || !NAME_RE.test(d.col)) throw httpError(400, "invalid-argument", "Bad collection");
        const data = loadCollection(d.col).get(d.id);
        return { exists: data !== undefined, data: data ?? null };
      })),
      seq: maxSeq(),
    });
  } catch (e) { sendError(res, e); }
});

storeRouter.get("/doc/:col/:id", requireUser, requireMigrated, (req, res) => {
  try {
    const { col, id } = req.params;
    if (!NAME_RE.test(col)) throw httpError(400, "invalid-argument", "Bad collection");
    const data = loadCollection(col).get(id);
    res.json({ exists: data !== undefined, data: data ?? null, seq: maxSeq() });
  } catch (e) { sendError(res, e); }
});

storeRouter.post("/query", requireUser, requireMigrated, (req, res) => {
  try {
    const spec = req.body as QuerySpec;
    if (!spec || !NAME_RE.test(spec.col)) throw httpError(400, "invalid-argument", "Bad collection");
    res.json({ docs: runQuery(spec), seq: maxSeq() });
  } catch (e) { sendError(res, e); }
});

storeRouter.post("/commit", requireUser, requireMigrated, (req, res) => {
  try {
    const writes = (req.body?.writes || []) as Write[];
    if (!Array.isArray(writes) || writes.length === 0) throw httpError(400, "invalid-argument", "No writes");
    if (writes.length > 2000) throw httpError(400, "invalid-argument", "Too many writes in one batch");
    res.json({ ok: true, seq: commit(writes) });
  } catch (e) { sendError(res, e); }
});

/** Full JSON backup of every document (signed-in users only). */
storeRouter.get("/export", requireUser, (_req, res) => {
  try {
    const rows = store().prepare("SELECT col, id, data FROM docs ORDER BY col, id").all() as any[];
    const out: Record<string, Record<string, Json>> = {};
    for (const r of rows) (out[r.col] ||= {})[r.id] = JSON.parse(r.data);
    res.setHeader("Content-Disposition", `attachment; filename="modern-pro-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json({ exportedAt: new Date().toISOString(), collections: out });
  } catch (e) { sendError(res, e); }
});

// Trim the change feed now and then (clients only need recent entries).
setInterval(() => {
  try {
    if (!sqlite) return;
    const cutoff = Date.now() - 3 * 24 * 3600_000;
    const keep = maxSeq();
    sqlite.prepare("DELETE FROM changes WHERE at < ? AND seq < ?").run(cutoff, keep);
  } catch {}
}, 6 * 3600_000).unref();

// Connectivity checks shown on /status (helps diagnose sign-in or copy problems).
const checks: Record<string, string> = { signInKeys: "pending", firestore: "pending" };
async function runChecks() {
  try {
    const r = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
    checks.signInKeys = r.ok ? "ok" : `http ${r.status}`;
  } catch (e: any) { checks.signInKeys = `error: ${e?.message || e}`; }
  try {
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(FIRESTORE_DB_ID)}/documents/settings/company`);
    checks.firestore = r.ok ? "ok" : `http ${r.status}`;
  } catch (e: any) { checks.firestore = `error: ${e?.message || e}`; }
}

/**
 * Copy the data from Firestore without anyone signing in (the Firestore rules
 * allow reads). Retries every 20 minutes, e.g. while the free read quota is used up.
 */
function autoMigrate() {
  try {
    if (getMeta("migratedAt") || migrationRunning) return;
    const m = JSON.parse(getMeta("migration") || "null");
    if (m?.state === "running" && Date.now() - (m.startedAt || 0) < 10 * 60_000) return; // another process is on it
    console.log("[docstore] copying data from Firestore…");
    runMigration();
  } catch (e) { console.error("[docstore] auto copy could not start:", e); }
}

/** Open the database at startup so a bad data folder shows up in the logs immediately. */
export function initDocstore() {
  try { store(); } catch (e) { console.error("[docstore] cannot open database:", e); return; }
  if (process.env.MPRO_AUTO_MIGRATE !== "off") {
    runChecks();
    setTimeout(autoMigrate, 3000).unref();
    setInterval(autoMigrate, 20 * 60_000).unref();
  }
}
