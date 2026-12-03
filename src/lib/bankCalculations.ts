import { format, isValid, parseISO } from "date-fns";
import { Bank, Transaction } from "../types";

export interface BankAccountSummary {
  bank: Bank;
  bankName: string;
  initialBalance: number;
  openingBalance: number;
  depositBalance: number;
  creditBalance: number;
  closingBalance: number;
  allTimeDepositBalance: number;
  allTimeCreditBalance: number;
  allTimeClosingBalance: number;
  hasExplicitInitialBalance: boolean;
}

export interface AllBanksSummary {
  bankSummaries: BankAccountSummary[];
  unmatchedDepositBalance: number;
  unmatchedCreditBalance: number;
  unmatchedOpeningBalance: number;
  totalInitialBalance: number;
  totalOpeningBalance: number;
  totalDepositBalance: number;
  totalCreditBalance: number;
  totalClosingBalance: number;
  totalAllTimeClosingBalance: number;
}

const NON_BANK_METHODS = new Set([
  "cash",
  "due adjusted",
  "discount / less (ছাড়)",
  "discount / less",
  "less",
  "discount",
]);

/**
 * Returns true if the paymentMethod string represents a bank or digital gateway
 * (i.e. non-empty and not Cash / Due Adjusted / Discount).
 */
export function isBankPaymentMethod(method?: string | null): boolean {
  if (!method) return false;
  const normalized = method.trim().toLowerCase();
  if (!normalized) return false;
  if (NON_BANK_METHODS.has(normalized)) return false;
  if (normalized.startsWith("discount")) return false;
  return true;
}

/**
 * Filters out any legacy pseudo-bank doc literally named "Cash" so Cash Drawer
 * is never counted inside All Bank Accounts.
 */
export function filterRealBanks(banks: Bank[]): Bank[] {
  return banks.filter((b) => (b.name || "").trim().toLowerCase() !== "cash");
}

/**
 * Case-insensitive trimmed matching between transaction paymentMethod and bank name.
 */
export function matchesBankName(paymentMethod: string | undefined | null, bankName: string): boolean {
  if (!paymentMethod || !bankName) return false;
  const a = paymentMethod.trim();
  const b = bankName.trim();
  if (a === b) return true;
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * Classifies a bank transaction as a Deposit (+ inflow) or not.
 * Note: Bank Credit / Bank Withdrawal are outflows even if miscategorized.
 */
export function isBankDepositTx(tx: Transaction): boolean {
  if (!isBankPaymentMethod(tx.paymentMethod)) return false;
  const cat = (tx.category || "").trim().toLowerCase();
  if (cat === "bank credit" || cat === "bank withdrawal" || cat.includes("withdrawal")) {
    return false;
  }
  if (cat === "bank deposit" || cat.includes("bank deposit")) {
    return true;
  }
  return tx.type === "income";
}

/**
 * Classifies a bank transaction as a Credit (- outflow) or not.
 */
export function isBankCreditTx(tx: Transaction): boolean {
  if (!isBankPaymentMethod(tx.paymentMethod)) return false;
  const cat = (tx.category || "").trim().toLowerCase();
  if (cat === "bank deposit" || cat.includes("bank deposit")) {
    return false;
  }
  if (cat === "bank credit" || cat === "bank withdrawal" || cat.includes("bank credit") || cat.includes("withdrawal")) {
    return true;
  }
  return tx.type === "expense";
}

/**
 * Extracts a safe local YYYY-MM-DD date string from ISO timestamps, YYYY-MM-DD strings,
 * Date objects, or Firestore Timestamps.
 */
export function extractTxDateStr(dateVal: unknown): string {
  if (!dateVal) return "";
  if (typeof dateVal === "string") {
    const trimmed = dateVal.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const parsed = parseISO(trimmed);
    if (isValid(parsed)) {
      return format(parsed, "yyyy-MM-dd");
    }
    const fallback = new Date(trimmed);
    if (isValid(fallback)) {
      return format(fallback, "yyyy-MM-dd");
    }
    return trimmed.split("T")[0] || "";
  }
  if (typeof dateVal === "object" && dateVal !== null && "seconds" in dateVal) {
    const ts = dateVal as { seconds: number };
    const d = new Date(ts.seconds * 1000);
    return isValid(d) ? format(d, "yyyy-MM-dd") : "";
  }
  if (dateVal instanceof Date) {
    return isValid(dateVal) ? format(dateVal, "yyyy-MM-dd") : "";
  }
  return "";
}

/**
 * Extracts the year from a transaction date safely without timezone drift.
 */
export function extractTxYear(dateVal: unknown): number | null {
  const dateStr = extractTxDateStr(dateVal);
  if (!dateStr) return null;
  const yr = parseInt(dateStr.slice(0, 4), 10);
  return Number.isNaN(yr) ? null : yr;
}

/**
 * Resolves a bank's true Initial Balance:
 * - If bank.initialBalance is explicitly stored on the Firestore document, uses it directly.
 * - Otherwise infers it from bank.balance - (allTimeDeposits - allTimeCredits) so
 *   legacy accounts preserve exact parity with bank.balance while obeying
 *   Initial Balance + Deposit Balance - Credit Balance = Total Balance.
 */
export function getBankInitialBalance(bank: Bank, allTransactions: Transaction[]): number {
  if (typeof bank.initialBalance === "number" && !Number.isNaN(bank.initialBalance)) {
    return bank.initialBalance;
  }
  let allDeps = 0;
  let allCreds = 0;
  for (const tx of allTransactions) {
    if (!matchesBankName(tx.paymentMethod, bank.name)) continue;
    const amt = Number(tx.amount) || 0;
    if (isBankDepositTx(tx)) {
      allDeps += amt;
    } else if (isBankCreditTx(tx)) {
      allCreds += amt;
    }
  }
  return (Number(bank.balance) || 0) - (allDeps - allCreds);
}

/**
 * Computes exact Initial Balance + Deposit Balance - Credit Balance = Closing Balance
 * for a single bank account, optionally scoped by startDate/endDate or year.
 */
export function computeBankAccountSummary(
  bank: Bank,
  allTransactions: Transaction[],
  options?: { startDate?: string; endDate?: string; year?: number }
): BankAccountSummary {
  const bankName = bank.name;
  let allTimeDepositBalance = 0;
  let allTimeCreditBalance = 0;
  let prePeriodDeposit = 0;
  let prePeriodCredit = 0;
  let periodDeposit = 0;
  let periodCredit = 0;

  const hasDateRange = Boolean(options?.startDate && options?.endDate);
  const hasYearFilter = typeof options?.year === "number" && !Number.isNaN(options.year);

  for (const tx of allTransactions) {
    if (!matchesBankName(tx.paymentMethod, bankName)) continue;
    const amt = Number(tx.amount) || 0;
    const isDep = isBankDepositTx(tx);
    const isCred = !isDep && isBankCreditTx(tx);
    if (!isDep && !isCred) continue;

    if (isDep) allTimeDepositBalance += amt;
    if (isCred) allTimeCreditBalance += amt;

    if (hasDateRange && options?.startDate && options?.endDate) {
      const dStr = extractTxDateStr(tx.date);
      if (!dStr) continue;
      if (dStr < options.startDate) {
        if (isDep) prePeriodDeposit += amt;
        if (isCred) prePeriodCredit += amt;
      } else if (dStr >= options.startDate && dStr <= options.endDate) {
        if (isDep) periodDeposit += amt;
        if (isCred) periodCredit += amt;
      }
    } else if (hasYearFilter && options?.year !== undefined) {
      const yr = extractTxYear(tx.date);
      if (yr === null) continue;
      if (yr < options.year) {
        if (isDep) prePeriodDeposit += amt;
        if (isCred) prePeriodCredit += amt;
      } else if (yr === options.year) {
        if (isDep) periodDeposit += amt;
        if (isCred) periodCredit += amt;
      }
    } else {
      if (isDep) periodDeposit += amt;
      if (isCred) periodCredit += amt;
    }
  }

  const hasExplicitInitialBalance =
    typeof bank.initialBalance === "number" && !Number.isNaN(bank.initialBalance);

  const initialBalance = hasExplicitInitialBalance
    ? Number(bank.initialBalance)
    : (Number(bank.balance) || 0) - (allTimeDepositBalance - allTimeCreditBalance);

  const openingBalance = initialBalance + prePeriodDeposit - prePeriodCredit;
  const depositBalance = periodDeposit;
  const creditBalance = periodCredit;
  const closingBalance = openingBalance + depositBalance - creditBalance;
  const allTimeClosingBalance = initialBalance + allTimeDepositBalance - allTimeCreditBalance;

  return {
    bank,
    bankName,
    initialBalance,
    openingBalance,
    depositBalance,
    creditBalance,
    closingBalance,
    allTimeDepositBalance,
    allTimeCreditBalance,
    allTimeClosingBalance,
    hasExplicitInitialBalance,
  };
}

/**
 * Computes combined All-Bank summary:
 * Total Initial/Opening Balance + Total Deposit Balance - Total Credit Balance = Total All Bank Balance.
 */
export function computeAllBanksSummary(
  banks: Bank[],
  allTransactions: Transaction[],
  options?: { startDate?: string; endDate?: string; year?: number; includeUnmatchedBankMethods?: boolean }
): AllBanksSummary {
  const realBanks = filterRealBanks(banks);
  const bankSummaries = realBanks.map((bank) =>
    computeBankAccountSummary(bank, allTransactions, options)
  );

  let unmatchedOpeningBalance = 0;
  let unmatchedDepositBalance = 0;
  let unmatchedCreditBalance = 0;

  if (options?.includeUnmatchedBankMethods) {
    const hasDateRange = Boolean(options?.startDate && options?.endDate);
    const hasYearFilter = typeof options?.year === "number" && !Number.isNaN(options.year);

    for (const tx of allTransactions) {
      if (!isBankPaymentMethod(tx.paymentMethod)) continue;
      if (realBanks.some((b) => matchesBankName(tx.paymentMethod, b.name))) continue;

      const amt = Number(tx.amount) || 0;
      const isDep = isBankDepositTx(tx);
      const isCred = !isDep && isBankCreditTx(tx);
      if (!isDep && !isCred) continue;

      if (hasDateRange && options?.startDate && options?.endDate) {
        const dStr = extractTxDateStr(tx.date);
        if (!dStr) continue;
        if (dStr < options.startDate) {
          if (isDep) unmatchedOpeningBalance += amt;
          if (isCred) unmatchedOpeningBalance -= amt;
        } else if (dStr >= options.startDate && dStr <= options.endDate) {
          if (isDep) unmatchedDepositBalance += amt;
          if (isCred) unmatchedCreditBalance += amt;
        }
      } else if (hasYearFilter && options?.year !== undefined) {
        const yr = extractTxYear(tx.date);
        if (yr === null) continue;
        if (yr < options.year) {
          if (isDep) unmatchedOpeningBalance += amt;
          if (isCred) unmatchedOpeningBalance -= amt;
        } else if (yr === options.year) {
          if (isDep) unmatchedDepositBalance += amt;
          if (isCred) unmatchedCreditBalance += amt;
        }
      } else {
        if (isDep) unmatchedDepositBalance += amt;
        if (isCred) unmatchedCreditBalance += amt;
      }
    }
  }

  const totalInitialBalance = bankSummaries.reduce((sum, s) => sum + s.initialBalance, 0);
  const totalOpeningBalance =
    bankSummaries.reduce((sum, s) => sum + s.openingBalance, 0) + unmatchedOpeningBalance;
  const totalDepositBalance =
    bankSummaries.reduce((sum, s) => sum + s.depositBalance, 0) + unmatchedDepositBalance;
  const totalCreditBalance =
    bankSummaries.reduce((sum, s) => sum + s.creditBalance, 0) + unmatchedCreditBalance;
  const totalClosingBalance =
    totalOpeningBalance + totalDepositBalance - totalCreditBalance;
  const totalAllTimeClosingBalance =
    bankSummaries.reduce((sum, s) => sum + s.allTimeClosingBalance, 0) +
    unmatchedOpeningBalance +
    unmatchedDepositBalance -
    unmatchedCreditBalance;

  return {
    bankSummaries,
    unmatchedDepositBalance,
    unmatchedCreditBalance,
    unmatchedOpeningBalance,
    totalInitialBalance,
    totalOpeningBalance,
    totalDepositBalance,
    totalCreditBalance,
    totalClosingBalance,
    totalAllTimeClosingBalance,
  };
}
