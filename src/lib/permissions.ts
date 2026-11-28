import { RolePermission, UserProfile } from "@/src/types";
import { isSuperAdminUser, canViewAllAmounts } from "./activityLogger";

export interface SystemMenuItem {
  id: string;
  name: string;
  description: string;
  adminOnly?: boolean;
}

export interface SystemMenuCategory {
  category: string;
  adminOnly?: boolean;
  items: SystemMenuItem[];
}

/**
 * Canonical menu catalog in exact sidebar order from App.tsx
 */
export const SYSTEM_MENUS: SystemMenuCategory[] = [
  {
    category: "1. General & Cash Ledger (ড্যাশবোর্ড ও লেনদেন)",
    items: [
      { id: "dashboard", name: "Dashboard (ড্যাশবোর্ড)", description: "Main overview, summary & quick entry" },
      { id: "transactions", name: "Transactions (আয়-ব্যয় ও ব্যাংক)", description: "Manage cash & bank transaction flows" }
    ]
  },
  {
    category: "2. Sales Hub (সেলস হাব ও বাকি খাতা)",
    items: [
      { id: "counterSale", name: "Counter Sale (স্লিপ সেল)", description: "Slip-based POS checkout & due billing" },
      { id: "counterSalesLedger", name: "Counter Sales Ledger (কাউন্টার খাতা)", description: "Daily counter sales register & slips" },
      { id: "customerLedger", name: "Customer Ledger (কাস্টমার বাকি খাতা)", description: "Customer dues & collection receipts" },
      { id: "newSale", name: "Staff Daily Sales (কর্মী বিক্রয়)", description: "Record staff-wise daily sales" },
      { id: "salesList", name: "Staff Sales Ledger (কর্মী লেজার)", description: "View staff sales logs & daily summaries" }
    ]
  },
  {
    category: "3. Suppliers (সরবরাহকারী)",
    items: [
      { id: "newSupplier", name: "New Supplier Info (নতুন সাপ্লায়ার)", description: "Onboard new wholesale suppliers" },
      { id: "suppliersList", name: "Suppliers Ledger (সাপ্লায়ার খাতা)", description: "Manage balances, dues & histories" }
    ]
  },
  {
    category: "4. Purchase Book (ক্রয় খাতা)",
    items: [
      { id: "newPurchase", name: "New Procurement (নতুন ক্রয়)", description: "Enter raw materials/goods purchase" },
      { id: "purchaseList", name: "Bills & Purchase List (ক্রয় তালিকা)", description: "View purchasing register & return logs" },
      { id: "paySupplierDue", name: "Supplier Due Payment (বকেয়া পরিশোধ)", description: "Settle supplier due payments & discounts" }
    ]
  },
  {
    category: "5. Employees & Payroll (কর্মচারী ও বেতন)",
    items: [
      { id: "newEmployee", name: "Add New Employee (নতুন কর্মচারী)", description: "Register staff & salary settings" },
      { id: "employeesList", name: "Registered Staff (কর্মচারী তালিকা)", description: "Employee roster, profiles & advances" },
      { id: "salaryEntry", name: "Disburse Salary (বেতন ও অগ্রিম)", description: "Record salary & advance payments" },
      { id: "salarySheet", name: "Monthly Ledger (মাসিক বেতন শিট)", description: "Summary payroll sheets & slips" }
    ]
  },
  {
    category: "6. Attendance Tracker (হাজিরা খাতা)",
    items: [
      { id: "addAttendance", name: "Daily Input (দৈনিক হাজিরা)", description: "Record daily clock-in & breaks" },
      { id: "breakfastBoard", name: "নাস্তা ও লেট চার্ট বোর্ড", description: "Breakfast allowance & late board" },
      { id: "attendanceList", name: "Attendance Book (হাজিরা খাতা)", description: "Staff attendance history register" }
    ]
  },
  {
    category: "7. Inventory & Reports (স্টক ও রিপোর্ট)",
    items: [
      { id: "inventory", name: "Inventory Hub (ইনভেন্টরি ও স্টক)", description: "Product catalog, stock levels & stock-out" },
      { id: "reports", name: "Reports & PDFs (রিপোর্টস ও পিডিএফ)", description: "Access selected business reports & exports" }
    ]
  },
  {
    category: "8. Admin & Security (শুধুমাত্র সুপার এডমিন)",
    adminOnly: true,
    items: [
      { id: "newUser", name: "New User Provisioning", description: "Pre-register and invite users", adminOnly: true },
      { id: "usersList", name: "Users Directory", description: "Manage system access and status", adminOnly: true },
      { id: "rolesList", name: "Roles & Permissions", description: "Access level & custom permission designer", adminOnly: true },
      { id: "auditTrail", name: "Audit Notifications (অডিট লগ)", description: "View user activity notifications", adminOnly: true },
      { id: "settings", name: "Settings Pane (সেটিংস)", description: "Global shop & database settings", adminOnly: true }
    ]
  }
];

export const ALL_MENU_IDS: string[] = SYSTEM_MENUS.flatMap(cat => cat.items.map(item => item.id));

export const NON_ADMIN_MENU_IDS: string[] = SYSTEM_MENUS
  .filter(cat => !cat.adminOnly)
  .flatMap(cat => cat.items.filter(item => !item.adminOnly).map(item => item.id));

export const ADMIN_ONLY_VIEWS: string[] = [
  "settings",
  "newUser",
  "usersList",
  "rolesList",
  "auditTrail"
];

export interface ReportDefinition {
  id: string;
  labelEn: string;
  labelBn: string;
  badgeEn: string;
  badgeBn: string;
}

/**
 * Granular report definitions matching Reports.tsx REPORT_TABS_CONFIG order
 */
export const ALL_REPORT_DEFINITIONS: ReportDefinition[] = [
  { id: "daily", labelEn: "Daily Statement", labelBn: "দৈনিক স্টেটমেন্ট", badgeEn: "Cash & Ledger", badgeBn: "দৈনিক ক্যাশ লেজার" },
  { id: "sales", labelEn: "Sales Report", labelBn: "বিক্রয় রিপোর্ট", badgeEn: "Customer Invoices", badgeBn: "দৈনিক ইনভয়েস" },
  { id: "sectionSales", labelEn: "Section Heatmap & Sales", labelBn: "সেকশন হিটম্যাপ ও তুলনা", badgeEn: "Mens vs Ladies Focus", badgeBn: "মেনস বনাম লেডিস সেল" },
  { id: "transactions", labelEn: "Transactions Ledger", labelBn: "লেনদেন হিসাব", badgeEn: "Cash Flow", badgeBn: "আয় ও ব্যয়ের খতিয়ান" },
  { id: "bank", labelEn: "Bank Accounts", labelBn: "ব্যাংক হিসাব", badgeEn: "Deposits & Withdrawals", badgeBn: "ব্যাংক জমা ও উত্তোলন" },
  { id: "salary", labelEn: "Salary & Payroll", labelBn: "বেতন ও সম্মানী", badgeEn: "Staff Payroll", badgeBn: "স্টাফ বেতন ও বোনাস" },
  { id: "attendance", labelEn: "Attendance Book", labelBn: "উপস্থিতি খাতা", badgeEn: "Clock-in & Roster", badgeBn: "দৈনিক হাজিরা হিসাব" },
  { id: "purchase", labelEn: "Purchases", labelBn: "ক্রয় রেজিস্টার", badgeEn: "Procurement", badgeBn: "মালামাল ক্রয় ও বাকি" },
  { id: "supplier", labelEn: "Suppliers Ledger", labelBn: "সরবরাহকারী লেজার", badgeEn: "Payable Dues", badgeBn: "সরবরাহকারী বাকি হিসাব" },
  { id: "inventory", labelEn: "Inventory Stock", labelBn: "ইনভেন্টরি স্টক", badgeEn: "Units & Value", badgeBn: "স্টক রেজিস্টার ও মূল্যায়ন" },
  { id: "unified", labelEn: "Unified Ledger", labelBn: "সমন্বিত লেজার", badgeEn: "Complete Index", badgeBn: "একীভূত অডিট লেজার" }
];

export const ALL_REPORT_IDS: string[] = ALL_REPORT_DEFINITIONS.map(r => r.id);

export const DEFAULT_MANAGER_MENUS: string[] = NON_ADMIN_MENU_IDS;
export const DEFAULT_MANAGER_REPORTS: string[] = ALL_REPORT_IDS;

export const DEFAULT_ACCOUNTANT_MENUS: string[] = NON_ADMIN_MENU_IDS;
export const DEFAULT_ACCOUNTANT_REPORTS: string[] = ALL_REPORT_IDS;

export const DEFAULT_SALES_MENUS: string[] = [
  "dashboard",
  "counterSale",
  "counterSalesLedger",
  "customerLedger",
  "newSale",
  "salesList",
  "transactions"
];
export const DEFAULT_SALES_REPORTS: string[] = [];

export function findMatchedCustomRole(
  roleKey: string | undefined,
  customRoles: RolePermission[]
): RolePermission | undefined {
  if (!roleKey || !customRoles || customRoles.length === 0) return undefined;
  const normalized = roleKey.toLowerCase().trim();
  return customRoles.find(
    r =>
      (r.id && r.id.toLowerCase().trim() === normalized) ||
      (r.name && r.name.toLowerCase().trim() === normalized)
  );
}

/**
 * Resolves exact allowed menu IDs in sidebar order for a user profile.
 */
export function resolveUserAllowedMenus(
  profile: UserProfile | null,
  customRoles: RolePermission[],
  userEmail?: string
): string[] {
  if (!profile) return [];

  if (isSuperAdminUser(profile.role, userEmail || profile.email)) {
    return [...ALL_MENU_IDS];
  }

  // Per-user explicit menu override
  if (profile.useCustomPermissions && Array.isArray(profile.allowedMenus)) {
    return profile.allowedMenus.filter(id => !ADMIN_ONLY_VIEWS.includes(id));
  }

  // Custom role lookup
  const matchedRole = findMatchedCustomRole(profile.role, customRoles);
  if (matchedRole) {
    return (matchedRole.allowedMenus || []).filter(id => !ADMIN_ONLY_VIEWS.includes(id));
  }

  // Built-in standard roles
  const normalizedRole = (profile.role || "").toLowerCase().trim();
  if (normalizedRole === "manager") {
    return [...DEFAULT_MANAGER_MENUS];
  }
  if (normalizedRole === "accountant") {
    return [...DEFAULT_ACCOUNTANT_MENUS];
  }
  if (normalizedRole === "sales") {
    return [...DEFAULT_SALES_MENUS];
  }

  return [];
}

/**
 * Resolves exact allowed report tab IDs for a user profile.
 */
export function resolveUserAllowedReports(
  profile: UserProfile | null,
  customRoles: RolePermission[],
  userEmail?: string
): string[] {
  if (!profile) return [];

  if (isSuperAdminUser(profile.role, userEmail || profile.email)) {
    return [...ALL_REPORT_IDS];
  }

  // Must have reports menu access (or explicitly assigned reports under custom permissions)
  const allowedMenus = resolveUserAllowedMenus(profile, customRoles, userEmail);

  // Per-user explicit report override
  if (profile.useCustomPermissions && Array.isArray(profile.allowedReports)) {
    if (!allowedMenus.includes("reports")) return [];
    return profile.allowedReports.filter(id => ALL_REPORT_IDS.includes(id));
  }

  // Custom role lookup
  const matchedRole = findMatchedCustomRole(profile.role, customRoles);
  if (matchedRole) {
    if (!allowedMenus.includes("reports")) return [];
    if (Array.isArray(matchedRole.allowedReports)) {
      return matchedRole.allowedReports.filter(id => ALL_REPORT_IDS.includes(id));
    }
    // Legacy custom role created before granular reports existed: if "reports" menu was enabled, allow all reports
    return [...ALL_REPORT_IDS];
  }

  // Built-in standard roles
  const normalizedRole = (profile.role || "").toLowerCase().trim();
  if (normalizedRole === "manager" && allowedMenus.includes("reports")) {
    return [...DEFAULT_MANAGER_REPORTS];
  }
  if (normalizedRole === "accountant" && allowedMenus.includes("reports")) {
    return [...DEFAULT_ACCOUNTANT_REPORTS];
  }
  if (normalizedRole === "sales" && allowedMenus.includes("reports")) {
    return [...DEFAULT_SALES_REPORTS];
  }

  return [];
}

/**
 * Resolves whether a user profile can view all financial amounts (salaries, advances, balances, store totals).
 */
export function canProfileViewAllAmounts(
  profile: UserProfile | null,
  customRoles: RolePermission[],
  userEmail?: string
): boolean {
  if (!profile) return false;
  const matchedRole = findMatchedCustomRole(profile.role, customRoles);
  return canViewAllAmounts(profile.role, userEmail || profile.email, matchedRole?.name);
}

/**
 * Checks whether a user has access to a given view ID (including parent group fallback aliases).
 */
export function hasMenuAccess(
  viewId: string,
  profile: UserProfile | null,
  customRoles: RolePermission[],
  userEmail?: string
): boolean {
  if (!profile) return false;

  // Everyone can view their own profile card
  if (viewId === "profileView") return true;

  // Super Admin has full access
  if (isSuperAdminUser(profile.role, userEmail || profile.email)) {
    return true;
  }

  // Lock Admin-only views strictly to Super Admin
  if (ADMIN_ONLY_VIEWS.includes(viewId) || viewId === "users") {
    return false;
  }

  const allowedMenus = resolveUserAllowedMenus(profile, customRoles, userEmail);

  if (viewId === "sales") {
    return ["counterSale", "counterSalesLedger", "customerLedger", "newSale", "salesList"].some(id =>
      allowedMenus.includes(id)
    );
  }
  if (viewId === "suppliers") {
    return ["newSupplier", "suppliersList"].some(id => allowedMenus.includes(id));
  }
  if (viewId === "purchases") {
    return ["newPurchase", "purchaseList", "paySupplierDue"].some(id => allowedMenus.includes(id));
  }
  if (viewId === "employees") {
    return ["newEmployee", "employeesList", "salaryEntry", "salarySheet"].some(id =>
      allowedMenus.includes(id)
    );
  }
  if (viewId === "attendance") {
    return ["addAttendance", "breakfastBoard", "attendanceList"].some(id =>
      allowedMenus.includes(id)
    );
  }

  return allowedMenus.includes(viewId);
}
