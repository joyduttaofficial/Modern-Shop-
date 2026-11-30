import {
  collection,
  doc,
  getDocs,
  query,
  where,
  writeBatch,
} from "firebase/firestore";
import { db, OperationType, handleFirestoreError } from "@/src/lib/firebase";
import type { PurchaseAttachmentRef, PurchaseModel, PurchasePdfAttachment } from "@/src/types";

// Keep every chunk comfortably under Firestore's 1 MiB (1,048,576 byte) doc limit
const ATTACHMENT_CHUNK_SIZE = 600_000;

interface StoredAttachmentChunkDoc {
  id: string;
  purchaseId: string;
  attachmentId: string;
  kind: "photo" | "pdf";
  name: string;
  mimeType: string;
  sizeBytes: number;
  orderIndex: number;
  chunkIndex: number;
  totalChunks: number;
  data: string;
  createdAt: string;
}

function splitIntoChunks(str: string, chunkSize = ATTACHMENT_CHUNK_SIZE): string[] {
  if (!str) return [""];
  const chunks: string[] = [];
  for (let i = 0; i < str.length; i += chunkSize) {
    chunks.push(str.slice(i, i + chunkSize));
  }
  return chunks;
}

export function estimateDataUrlBytes(dataUrl: string): number {
  if (!dataUrl) return 0;
  const commaIdx = dataUrl.indexOf(",");
  const payload = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return Math.floor(payload.length * 0.75);
}

/**
 * Extracts any legacy inline photos stored directly on the Purchase document.
 */
export function getLegacyInlinePhotos(p: Partial<PurchaseModel> | null | undefined): string[] {
  if (!p) return [];
  const list: string[] = [];
  if (Array.isArray(p.invoicePhotos)) {
    p.invoicePhotos.forEach((src) => {
      if (src && !list.includes(src)) list.push(src);
    });
  }
  if (p.invoicePhoto && !list.includes(p.invoicePhoto)) {
    list.unshift(p.invoicePhoto);
  }
  return list;
}

/**
 * Extracts any legacy inline PDFs stored directly on the Purchase document.
 */
export function getLegacyInlinePdfs(
  p: Partial<PurchaseModel> | null | undefined
): PurchasePdfAttachment[] {
  if (!p) return [];
  const list: PurchasePdfAttachment[] = [];
  if (Array.isArray(p.invoicePdfs)) {
    p.invoicePdfs.forEach((pdf, idx) => {
      if (pdf?.dataUrl) {
        list.push({
          id: pdf.id || `inline-pdf-${idx}`,
          name: pdf.name || `invoice_${idx + 1}.pdf`,
          dataUrl: pdf.dataUrl,
          sizeBytes: pdf.sizeBytes || estimateDataUrlBytes(pdf.dataUrl),
        });
      }
    });
  }
  if (p.invoicePdf && !list.some((item) => item.dataUrl === p.invoicePdf)) {
    list.unshift({
      id: "legacy-inline-pdf",
      name: p.invoicePdfName || "invoice.pdf",
      dataUrl: p.invoicePdf,
      sizeBytes: estimateDataUrlBytes(p.invoicePdf),
    });
  }
  return list;
}

/**
 * Commits batched attachment writes in groups of <= 25 operations to stay well below
 * Firestore's 500-op batch limit and payload limits.
 */
async function commitChunkedDocs(
  docsToWrite: Array<{ docId: string; payload: Omit<StoredAttachmentChunkDoc, "id"> }>
): Promise<void> {
  const BATCH_SIZE = 15;
  for (let i = 0; i < docsToWrite.length; i += BATCH_SIZE) {
    const batch = writeBatch(db);
    const slice = docsToWrite.slice(i, i + BATCH_SIZE);
    for (const item of slice) {
      batch.set(doc(db, "purchaseAttachments", item.docId), item.payload);
    }
    await batch.commit();
  }
}

/**
 * Saves HD photos (10+ / up to 20) and multiple PDFs (5+ / up to 10) safely into
 * the `purchaseAttachments` Firestore collection with automatic chunking.
 */
export async function savePurchaseAttachments(
  purchaseId: string,
  photos: string[],
  pdfs: PurchasePdfAttachment[]
): Promise<{
  attachmentRefs: PurchaseAttachmentRef[];
  hdPhotoCount: number;
  pdfCount: number;
}> {
  const createdAt = new Date().toISOString();
  const refs: PurchaseAttachmentRef[] = [];
  const docsToWrite: Array<{ docId: string; payload: Omit<StoredAttachmentChunkDoc, "id"> }> = [];

  photos.forEach((src, idx) => {
    if (!src) return;
    const attachmentId = `photo_${idx}_${Date.now().toString(36)}`;
    const chunks = splitIntoChunks(src);
    const sizeBytes = estimateDataUrlBytes(src);
    refs.push({
      id: attachmentId,
      kind: "photo",
      name: `Invoice Photo #${idx + 1}`,
      sizeBytes,
      mimeType: "image/jpeg",
      chunkCount: chunks.length,
      orderIndex: idx,
    });
    chunks.forEach((chunkData, chunkIndex) => {
      const docId = `${purchaseId}__${attachmentId}__${chunkIndex}`;
      docsToWrite.push({
        docId,
        payload: {
          purchaseId,
          attachmentId,
          kind: "photo",
          name: `Invoice Photo #${idx + 1}`,
          mimeType: "image/jpeg",
          sizeBytes,
          orderIndex: idx,
          chunkIndex,
          totalChunks: chunks.length,
          data: chunkData,
          createdAt,
        },
      });
    });
  });

  pdfs.forEach((pdf, idx) => {
    if (!pdf?.dataUrl) return;
    const attachmentId = pdf.id || `pdf_${idx}_${Date.now().toString(36)}`;
    const safeName = pdf.name || `invoice_${idx + 1}.pdf`;
    const chunks = splitIntoChunks(pdf.dataUrl);
    const sizeBytes = pdf.sizeBytes || estimateDataUrlBytes(pdf.dataUrl);
    refs.push({
      id: attachmentId,
      kind: "pdf",
      name: safeName,
      sizeBytes,
      mimeType: "application/pdf",
      chunkCount: chunks.length,
      orderIndex: idx,
    });
    chunks.forEach((chunkData, chunkIndex) => {
      const docId = `${purchaseId}__${attachmentId}__${chunkIndex}`;
      docsToWrite.push({
        docId,
        payload: {
          purchaseId,
          attachmentId,
          kind: "pdf",
          name: safeName,
          mimeType: "application/pdf",
          sizeBytes,
          orderIndex: idx,
          chunkIndex,
          totalChunks: chunks.length,
          data: chunkData,
          createdAt,
        },
      });
    });
  });

  try {
    if (docsToWrite.length > 0) {
      await commitChunkedDocs(docsToWrite);
    }
    return {
      attachmentRefs: refs,
      hdPhotoCount: photos.filter(Boolean).length,
      pdfCount: pdfs.filter((p) => Boolean(p?.dataUrl)).length,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, "purchaseAttachments");
    throw err;
  }
}

/**
 * Deletes all `purchaseAttachments` docs belonging to a purchaseId.
 */
export async function deletePurchaseAttachments(purchaseId: string): Promise<void> {
  if (!purchaseId) return;
  try {
    const q = query(
      collection(db, "purchaseAttachments"),
      where("purchaseId", "==", purchaseId)
    );
    const snap = await getDocs(q);
    if (snap.empty) return;
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 200) {
      const batch = writeBatch(db);
      docs.slice(i, i + 200).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  } catch (err) {
    console.warn("Could not delete purchaseAttachments for purchase:", purchaseId, err);
  }
}

/**
 * Replaces all attachments for an existing purchase and returns updated metadata counts.
 */
export async function syncPurchaseAttachments(
  purchaseId: string,
  photos: string[],
  pdfs: PurchasePdfAttachment[]
): Promise<{
  attachmentRefs: PurchaseAttachmentRef[];
  hdPhotoCount: number;
  pdfCount: number;
}> {
  await deletePurchaseAttachments(purchaseId);
  return savePurchaseAttachments(purchaseId, photos, pdfs);
}

/**
 * Loads and reassembles all HD photos and multi-PDF files for a Purchase record,
 * merging seamlessly with any legacy inline fields on the purchase document.
 */
export async function loadPurchaseAttachments(
  purchase: PurchaseModel | null | undefined
): Promise<{ photos: string[]; pdfs: PurchasePdfAttachment[] }> {
  const inlinePhotos = getLegacyInlinePhotos(purchase);
  const inlinePdfs = getLegacyInlinePdfs(purchase);

  if (!purchase?.id) {
    return { photos: inlinePhotos, pdfs: inlinePdfs };
  }

  try {
    const q = query(
      collection(db, "purchaseAttachments"),
      where("purchaseId", "==", purchase.id)
    );
    const snap = await getDocs(q);

    if (snap.empty) {
      return { photos: inlinePhotos, pdfs: inlinePdfs };
    }

    const grouped = new Map<string, StoredAttachmentChunkDoc[]>();
    snap.docs.forEach((d) => {
      const data = d.data() as Omit<StoredAttachmentChunkDoc, "id">;
      const key = data.attachmentId || d.id;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push({ id: d.id, ...data });
    });

    const assembledPhotos: Array<{ orderIndex: number; dataUrl: string }> = [];
    const assembledPdfs: Array<{ orderIndex: number; item: PurchasePdfAttachment }> = [];

    grouped.forEach((chunks, attId) => {
      chunks.sort((a, b) => (a.chunkIndex || 0) - (b.chunkIndex || 0));
      const first = chunks[0];
      const fullDataUrl = chunks.map((c) => c.data || "").join("");
      if (!fullDataUrl) return;

      if (first.kind === "pdf") {
        assembledPdfs.push({
          orderIndex: first.orderIndex ?? 0,
          item: {
            id: attId,
            name: first.name || "invoice.pdf",
            dataUrl: fullDataUrl,
            sizeBytes: first.sizeBytes || estimateDataUrlBytes(fullDataUrl),
          },
        });
      } else {
        assembledPhotos.push({
          orderIndex: first.orderIndex ?? 0,
          dataUrl: fullDataUrl,
        });
      }
    });

    assembledPhotos.sort((a, b) => a.orderIndex - b.orderIndex);
    assembledPdfs.sort((a, b) => a.orderIndex - b.orderIndex);

    const mergedPhotos = [...assembledPhotos.map((p) => p.dataUrl)];
    inlinePhotos.forEach((src) => {
      if (src && !mergedPhotos.includes(src)) mergedPhotos.push(src);
    });

    const mergedPdfs = [...assembledPdfs.map((p) => p.item)];
    inlinePdfs.forEach((pdf) => {
      if (pdf.dataUrl && !mergedPdfs.some((existing) => existing.dataUrl === pdf.dataUrl)) {
        mergedPdfs.push(pdf);
      }
    });

    return { photos: mergedPhotos, pdfs: mergedPdfs };
  } catch (err) {
    console.warn("Could not load purchaseAttachments for purchase:", purchase.id, err);
    return { photos: inlinePhotos, pdfs: inlinePdfs };
  }
}
