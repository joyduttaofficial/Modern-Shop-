/**
 * Firestore-compatible client for the self-hosted store (server/docstore.ts).
 *
 * vite.config.ts points every `import ... from "firebase/firestore"` in the app
 * at this file, so pages keep using collection/doc/query/onSnapshot/... unchanged
 * while the data now lives on our own server (no Firestore read quota).
 */
import { getApp } from "firebase/app";
import { getAuth, onIdTokenChanged } from "firebase/auth";

export type DocumentData = Record<string, any>;
export type Unsubscribe = () => void;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class FirestoreError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "FirebaseError";
  }
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

export class Timestamp {
  constructor(public readonly seconds: number, public readonly nanoseconds: number) {}
  static now() { return Timestamp.fromMillis(Date.now()); }
  static fromDate(d: Date) { return Timestamp.fromMillis(d.getTime()); }
  static fromMillis(ms: number) {
    const seconds = Math.floor(ms / 1000);
    return new Timestamp(seconds, Math.round((ms - seconds * 1000) * 1e6));
  }
  toMillis() { return this.seconds * 1000 + this.nanoseconds / 1e6; }
  toDate() { return new Date(this.toMillis()); }
  isEqual(o: Timestamp) { return o instanceof Timestamp && o.toMillis() === this.toMillis(); }
  valueOf() { return String(this.toMillis()).padStart(20, "0"); }
  toJSON() { return { seconds: this.seconds, nanoseconds: this.nanoseconds }; }
  toString() { return `Timestamp(seconds=${this.seconds}, nanoseconds=${this.nanoseconds})`; }
}

export class FieldValue {
  constructor(public readonly _op: string, public readonly _n?: number) {}
  isEqual(o: FieldValue) { return o instanceof FieldValue && o._op === this._op && o._n === this._n; }
}
export const increment = (n: number) => new FieldValue("inc", n);
export const serverTimestamp = () => new FieldValue("now");
export const deleteField = () => new FieldValue("del");

function encode(v: any): any {
  if (v === undefined) return undefined;
  if (v === null || typeof v !== "object") return typeof v === "number" && !Number.isFinite(v) ? null : v;
  if (v instanceof FieldValue) return { __op: v._op, ...(v._n !== undefined ? { n: v._n } : {}) };
  if (v instanceof Timestamp) return { __ts: v.toMillis() };
  if (v instanceof Date) return { __ts: v.getTime() };
  if (v instanceof DocumentReference) return v.path;
  if (Array.isArray(v)) return v.map(encode).filter((x) => x !== undefined);
  const o: Record<string, any> = {};
  for (const [k, x] of Object.entries(v)) {
    const e = encode(x);
    if (e !== undefined) o[k] = e;
  }
  return o;
}

function decode(v: any): any {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(decode);
  const keys = Object.keys(v);
  if (keys.length === 1 && keys[0] === "__ts" && typeof v.__ts === "number") return Timestamp.fromMillis(v.__ts);
  const o: Record<string, any> = {};
  for (const k of keys) o[k] = decode(v[k]);
  return o;
}

// ---------------------------------------------------------------------------
// References and queries
// ---------------------------------------------------------------------------

export interface Firestore { readonly type: "firestore"; readonly app?: unknown }
const DB: Firestore = { type: "firestore" };

export function getFirestore(..._args: any[]): Firestore { return DB; }
export function initializeFirestore(..._args: any[]): Firestore { return DB; }
export function persistentLocalCache(..._args: any[]) { return {}; }
export function persistentMultipleTabManager(..._args: any[]) { return {}; }
export function memoryLocalCache(..._args: any[]) { return {}; }
export function enableIndexedDbPersistence(..._args: any[]) { return Promise.resolve(); }
export function connectFirestoreEmulator(..._args: any[]) {}

const AUTO_ID_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
function autoId() {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const b of bytes) s += AUTO_ID_CHARS[b % AUTO_ID_CHARS.length];
  return s;
}

type Filter = { field: string; op: string; value: any };
type Order = { field: string; dir: "asc" | "desc" };

export class Query<T = DocumentData> {
  readonly type: "query" | "collection" = "query";
  /** Type-only marker so TypeScript can infer T (never set). */
  declare readonly _t?: T;
  constructor(
    readonly firestore: Firestore,
    readonly _col: string,
    readonly _where: Filter[] = [],
    readonly _orderBy: Order[] = [],
    readonly _limit?: number,
    readonly _limitToLast?: number,
  ) {}
  withConverter(_c: unknown): Query<T> { return this; }
}

export class CollectionReference<T = DocumentData> extends Query<T> {
  override readonly type = "collection" as const;
  constructor(firestore: Firestore, readonly id: string) { super(firestore, id); }
  get path() { return this.id; }
  get parent() { return null; }
  override withConverter(_c: unknown): CollectionReference<T> { return this; }
}

export class DocumentReference<T = DocumentData> {
  readonly type = "document" as const;
  /** Type-only marker so TypeScript can infer T (never set). */
  declare readonly _t?: T;
  constructor(readonly firestore: Firestore, readonly _col: string, readonly id: string) {}
  get path() { return `${this._col}/${this.id}`; }
  get parent() { return new CollectionReference<T>(this.firestore, this._col); }
  withConverter(_c: unknown): DocumentReference<T> { return this; }
}

function splitPath(segments: string[]): string[] {
  return segments.flatMap((s) => String(s).split("/")).filter(Boolean);
}

export function collection(parent: Firestore | DocumentReference | CollectionReference, ...pathSegments: string[]): CollectionReference {
  const parts = splitPath(pathSegments);
  if (parts.length !== 1) throw new FirestoreError("invalid-argument", `Unsupported collection path: ${parts.join("/")}`);
  return new CollectionReference(DB, parts[0]);
}

export function doc(parent: Firestore | CollectionReference, ...pathSegments: string[]): DocumentReference {
  if (parent instanceof CollectionReference) {
    const id = pathSegments.length ? splitPath(pathSegments).join("/") : autoId();
    return new DocumentReference(DB, parent.id, id);
  }
  const parts = splitPath(pathSegments);
  if (parts.length !== 2) throw new FirestoreError("invalid-argument", `Unsupported document path: ${parts.join("/")}`);
  return new DocumentReference(DB, parts[0], parts[1]);
}

type Constraint =
  | { kind: "where"; filter: Filter }
  | { kind: "orderBy"; order: Order }
  | { kind: "limit"; n: number }
  | { kind: "limitToLast"; n: number };

export type QueryConstraint = Constraint;
export type QueryFieldFilterConstraint = Constraint;
export type WhereFilterOp = string;
export type OrderByDirection = "asc" | "desc";

const fieldName = (f: any) => (f && typeof f === "object" && "_name" in f ? f._name : String(f));
export const documentId = () => ({ _name: "__name__" });

export function where(field: any, op: string, value: any): Constraint {
  return { kind: "where", filter: { field: fieldName(field), op, value } };
}
export function orderBy(field: any, dir: OrderByDirection = "asc"): Constraint {
  return { kind: "orderBy", order: { field: fieldName(field), dir } };
}
export function limit(n: number): Constraint { return { kind: "limit", n }; }
export function limitToLast(n: number): Constraint { return { kind: "limitToLast", n }; }

export function query<T>(base: Query<T>, ...constraints: any[]): Query<T> {
  const flat = constraints.flat(Infinity).filter(Boolean) as Constraint[];
  const w = [...base._where], o = [...base._orderBy];
  let lim = base._limit, last = base._limitToLast;
  for (const c of flat) {
    if (c.kind === "where") w.push(c.filter);
    else if (c.kind === "orderBy") o.push(c.order);
    else if (c.kind === "limit") lim = c.n;
    else if (c.kind === "limitToLast") last = c.n;
  }
  return new Query<T>(DB, base._col, w, o, lim, last);
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

const META = Object.freeze({ fromCache: false, hasPendingWrites: false, isEqual: () => true });

export class DocumentSnapshot<T = DocumentData> {
  readonly metadata = META;
  constructor(readonly ref: DocumentReference<T>, private readonly _data: any) {}
  get id() { return this.ref.id; }
  exists(): boolean { return this._data !== undefined && this._data !== null; }
  data(): T | undefined { return this.exists() ? (decode(this._data) as T) : undefined; }
  get(field: string): any {
    let cur = this.data() as any;
    for (const p of field.split(".")) cur = cur == null ? undefined : cur[p];
    return cur;
  }
}

export class QueryDocumentSnapshot<T = DocumentData> extends DocumentSnapshot<T> {
  override data(): T { return super.data() as T; }
}

export interface DocumentChange<T = DocumentData> {
  type: "added" | "modified" | "removed";
  doc: QueryDocumentSnapshot<T>;
  oldIndex: number;
  newIndex: number;
}

export class QuerySnapshot<T = DocumentData> {
  readonly metadata = META;
  constructor(readonly query: Query<T>, readonly docs: QueryDocumentSnapshot<T>[], private readonly _prev?: QuerySnapshot<T>) {}
  get size() { return this.docs.length; }
  get empty() { return this.docs.length === 0; }
  forEach(cb: (d: QueryDocumentSnapshot<T>) => void, thisArg?: unknown) { this.docs.forEach(cb, thisArg); }
  docChanges(): DocumentChange<T>[] {
    const prev = this._prev?.docs || [];
    const prevIdx = new Map(prev.map((d, i) => [d.id, i]));
    const nowIds = new Set(this.docs.map((d) => d.id));
    const changes: DocumentChange<T>[] = [];
    prev.forEach((d, i) => { if (!nowIds.has(d.id)) changes.push({ type: "removed", doc: d, oldIndex: i, newIndex: -1 }); });
    this.docs.forEach((d, i) => {
      const old = prevIdx.get(d.id);
      if (old === undefined) changes.push({ type: "added", doc: d, oldIndex: -1, newIndex: i });
      else if (JSON.stringify((prev[old] as any)._data) !== JSON.stringify((d as any)._data)) changes.push({ type: "modified", doc: d, oldIndex: old, newIndex: i });
    });
    return changes;
  }
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

const API = "/api/store";

function authInstance() {
  try { return getAuth(getApp()); } catch { return null; }
}

async function currentUser() {
  const auth = authInstance();
  if (!auth) return null;
  if (typeof (auth as any).authStateReady === "function") await (auth as any).authStateReady();
  return auth.currentUser;
}

async function call(pathname: string, init: RequestInit & { allowAnon?: boolean } = {}): Promise<any> {
  const user = await currentUser();
  if (!user && !init.allowAnon) throw new FirestoreError("permission-denied", "Missing or insufficient permissions: please sign in.");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (user) headers.Authorization = `Bearer ${await user.getIdToken()}`;
  let res: Response;
  try {
    res = await fetch(API + pathname, { ...init, headers: { ...headers, ...(init.headers as any) } });
  } catch {
    throw new FirestoreError("unavailable", "Failed to get document because the client is offline (server unreachable).");
  }
  let body: any = null;
  try { body = await res.json(); } catch {}
  if (res.status === 401 && user) {
    // Token may have just expired: refresh once and retry.
    headers.Authorization = `Bearer ${await user.getIdToken(true)}`;
    try { res = await fetch(API + pathname, { ...init, headers }); body = await res.json(); } catch {
      throw new FirestoreError("unavailable", "Server unreachable.");
    }
  }
  if (!res.ok) {
    // No JSON error from our API (e.g. 404/502 while the server restarts during a deploy) = temporarily unavailable.
    const code = body?.code || (res.status === 401 || res.status === 403 ? "permission-denied" : "unavailable");
    throw new FirestoreError(code === "unauthenticated" ? "permission-denied" : code, body?.message || `Request failed (${res.status})`);
  }
  if (typeof body?.seq === "number") noteSeq(body.seq);
  return body;
}

const PUBLIC_DOCS = new Set(["settings/company"]);

async function fetchDoc(ref: DocumentReference): Promise<any> {
  const user = await currentUser();
  if (!user && PUBLIC_DOCS.has(ref.path)) {
    const r = await call(`/public/${encodeURIComponent(ref._col)}/${encodeURIComponent(ref.id)}`, { allowAnon: true });
    return r.exists ? r.data : undefined;
  }
  const r = await batched<{ exists: boolean; data: any }>("docs", { col: ref._col, id: ref.id });
  return r.exists ? r.data : undefined;
}

// Reads made within a few milliseconds of each other (a page load starts dozens)
// go to the server as one /batch request, so the CDN never sees a burst.
type BatchItem = { kind: "queries" | "docs"; spec: any; resolve: (v: any) => void; reject: (e: any) => void };
let batchQueue: BatchItem[] = [];
let batchTimer: ReturnType<typeof setTimeout> | null = null;

function batched<T>(kind: "queries" | "docs", spec: any): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    batchQueue.push({ kind, spec, resolve, reject });
    if (!batchTimer) batchTimer = setTimeout(flushBatch, 15);
  });
}

async function flushBatch() {
  batchTimer = null;
  const items = batchQueue;
  batchQueue = [];
  for (let i = 0; i < items.length; i += 250) {
    const chunk = items.slice(i, i + 250);
    const queries = chunk.filter((x) => x.kind === "queries");
    const docs = chunk.filter((x) => x.kind === "docs");
    try {
      const r = await call("/batch", {
        method: "POST",
        body: JSON.stringify({ queries: queries.map((x) => x.spec), docs: docs.map((x) => x.spec) }),
      });
      const settle = (list: BatchItem[], results: any[]) => list.forEach((x, j) => {
        const res = results?.[j];
        if (res && "ok" in res) x.resolve(res.ok);
        else x.reject(new FirestoreError(res?.error?.code || "unavailable", res?.error?.message || "Missing result"));
      });
      settle(queries, r.queries);
      settle(docs, r.docs);
    } catch (e) {
      for (const x of chunk) x.reject(e);
    }
  }
}

// Identical queries issued at the same moment (many pages listen to the same
// collection) share one request.
const inflight = new Map<string, Promise<{ id: string; data: any }[]>>();

async function fetchQuery(q: Query): Promise<{ id: string; data: any }[]> {
  const body = JSON.stringify({
    col: q._col,
    where: q._where.map((f) => ({ ...f, value: encode(f.value) })),
    orderBy: q._orderBy,
    limit: q._limit,
    limitToLast: q._limitToLast,
  });
  const pending = inflight.get(body);
  if (pending) return pending;
  const p = batched<{ id: string; data: any }[]>("queries", JSON.parse(body));
  inflight.set(body, p);
  try { return await p; } finally { inflight.delete(body); }
}

type Write = { op: "set" | "update" | "delete"; col: string; id: string; data?: any; merge?: boolean };

async function commitWrites(writes: Write[]) {
  if (!writes.length) return;
  await call("/commit", { method: "POST", body: JSON.stringify({ writes }) });
  refreshCollections(new Set(writes.map((w) => w.col)));
}

// ---------------------------------------------------------------------------
// Reads and writes (public API)
// ---------------------------------------------------------------------------

export async function getDoc<T = DocumentData>(ref: DocumentReference<T>): Promise<DocumentSnapshot<T>> {
  return new DocumentSnapshot<T>(ref, await fetchDoc(ref));
}
export const getDocFromServer = getDoc;
export const getDocFromCache = getDoc;

function toQuerySnapshot<T>(q: Query<T>, rows: { id: string; data: any }[], prev?: QuerySnapshot<T>) {
  return new QuerySnapshot<T>(q, rows.map((r) => new QueryDocumentSnapshot<T>(new DocumentReference<T>(DB, q._col, r.id), r.data)), prev);
}

export async function getDocs<T = DocumentData>(q: Query<T>): Promise<QuerySnapshot<T>> {
  return toQuerySnapshot(q, await fetchQuery(q));
}
export const getDocsFromServer = getDocs;
export const getDocsFromCache = getDocs;

export async function getCountFromServer(q: Query) {
  const rows = await fetchQuery(q);
  return { data: () => ({ count: rows.length }) };
}

export async function setDoc(ref: DocumentReference, data: any, options?: { merge?: boolean; mergeFields?: string[] }) {
  await commitWrites([{ op: "set", col: ref._col, id: ref.id, data: encode(data), merge: !!(options?.merge || options?.mergeFields) }]);
}

export async function updateDoc(ref: DocumentReference, dataOrField: any, ...moreFieldsAndValues: any[]) {
  let data = dataOrField;
  if (typeof dataOrField === "string" || (dataOrField && typeof dataOrField === "object" && "_name" in dataOrField)) {
    data = { [fieldName(dataOrField)]: moreFieldsAndValues[0] };
    for (let i = 1; i + 1 < moreFieldsAndValues.length; i += 2) data[fieldName(moreFieldsAndValues[i])] = moreFieldsAndValues[i + 1];
  }
  await commitWrites([{ op: "update", col: ref._col, id: ref.id, data: encode(data) }]);
}

export async function deleteDoc(ref: DocumentReference) {
  await commitWrites([{ op: "delete", col: ref._col, id: ref.id }]);
}

export async function addDoc(colRef: CollectionReference, data: any): Promise<DocumentReference> {
  const ref = doc(colRef);
  await commitWrites([{ op: "set", col: ref._col, id: ref.id, data: encode(data) }]);
  return ref;
}

export class WriteBatch {
  private writes: Write[] = [];
  private committed = false;
  set(ref: DocumentReference, data: any, options?: { merge?: boolean; mergeFields?: string[] }) {
    this.writes.push({ op: "set", col: ref._col, id: ref.id, data: encode(data), merge: !!(options?.merge || options?.mergeFields) });
    return this;
  }
  update(ref: DocumentReference, data: any) {
    this.writes.push({ op: "update", col: ref._col, id: ref.id, data: encode(data) });
    return this;
  }
  delete(ref: DocumentReference) {
    this.writes.push({ op: "delete", col: ref._col, id: ref.id });
    return this;
  }
  async commit() {
    if (this.committed) throw new FirestoreError("failed-precondition", "A write batch can no longer be used after commit() has been called.");
    this.committed = true;
    // Keep each request a sensible size; the server applies each chunk atomically.
    for (let i = 0; i < this.writes.length; i += 1500) await commitWrites(this.writes.slice(i, i + 1500));
  }
}
export function writeBatch(_db?: Firestore) { return new WriteBatch(); }

/** Reads go straight to the server; writes are applied together at the end. */
export async function runTransaction<R>(_db: Firestore, fn: (tx: any) => Promise<R>): Promise<R> {
  const batch = new WriteBatch();
  const tx = {
    get: (ref: DocumentReference) => getDoc(ref),
    set: (ref: DocumentReference, d: any, o?: any) => { batch.set(ref, d, o); return tx; },
    update: (ref: DocumentReference, d: any) => { batch.update(ref, d); return tx; },
    delete: (ref: DocumentReference) => { batch.delete(ref); return tx; },
  };
  const result = await fn(tx);
  await batch.commit();
  return result;
}

// ---------------------------------------------------------------------------
// Live listeners: re-run when the server's change feed reports a collection changed
// ---------------------------------------------------------------------------

type Listener = {
  target: DocumentReference | Query;
  col: string;
  next: (snap: any) => void;
  error?: (e: FirestoreError) => void;
  lastKey: string | null;
  lastSnap?: QuerySnapshot;
  failing: boolean;
  running: boolean;
  rerun: boolean;
  active: boolean;
};

const listeners = new Set<Listener>();
let lastSeq = 0;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let authHooked = false;

function noteSeq(seq: number) { if (seq > lastSeq) lastSeq = seq; }

async function runListener(l: Listener) {
  if (!l.active) return;
  if (l.running) { l.rerun = true; return; }
  l.running = true;
  try {
    do {
      l.rerun = false;
      if (l.target instanceof DocumentReference) {
        const data = await fetchDoc(l.target);
        const key = JSON.stringify(data ?? null);
        if (!l.active) return;
        if (key !== l.lastKey || l.failing) {
          l.lastKey = key;
          l.failing = false;
          l.next(new DocumentSnapshot(l.target, data));
        }
      } else {
        const rows = await fetchQuery(l.target);
        const key = JSON.stringify(rows);
        if (!l.active) return;
        if (key !== l.lastKey || l.failing) {
          l.lastKey = key;
          l.failing = false;
          const snap = toQuerySnapshot(l.target, rows, l.lastSnap);
          l.lastSnap = snap;
          l.next(snap);
        }
      }
    } while (l.rerun && l.active);
  } catch (e: any) {
    if (!l.active) return;
    const err = e instanceof FirestoreError ? e : new FirestoreError("unavailable", String(e?.message || e));
    // Not signed in yet: wait quietly, the auth hook re-runs every listener after sign-in.
    if (err.code === "permission-denied" && !authInstance()?.currentUser) return;
    if (!l.failing) {
      l.failing = true;
      try { l.error ? l.error(err) : console.warn("[docstore] listener error:", err.message); } catch (cbErr) { console.warn(cbErr); }
    }
  } finally {
    l.running = false;
  }
}

function refreshCollections(cols: Set<string> | "all") {
  for (const l of listeners) if (cols === "all" || cols.has(l.col)) runListener(l);
}

function schedulePoll() {
  if (pollTimer || listeners.size === 0) return;
  const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
  pollTimer = setTimeout(pollChanges, hidden ? 30000 : 300);
}

async function pollChanges() {
  pollTimer = null;
  if (listeners.size === 0) return;
  try {
    if (await currentUser()) {
      // Long poll: the server answers as soon as something changes, or after 25 s.
      const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
      const r = await call(`/changes?since=${lastSeq}${lastSeq && !hidden ? "&wait=25" : ""}`);
      const failing = [...listeners].some((l) => l.failing);
      if (r.reset || failing) refreshCollections("all");
      else if (r.cols?.length) refreshCollections(new Set(r.cols));
    }
  } catch {
    // Offline: wait a little before trying again; listeners keep their last data.
    await new Promise((r) => setTimeout(r, 5000));
    for (const l of listeners) if (!l.failing && l.error) {
      l.failing = true;
      try { l.error(new FirestoreError("unavailable", "Server unreachable; showing the last loaded data.")); } catch {}
    }
  }
  schedulePoll();
}

function hookAuth() {
  if (authHooked) return;
  const auth = authInstance();
  if (!auth) return;
  authHooked = true;
  let lastUid: string | null | undefined;
  onIdTokenChanged(auth, (u) => {
    const uid = u?.uid ?? null;
    if (uid === lastUid) return;
    lastUid = uid;
    for (const l of listeners) { l.lastKey = null; l.lastSnap = undefined; }
    refreshCollections("all");
  });
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && pollTimer) { clearTimeout(pollTimer); pollTimer = null; pollChanges(); }
    });
  }
  if (typeof window !== "undefined") window.addEventListener("online", () => refreshCollections("all"));
}

export function onSnapshot(target: DocumentReference | Query, ...args: any[]): Unsubscribe {
  let next: (s: any) => void;
  let error: ((e: FirestoreError) => void) | undefined;
  let i = 0;
  if (args[0] && typeof args[0] === "object" && typeof args[0].next !== "function" && typeof args[0].error !== "function") i = 1; // options
  const a = args[i];
  if (a && typeof a === "object") { next = (s) => a.next?.(s); error = a.error?.bind(a); }
  else { next = a; error = args[i + 1]; }

  hookAuth();
  const l: Listener = {
    target,
    col: target._col,
    next,
    error,
    lastKey: null,
    failing: false,
    running: false,
    rerun: false,
    active: true,
  };
  listeners.add(l);
  runListener(l);
  schedulePoll();
  return () => { l.active = false; listeners.delete(l); };
}

// ---------------------------------------------------------------------------
// Store status (used by the one-time transfer screen)
// ---------------------------------------------------------------------------

export async function getStoreStatus(): Promise<any> {
  const r = await fetch(`${API}/status`, { cache: "no-store" });
  if (!r.ok) throw new FirestoreError("unavailable", `Status check failed (${r.status})`);
  return r.json();
}

export async function startFirestoreTransfer(): Promise<any> {
  return call("/migrate", { method: "POST", body: "{}" });
}

export async function downloadBackup(): Promise<Blob> {
  const user = await currentUser();
  if (!user) throw new FirestoreError("permission-denied", "Please sign in.");
  const r = await fetch(`${API}/export`, { headers: { Authorization: `Bearer ${await user.getIdToken()}` } });
  if (!r.ok) throw new FirestoreError("unavailable", `Backup failed (${r.status})`);
  return r.blob();
}
