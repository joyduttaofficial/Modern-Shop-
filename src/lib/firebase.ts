import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { 
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  updateDoc as firestoreUpdateDoc, 
  type Firestore,
  type DocumentReference 
} from "firebase/firestore";
import firebaseConfig from "@/firebase-applet-config.json";

// Initialize standard Firebase client
export const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
export const auth = getAuth(app);

const projectId = (firebaseConfig as { projectId?: string })?.projectId || "";
const databaseId = firebaseConfig.firestoreDatabaseId || "(default)";

function createFirestoreInstance(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      databaseId
    );
  } catch {
    // Fallback if Firestore was already initialized (e.g., HMR) or IndexedDB persistence is unavailable
    return getFirestore(app, databaseId);
  }
}

export const db = createFirestoreInstance();

export const FIRESTORE_QUOTA_EXCEEDED_EVENT = "firestore-quota-exceeded";
export const FIRESTORE_UPGRADE_URL = projectId
  ? `https://console.firebase.google.com/project/${encodeURIComponent(projectId)}/firestore/databases/${encodeURIComponent(databaseId)}/data?openUpgradeDialog=true`
  : "https://console.firebase.google.com/";
export const FIRESTORE_PRICING_URL = "https://firebase.google.com/pricing#cloud-firestore";

export function isQuotaExceededError(error: unknown): boolean {
  if (!error) return false;
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as any).code).toLowerCase() : "";
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === "resource-exhausted" ||
    message.includes("resource-exhausted") ||
    message.includes("quota limit exceeded") ||
    message.includes("quota exceeded") ||
    message.includes("free daily read units")
  );
}

export function isPermissionDeniedError(error: unknown): boolean {
  if (!error) return false;
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as any).code).toLowerCase() : "";
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    code === "permission-denied" ||
    message.includes("permission-denied") ||
    message.includes("missing or insufficient permissions")
  );
}

export function isTransientFirestoreError(error: unknown): boolean {
  if (!error) return false;
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as any).code).toLowerCase() : "";
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    isQuotaExceededError(error) ||
    code === "unavailable" ||
    code === "aborted" ||
    code === "deadline-exceeded" ||
    message.includes("unavailable") ||
    message.includes("client is offline") ||
    message.includes("could not reach")
  );
}

let lastQuotaEventAt = 0;

export function notifyFirestoreQuotaIfNeeded(error: unknown): boolean {
  if (!isQuotaExceededError(error)) return false;
  const now = Date.now();
  if (typeof window !== "undefined" && now - lastQuotaEventAt > 2000) {
    lastQuotaEventAt = now;
    window.dispatchEvent(
      new CustomEvent(FIRESTORE_QUOTA_EXCEEDED_EVENT, {
        detail: {
          message: error instanceof Error ? error.message : String(error),
          upgradeUrl: FIRESTORE_UPGRADE_URL,
          pricingUrl: FIRESTORE_PRICING_URL,
          timestamp: now,
        },
      })
    );
  }
  return true;
}

export { firebaseConfig };
export * from "firebase/app";
export * from "firebase/auth";
export {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  addDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  writeBatch,
  increment,
  serverTimestamp,
  type Firestore,
  type Firestore as FirestoreMock,
  type DocumentReference
} from "firebase/firestore";

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function buildFirestoreErrorInfo(error: unknown, operationType: OperationType, path: string | null): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo: auth?.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  notifyFirestoreQuotaIfNeeded(error);
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Safe error handler for Firestore `onSnapshot` listeners.
 * Prevents uncaught exceptions inside snapshot callbacks when daily read quota is exceeded
 * or the client is temporarily offline, while still surfacing permission errors loudly.
 */
export function handleSnapshotError(error: unknown, operationType: OperationType, path: string | null) {
  if (notifyFirestoreQuotaIfNeeded(error) || isTransientFirestoreError(error)) {
    const errInfo = buildFirestoreErrorInfo(error, operationType, path);
    console.warn(`Firestore snapshot fallback (${operationType} ${path || ""}):`, errInfo.error);
    return;
  }
  if (isPermissionDeniedError(error)) {
    handleFirestoreError(error, operationType, path);
    return;
  }
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.warn(`Firestore snapshot error (${operationType} ${path || ""}):`, errInfo.error);
}

/**
 * Recursively strips out undefined values from Firestore payloads (including nested objects and arrays)
 * to prevent runtime errors when saving itemized purchases or attachments.
 */
function cleanValueRecursive(val: any): any {
  if (val === undefined) return undefined;
  if (val === null || typeof val !== "object") return val;
  if (val instanceof Date) return val;
  if (Array.isArray(val)) {
    return val
      .map((item) => cleanValueRecursive(item))
      .filter((item) => item !== undefined);
  }
  const proto = Object.getPrototypeOf(val);
  if (proto !== Object.prototype && proto !== null) {
    return val;
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(val)) {
    const cleaned = cleanValueRecursive(v);
    if (cleaned !== undefined) {
      out[k] = cleaned;
    }
  }
  return out;
}

export function cleanFirestoreData<T extends Record<string, any>>(data: T): Record<string, any> {
  return cleanValueRecursive(data) || {};
}

/**
 * Safe updateDoc wrapper that cleans undefined values before writing to Firestore
 */
export async function updateDoc(reference: DocumentReference, data: any): Promise<void> {
  const cleanData = cleanFirestoreData(data);
  return firestoreUpdateDoc(reference, cleanData);
}
