import type { Category, Product, PurchaseModel, Transaction, TransactionType } from "@/src/types";

export interface RankedCategoryItem {
  id?: string;
  name: string;
  type: TransactionType | "product";
  usageCount: number;
  isCustom: boolean;
  isTopTen: boolean;
  rank: number;
}

const EXCLUDED_SYSTEM_CATEGORIES = new Set([
  "Previous Cash",
  "Bank Deposit",
  "Bank Credit",
  "Loan Deposit",
  "Loan Credit",
]);

/**
 * Dynamically ranks custom user-created categories (from Firestore `categories`)
 * alongside recorded usage counts across `transactions`, itemized `purchases`,
 * and inventory `products`, returning the Top N most-used categories first.
 */
export function computeTopCategories({
  customCategories = [],
  transactions = [],
  purchases = [],
  products = [],
  type = "all",
  limit = 10,
  customOnly = false,
  alwaysIncludeNames = [],
}: {
  customCategories?: Category[];
  transactions?: Transaction[];
  purchases?: PurchaseModel[];
  products?: Product[];
  type?: TransactionType | "product" | "all";
  limit?: number;
  customOnly?: boolean;
  alwaysIncludeNames?: string[];
}): {
  topCategories: RankedCategoryItem[];
  allRanked: RankedCategoryItem[];
  topNameSet: Set<string>;
} {
  const counts = new Map<string, number>();
  const customByKey = new Map<string, Category>();
  const displayNameByKey = new Map<string, string>();
  const typeByKey = new Map<string, TransactionType | "product">();

  const norm = (v?: string) => (v || "").trim().toLowerCase();

  // Seed all user-created custom categories first
  customCategories.forEach((cat) => {
    const trimmed = (cat.name || "").trim();
    if (!trimmed || EXCLUDED_SYSTEM_CATEGORIES.has(trimmed)) return;
    if (type === "income" || type === "expense") {
      if (cat.type !== type) return;
    }
    const key = norm(trimmed);
    customByKey.set(key, cat);
    displayNameByKey.set(key, trimmed);
    typeByKey.set(key, cat.type);
    if (!counts.has(key)) counts.set(key, 0);
  });

  // Seed explicitly allowed system categories (e.g. "Supplier Due Payment")
  alwaysIncludeNames.forEach((rawName) => {
    const trimmed = (rawName || "").trim();
    if (!trimmed) return;
    const key = norm(trimmed);
    if (!displayNameByKey.has(key)) {
      displayNameByKey.set(key, trimmed);
      typeByKey.set(key, type === "product" ? "product" : type === "income" ? "income" : "expense");
      counts.set(key, 0);
    }
  });

  // Count usage from transactions (both primary category & subCategory)
  if (type === "all" || type === "income" || type === "expense") {
    transactions.forEach((tx) => {
      if (type !== "all" && tx.type !== type) return;
      const primary = (tx.category || "").trim();
      const sub = (tx.subCategory || "").trim();

      if (primary && !EXCLUDED_SYSTEM_CATEGORIES.has(primary)) {
        const key = norm(primary);
        if (!customOnly || displayNameByKey.has(key)) {
          counts.set(key, (counts.get(key) || 0) + 1);
          if (!displayNameByKey.has(key)) displayNameByKey.set(key, primary);
          if (!typeByKey.has(key)) typeByKey.set(key, tx.type);
        }
      }

      if (sub && (customByKey.has(norm(sub)) || (customOnly && displayNameByKey.has(norm(sub))))) {
        const subKey = norm(sub);
        counts.set(subKey, (counts.get(subKey) || 0) + 1);
      }
    });
  }

  // Count usage from products and purchase items when applicable
  if (type === "all" || type === "product") {
    products.forEach((prod) => {
      const cat = (prod.category || "").trim();
      if (!cat) return;
      const key = norm(cat);
      if (!customOnly || displayNameByKey.has(key)) {
        counts.set(key, (counts.get(key) || 0) + 1);
        if (!displayNameByKey.has(key)) displayNameByKey.set(key, cat);
        if (!typeByKey.has(key)) typeByKey.set(key, "product");
      }
    });

    purchases.forEach((p) => {
      (p.items || []).forEach((item) => {
        const cat = (item.category || "").trim();
        if (!cat) return;
        const key = norm(cat);
        if (!customOnly || displayNameByKey.has(key)) {
          counts.set(key, (counts.get(key) || 0) + 1);
          if (!displayNameByKey.has(key)) displayNameByKey.set(key, cat);
          if (!typeByKey.has(key)) typeByKey.set(key, "product");
        }
      });
    });
  }

  const allEntries: RankedCategoryItem[] = Array.from(displayNameByKey.entries()).map(
    ([key, name]) => {
      const custom = customByKey.get(key);
      return {
        id: custom?.id,
        name,
        type: typeByKey.get(key) || (type === "product" ? "product" : "expense"),
        usageCount: counts.get(key) || 0,
        isCustom: Boolean(custom),
        isTopTen: false,
        rank: 0,
      };
    }
  );

  // Prioritize custom categories with highest usage first, then any active categories by usage
  allEntries.sort((a, b) => {
    if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
    if (a.isCustom !== b.isCustom) return a.isCustom ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  // If custom categories exist for this type, prioritize custom ones first in Top-N;
  // when customOnly is enabled, allEntries already exclusively holds custom + alwaysIncludeNames.
  const customSorted = allEntries.filter((item) => item.isCustom);
  const nonCustomSorted = allEntries.filter((item) => !item.isCustom);

  const prioritized = customOnly
    ? allEntries
    : customSorted.length >= limit
      ? customSorted
      : [...customSorted, ...nonCustomSorted];

  const topCategories = prioritized.slice(0, limit).map((item, idx) => ({
    ...item,
    isTopTen: true,
    rank: idx + 1,
  }));

  const topNameSet = new Set(topCategories.map((c) => norm(c.name)));

  const allRanked = allEntries.map((item, idx) => ({
    ...item,
    isTopTen: topNameSet.has(norm(item.name)),
    rank: idx + 1,
  }));

  return { topCategories, allRanked, topNameSet };
}
