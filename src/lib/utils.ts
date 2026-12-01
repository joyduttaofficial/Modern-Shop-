import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { PurchaseModel, SupplierTransaction, Supplier } from "../types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function computeDynamicPurchases(
  purchases: PurchaseModel[] = [],
  supplierTransactions: SupplierTransaction[] = [],
  suppliers: Supplier[] = []
): PurchaseModel[] {
  if (!purchases || purchases.length === 0) {
    return [];
  }

  // Map to hold payments and returns for each supplier
  const supplierPaymentsMap = new Map<string, number>();
  const supplierReturnsMap = new Map<string, number>();

  supplierTransactions.forEach((tx) => {
    if (tx.type === "payment") {
      const current = supplierPaymentsMap.get(tx.supplierId) || 0;
      const lessVal = (tx as any).lessAmount || 0;
      supplierPaymentsMap.set(tx.supplierId, current + (tx.totalAmount || 0) + lessVal);
    } else if (tx.type === "return") {
      const isAutoCompanion = tx.refNo?.startsWith("RET-PUR-") || tx.notes?.includes("Auto adjustment on purchase");
      const isDueAdjusted = tx.notes?.includes("Automatically adjusted from due") || tx.paymentMethod === "Due Adjusted";
      if (!isAutoCompanion && isDueAdjusted) {
        const current = supplierReturnsMap.get(tx.supplierId) || 0;
        supplierReturnsMap.set(tx.supplierId, current + (tx.totalAmount || 0));
      }
    }
  });

  // Group purchases by supplier to process each supplier's account independently
  const purchasesBySupplier = new Map<string, PurchaseModel[]>();
  purchases.forEach((p, idx) => {
    const key = p.supplierId || "unknown";
    if (!purchasesBySupplier.has(key)) {
      purchasesBySupplier.set(key, []);
    }
    purchasesBySupplier.get(key)!.push({ ...p, _tempIdx: idx } as any);
  });

  const updatedPurchasesMap = new Map<string | number, PurchaseModel>();

  purchasesBySupplier.forEach((pList, supplierId) => {
    // Sort oldest first (FIFO billing)
    pList.sort((a, b) => {
      const dateDiff = new Date(a.date).getTime() - new Date(b.date).getTime();
      if (dateDiff !== 0) return dateDiff;
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeA - timeB;
    });

    const supplier = suppliers.find((s) => s.id === supplierId);
    let opBal = supplier?.openingBalance || 0;

    const payPool = supplierPaymentsMap.get(supplierId) || 0;
    const retPool = supplierReturnsMap.get(supplierId) || 0;
    let totalPool = payPool + retPool;

    // Deduct the pool to clear supplier's opening balance first (if any)
    if (opBal > 0) {
      if (totalPool >= opBal) {
        totalPool -= opBal;
        opBal = 0;
      } else {
        opBal -= totalPool;
        totalPool = 0;
      }
    }

    // Now distribute remaining payment pool across purchases chronologically (FIFO)
    pList.forEach((p) => {
      // If we have general payments left, apply them to reduce purchase due amount
      if (totalPool > 0) {
        const origDue = p.dueAmount || 0;
        if (totalPool >= origDue) {
          totalPool -= origDue;
          p.paidAmount = Math.min(p.totalAmount, (p.paidAmount || 0) + origDue);
          p.dueAmount = 0;
        } else {
          p.paidAmount = Math.min(p.totalAmount, (p.paidAmount || 0) + totalPool);
          p.dueAmount = Math.max(0, origDue - totalPool);
          totalPool = 0;
        }
      }
      const mapKey = p.id || (p as any)._tempIdx;
      updatedPurchasesMap.set(mapKey, p);
    });
  });

  // Re-map the original purchases back to retain their original presentation order
  return purchases.map((originalPurchase, idx) => {
    const key = originalPurchase.id || idx;
    if (updatedPurchasesMap.has(key)) {
      return updatedPurchasesMap.get(key)!;
    }
    return originalPurchase;
  });
}


const NUMBN = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

export function formatNumberDirect(num: number | string): string {
  if (num === undefined || num === null) return "";
  const str = String(num);
  const isBn = typeof window !== "undefined" && localStorage.getItem("selected_language") === "bn";
  if (!isBn) return str;
  return str.replace(/[0-9]/g, (digit) => NUMBN[parseInt(digit, 10)]);
}

export function formatCurrency(amount: number) {
  const value = typeof amount === "number" && !isNaN(amount) ? amount : 0;
  const isBn = typeof window !== "undefined" && localStorage.getItem("selected_language") === "bn";
  
  const formattedEn = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);

  if (isBn) {
    return "৳" + formatNumberDirect(formattedEn);
  }
  return "৳" + formattedEn;
}

export function compressImage(
  file: File,
  maxWidth = 1000,
  maxHeight = 1000,
  quality = 0.75
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
      return;
    }

    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = (err) => {
        // Fallback to raw dataURL if image load fails
        resolve(e.target?.result as string);
      };
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        if (height > maxHeight) {
          width = Math.round((width * maxHeight) / height);
          height = maxHeight;
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(e.target?.result as string);
          return;
        }

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const compressedBase64 = canvas.toDataURL("image/jpeg", quality);
        resolve(compressedBase64);
      };
      img.src = e.target?.result as string;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Compresses & normalizes shop brand logos cleanly while preserving transparency
 * for crisp PNG/SVG logos and guaranteeing the output stays safely under Firestore's 1 MiB limit.
 */
export function compressLogoImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("Please upload a valid image file (PNG, JPG, WEBP, SVG)."));
      return;
    }

    if (file.type === "image/svg+xml") {
      if (file.size > 450 * 1024) {
        reject(new Error("SVG logo file must be under 450 KB."));
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => resolve((reader.result as string) || "");
      reader.onerror = () => reject(new Error("Failed to read SVG logo file."));
      reader.readAsDataURL(file);
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.onload = (e) => {
      const rawDataUrl = e.target?.result as string;
      const img = new Image();
      img.onerror = () => resolve(rawDataUrl);
      img.onload = () => {
        const maxDim = 420;
        let width = img.naturalWidth || img.width || maxDim;
        let height = img.naturalHeight || img.height || maxDim;

        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.max(1, Math.round((height * maxDim) / width));
            width = maxDim;
          } else {
            width = Math.max(1, Math.round((width * maxDim) / height));
            height = maxDim;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const isAlphaFormat = file.type === "image/png" || file.type === "image/webp";
        if (isAlphaFormat) {
          const pngUrl = canvas.toDataURL("image/png");
          if (pngUrl.length <= 320 * 1024) {
            resolve(pngUrl);
            return;
          }
        }

        // Fill crisp white backing so JPEG fallback never turns transparency black
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let jpegUrl = canvas.toDataURL("image/jpeg", 0.88);
        if (jpegUrl.length > 350 * 1024) {
          jpegUrl = canvas.toDataURL("image/jpeg", 0.72);
        }
        if (jpegUrl.length > 350 * 1024) {
          jpegUrl = canvas.toDataURL("image/jpeg", 0.56);
        }
        resolve(jpegUrl);
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Compresses multiple receipt/deposit slip photos safely so the combined
 * base64 array stays well beneath Firestore's 1 MiB document size limit.
 */
export async function compressReceiptImages(
  files: File[],
  existingPhotos: string[] = [],
  maxPhotos = 6,
  maxTotalBytes = 720 * 1024
): Promise<{ photos: string[]; addedCount: number; skippedReason?: string }> {
  const result = [...existingPhotos];
  let currentBytes = result.reduce((sum, p) => sum + p.length, 0);
  let addedCount = 0;
  let skippedReason: string | undefined;

  for (const file of files) {
    if (result.length >= maxPhotos) {
      skippedReason = `সর্বোচ্চ ${maxPhotos} টি স্লিপ ছবি যোগ করা যাবে।`;
      break;
    }

    const isImageFile =
      file.type.startsWith("image/") ||
      /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name || "");
    if (!isImageFile) {
      skippedReason = "শুধুমাত্র ছবি ফাইল (JPG/PNG/WebP) আপলোড করুন।";
      continue;
    }

    let compressed = await compressImage(file, 960, 960, 0.68);
    if (currentBytes + compressed.length > maxTotalBytes) {
      compressed = await compressImage(file, 720, 720, 0.5);
    }

    if (currentBytes + compressed.length > maxTotalBytes) {
      skippedReason = "সার্ভারের সীমার কারণে আরও ছবি যোগ করা যাচ্ছে না। প্রয়োজনে ছোট বা কম ছবি দিন।";
      break;
    }

    result.push(compressed);
    currentBytes += compressed.length;
    addedCount += 1;
  }

  return { photos: result, addedCount, skippedReason };
}

function readBlobAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("ছবিটি পড়তে সমস্যা হয়েছে।"));
    reader.onload = () => resolve((reader.result as string) || "");
    reader.readAsDataURL(file);
  });
}

/**
 * Compresses an invoice image in crisp HD quality (up to 1920px) using zero-copy object URLs
 * so high-megapixel mobile photos don't exhaust browser memory or reload the tab.
 */
export function compressHdImage(
  file: File,
  maxDimension = 1920,
  maxBytes = 680 * 1024
): Promise<string> {
  return new Promise((resolve, reject) => {
    const isImageFile =
      file.type.startsWith("image/") ||
      /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name || "");
    if (!isImageFile) {
      reject(new Error("শুধুমাত্র ছবি ফাইল (JPG/PNG/WebP) আপলোড করুন।"));
      return;
    }

    const canUseObjectUrl = typeof URL !== "undefined" && typeof URL.createObjectURL === "function";
    if (!canUseObjectUrl) {
      readBlobAsDataUrl(file).then(resolve).catch(reject);
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    const cleanup = () => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {}
    };

    img.onerror = async () => {
      cleanup();
      try {
        const fallback = await readBlobAsDataUrl(file);
        resolve(fallback);
      } catch (err) {
        reject(err);
      }
    };

    img.onload = () => {
      try {
        const origW = img.naturalWidth || img.width || maxDimension;
        const origH = img.naturalHeight || img.height || maxDimension;

        const encodeAt = (dimLimit: number, quality: number): string => {
          let w = origW;
          let h = origH;
          if (w > dimLimit || h > dimLimit) {
            if (w >= h) {
              h = Math.max(1, Math.round((h * dimLimit) / w));
              w = dimLimit;
            } else {
              w = Math.max(1, Math.round((w * dimLimit) / h));
              h = dimLimit;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) return "";
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL("image/jpeg", quality);
          canvas.width = 0;
          canvas.height = 0;
          return dataUrl;
        };

        const attempts: Array<[number, number]> = [
          [maxDimension, 0.9],
          [maxDimension, 0.84],
          [1600, 0.82],
          [1440, 0.76],
          [1200, 0.72],
        ];
        let best = "";
        for (const [dim, q] of attempts) {
          best = encodeAt(dim, q);
          if (best && best.length <= maxBytes) {
            cleanup();
            resolve(best);
            return;
          }
        }
        cleanup();
        if (best) {
          resolve(best);
        } else {
          readBlobAsDataUrl(file).then(resolve).catch(reject);
        }
      } catch {
        cleanup();
        readBlobAsDataUrl(file).then(resolve).catch(reject);
      }
    };

    img.src = objectUrl;
  });
}

/**
 * Processes multiple HD invoice photos (supports 10+ / up to 20 HD photos per purchase)
 * since each photo is persisted in its own document in `purchaseAttachments`.
 */
export async function compressHdPurchaseImages(
  files: File[],
  existingPhotos: string[] = [],
  maxPhotos = 20
): Promise<{ photos: string[]; addedCount: number; skippedReason?: string }> {
  const result = [...existingPhotos];
  let addedCount = 0;
  let skippedReason: string | undefined;

  for (const file of files) {
    if (result.length >= maxPhotos) {
      skippedReason = `সর্বোচ্চ ${maxPhotos} টি HD ছবি যোগ করা যাবে।`;
      break;
    }

    const isImageFile =
      file.type.startsWith("image/") ||
      /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name || "");
    if (!isImageFile) {
      skippedReason = "শুধুমাত্র ছবি ফাইল (JPG/PNG/WebP) আপলোড করুন।";
      continue;
    }

    const hdBase64 = await compressHdImage(file, 1920, 680 * 1024);
    result.push(hdBase64);
    addedCount += 1;

    // Yield briefly between files to keep mobile UI & memory healthy
    if (files.length > 1) {
      await new Promise((r) => setTimeout(r, 15));
    }
  }

  return { photos: result, addedCount, skippedReason };
}

/**
 * Sorts suppliers naturally and number-wise from 1st to last (e.g. BD001, BD002, BD003 ... IND001, IND002 ...)
 */
export function sortSuppliersByCode(suppliersList: Supplier[]): Supplier[] {
  if (!suppliersList || suppliersList.length === 0) return [];
  return [...suppliersList].sort((a, b) => {
    const codeA = (a.code || "").trim();
    const codeB = (b.code || "").trim();

    // Extract alphabet prefix and number, e.g. BD001 -> prefix: "BD", num: 1
    const matchA = codeA.match(/^([a-zA-Z]+)\s*(\d+)$/);
    const matchB = codeB.match(/^([a-zA-Z]+)\s*(\d+)$/);

    if (matchA && matchB) {
      const prefixCmp = matchA[1].toUpperCase().localeCompare(matchB[1].toUpperCase());
      if (prefixCmp !== 0) {
        return prefixCmp;
      }
      const numA = parseInt(matchA[2], 10);
      const numB = parseInt(matchB[2], 10);
      if (numA !== numB) {
        return numA - numB;
      }
    }

    if (codeA && codeB) {
      const cmp = codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: "base" });
      if (cmp !== 0) return cmp;
    } else if (codeA) {
      return -1;
    } else if (codeB) {
      return 1;
    }

    return (a.name || "").localeCompare(b.name || "");
  });
}

export const DATA_START_YEAR = 2026;
export type MonthFilterValue = "all" | number;

export function getDefaultFilterYear(): number {
  return Math.max(DATA_START_YEAR, new Date().getFullYear());
}

/**
 * Extracts local calendar { year, month (1..12) } safely from "YYYY-MM-DD", ISO timestamp strings,
 * Date instances, or Firestore Timestamp objects.
 */
export function getRecordYearMonth(val?: any): { year: number; month: number } | null {
  if (!val) return null;

  if (typeof val === "string") {
    const trimmed = val.trim();
    const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      const y = parseInt(dateOnlyMatch[1], 10);
      const m = parseInt(dateOnlyMatch[2], 10);
      if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12) {
        return { year: y, month: m };
      }
    }

    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      return { year: parsed.getFullYear(), month: parsed.getMonth() + 1 };
    }

    const prefixMatch = trimmed.match(/^(\d{4})-(\d{2})/);
    if (prefixMatch) {
      const y = parseInt(prefixMatch[1], 10);
      const m = parseInt(prefixMatch[2], 10);
      if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12) {
        return { year: y, month: m };
      }
    }
    return null;
  }

  if (val instanceof Date && !isNaN(val.getTime())) {
    return { year: val.getFullYear(), month: val.getMonth() + 1 };
  }

  if (typeof val === "object") {
    if (typeof val.toDate === "function") {
      const d = val.toDate();
      if (d instanceof Date && !isNaN(d.getTime())) {
        return { year: d.getFullYear(), month: d.getMonth() + 1 };
      }
    }
    if (typeof val.seconds === "number") {
      const d = new Date(val.seconds * 1000);
      if (!isNaN(d.getTime())) {
        return { year: d.getFullYear(), month: d.getMonth() + 1 };
      }
    }
  }

  return null;
}

export function matchesYearMonth(val: any, year: number, month: MonthFilterValue): boolean {
  const ym = getRecordYearMonth(val);
  if (!ym) return false;
  if (ym.year !== year) return false;
  if (month !== "all" && ym.month !== month) return false;
  return true;
}

export function getAvailableYears(dates: any[] = [], startYear = DATA_START_YEAR): number[] {
  const years = new Set<number>();
  const minEnd = Math.max(getDefaultFilterYear() + 4, 2030);
  for (let y = startYear; y <= minEnd; y++) {
    years.add(y);
  }
  dates.forEach((d) => {
    const ym = getRecordYearMonth(d);
    if (ym && ym.year >= startYear) {
      years.add(ym.year);
    }
  });
  return Array.from(years).sort((a, b) => a - b);
}

/**
 * Returns timezone-padded YYYY-MM-DD / \uffff string bounds for single-field Firestore
 * `where("date", ">=", startStr)` and `where("date", "<=", endStr)` queries without requiring composite indexes.
 */
export function getYearMonthFirestoreRange(
  year: number,
  month: MonthFilterValue = "all"
): { startStr: string; endStr: string } {
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const fmt = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

  if (month === "all") {
    return {
      startStr: `${year - 1}-12-30`,
      endStr: `${year + 1}-01-02\uffff`,
    };
  }

  const startDate = new Date(year, month - 1, 1);
  startDate.setDate(startDate.getDate() - 2);
  const endDate = new Date(year, month, 0);
  endDate.setDate(endDate.getDate() + 2);

  return {
    startStr: fmt(startDate),
    endStr: `${fmt(endDate)}\uffff`,
  };
}

