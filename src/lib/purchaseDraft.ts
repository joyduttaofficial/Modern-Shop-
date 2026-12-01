import type { PurchaseItem, PurchasePdfAttachment } from "@/src/types";

const DRAFT_DB_NAME = "modern_pos_purchase_drafts";
const DRAFT_DB_VERSION = 1;
const DRAFT_STORE_NAME = "drafts";
const META_KEY_PREFIX = "mcs_purchase_draft_meta_";

export interface PurchaseFormDraft {
  userId: string;
  ownerMode: "new" | "list" | "payDue";
  viewState: "list" | "form";
  subMenu: "purchases" | "returns" | "payDue";
  supplierId: string;
  date: string;
  refNo: string;
  totalAmount: string;
  paidAmount: string;
  writtenReturn: string;
  paymentMethod: string;
  notes: string;
  exchangeRate: string;
  inrTotalAmount: string;
  inrPaidAmount: string;
  isItemsExpanded: boolean;
  purchaseItems: PurchaseItem[];
  invoicePhotos: string[];
  invoicePdfs: PurchasePdfAttachment[];
  adjustType: "due" | "refund";
  payDueAmount: string;
  payLessAmount: string;
  payReceiptPhotos: string[];
  updatedAt: number;
}

export interface PurchaseDraftMeta {
  hasDraft: boolean;
  ownerMode: "new" | "list" | "payDue";
  viewState: "list" | "form";
  subMenu: "purchases" | "returns" | "payDue";
  updatedAt: number;
}

function getDraftKey(userId: string): string {
  return `purchase_draft_${userId || "anon"}`;
}

function getMetaStorageKey(userId: string): string {
  return `${META_KEY_PREFIX}${userId || "anon"}`;
}

let draftDbPromise: Promise<IDBDatabase> | null = null;

function openDraftDb(): Promise<IDBDatabase> {
  if (typeof window === "undefined" || !window.indexedDB) {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  if (!draftDbPromise) {
    draftDbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DRAFT_DB_NAME, DRAFT_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DRAFT_STORE_NAME)) {
          db.createObjectStore(DRAFT_STORE_NAME, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        draftDbPromise = null;
        reject(req.error);
      };
    });
  }
  return draftDbPromise;
}

export function hasMeaningfulPurchaseDraft(draft: Partial<PurchaseFormDraft> | null | undefined): boolean {
  if (!draft || draft.viewState !== "form") return false;
  if ((draft.invoicePhotos?.length || 0) > 0) return true;
  if ((draft.invoicePdfs?.length || 0) > 0) return true;
  if ((draft.payReceiptPhotos?.length || 0) > 0) return true;
  if ((draft.supplierId || "").trim() !== "") return true;
  if ((draft.totalAmount || "").trim() !== "") return true;
  if ((draft.paidAmount || "").trim() !== "") return true;
  if ((draft.writtenReturn || "").trim() !== "") return true;
  if ((draft.notes || "").trim() !== "") return true;
  if ((draft.payDueAmount || "").trim() !== "") return true;
  if ((draft.payLessAmount || "").trim() !== "") return true;
  if ((draft.inrTotalAmount || "").trim() !== "") return true;
  if (
    Array.isArray(draft.purchaseItems) &&
    draft.purchaseItems.some(
      (it) =>
        (it.productName || "").trim() !== "" ||
        Number(it.unitPrice || 0) > 0 ||
        Number(it.sellingPrice || 0) > 0
    )
  ) {
    return true;
  }
  return false;
}

export function readPurchaseDraftMeta(userId: string): PurchaseDraftMeta | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(getMetaStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PurchaseDraftMeta;
    if (!parsed?.hasDraft) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function savePurchaseDraft(userId: string, draft: PurchaseFormDraft): Promise<void> {
  if (!userId) return;
  const meaningful = hasMeaningfulPurchaseDraft(draft);
  if (!meaningful) {
    await clearPurchaseDraft(userId);
    return;
  }

  try {
    localStorage.setItem(
      getMetaStorageKey(userId),
      JSON.stringify({
        hasDraft: true,
        ownerMode: draft.ownerMode,
        viewState: draft.viewState,
        subMenu: draft.subMenu,
        updatedAt: draft.updatedAt,
      } satisfies PurchaseDraftMeta)
    );
  } catch {
    // Ignore localStorage quota issues
  }

  try {
    const db = await openDraftDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE_NAME, "readwrite");
      tx.objectStore(DRAFT_STORE_NAME).put({
        key: getDraftKey(userId),
        ...draft,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn("Could not persist purchase draft to IndexedDB:", err);
  }
}

export async function loadPurchaseDraft(userId: string): Promise<PurchaseFormDraft | null> {
  if (!userId) return null;
  try {
    const db = await openDraftDb();
    const record = await new Promise<any>((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE_NAME, "readonly");
      const req = tx.objectStore(DRAFT_STORE_NAME).get(getDraftKey(userId));
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (!record) return null;
    if (!hasMeaningfulPurchaseDraft(record)) {
      await clearPurchaseDraft(userId);
      return null;
    }
    return record as PurchaseFormDraft;
  } catch (err) {
    console.warn("Could not load purchase draft from IndexedDB:", err);
    return null;
  }
}

export async function clearPurchaseDraft(userId: string): Promise<void> {
  if (!userId) return;
  try {
    localStorage.removeItem(getMetaStorageKey(userId));
  } catch {}
  try {
    const db = await openDraftDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(DRAFT_STORE_NAME, "readwrite");
      tx.objectStore(DRAFT_STORE_NAME).delete(getDraftKey(userId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}
