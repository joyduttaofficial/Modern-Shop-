/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, lazy, Suspense } from "react";
import { cn } from "@/src/lib/utils";
import { 
  LayoutDashboard, 
  ReceiptIndianRupee, 
  Users, 
  FileText, 
  Settings as SettingsIcon, 
  Menu, 
  X, 
  Plus, 
  CreditCard,
  LogOut,
  User as UserIcon,
  ShieldCheck,
  ShoppingCart,
  UserCheck,
  ChevronDown,
  ChevronRight,
  UserPlus,
  Sun,
  Moon,
  Boxes,
  Database,
  Wifi,
  WifiOff,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  HardDrive,
  Cloud,
  CloudOff,
  ArrowUpRight,
  ArrowUpDown
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { auth, db, OperationType, handleFirestoreError, handleSnapshotError, notifyFirestoreQuotaIfNeeded, FIRESTORE_QUOTA_EXCEEDED_EVENT, FIRESTORE_UPGRADE_URL, FIRESTORE_PRICING_URL, onAuthStateChanged, signOut, User as FirebaseUser, doc, getDoc, setDoc, onSnapshot, collection, query, where, orderBy, limit, getDocs, deleteDoc } from "@/src/lib/firebase";
import { UserProfile, UserRole, RolePermission, Transaction } from "@/src/types";
import { useLanguage } from "./contexts/LanguageContext";
import defaultLogo from "./assets/images/modern_cloth_store_logo.png";
import AppLogo from "./components/AppLogo";
import {
  saveTransactionsToIndexedDB,
  getTransactionsFromIndexedDB,
  getOfflineStorageStats,
  syncOfflineDataWithFirestore,
  saveSingleTransactionOffline,
  clearAllPendingSyncQueue,
  OfflineStorageStats,
  getIndexedDB
} from "@/src/lib/indexedDbFallback";

// Components
const Dashboard = lazy(() => import("./components/Dashboard"));
const Transactions = lazy(() => import("./components/Transactions"));
const Employees = lazy(() => import("./components/Employees"));
const SalarySheet = lazy(() => import("./components/SalarySheet"));
const SalaryEntry = lazy(() => import("./components/SalaryEntry"));
const Attendance = lazy(() => import("./components/Attendance"));
const Reports = lazy(() => import("./components/Reports"));
const Settings = lazy(() => import("./components/Settings"));
const NewSale = lazy(() => import("./components/NewSale"));
const CounterSaleView = lazy(() => import("./components/CounterSale"));
const SalesList = lazy(() => import("./components/SalesList"));
const Suppliers = lazy(() => import("./components/Suppliers"));
const Purchase = lazy(() => import("./components/Purchase"));
const UsersManager = lazy(() => import("./components/UsersManager"));
import Login from "./components/Login";
const Inventory = lazy(() => import("./components/Inventory"));
const CustomerLedger = lazy(() => import("./components/CustomerLedger"));
import AdminNotificationCenter from "./components/AdminNotificationCenter";
const AuditTrail = lazy(() => import("./components/AuditTrail"));
import { logUserActivity, isSuperAdminUser } from "@/src/lib/activityLogger";
import { hasMenuAccess, resolveUserAllowedReports, canProfileViewAllAmounts } from "@/src/lib/permissions";
import { isSupabaseConfigured } from "@/src/lib/supabase";
import { 
  fetchCompanySettingsFromSupabase, 
  subscribeToSupabaseTable, 
  fetchRolesFromSupabase 
} from "@/src/lib/supabaseDb";

// Super Admin Live Activity Notifications Center

type View = "dashboard" | "transactions" | "customerLedger" | "counterSale" | "counterSalesLedger" | "newSale" | "salesList" | "newEmployee" | "employeesList" | "employees" | "salaryEntry" | "salarySheet" | "addAttendance" | "breakfastBoard" | "attendanceList" | "attendance" | "reports" | "settings" | "newSupplier" | "suppliersList" | "suppliers" | "newPurchase" | "purchaseList" | "paySupplierDue" | "newUser" | "usersList" | "rolesList" | "profileView" | "inventory" | "auditTrail";

const VALID_VIEWS: View[] = [
  "dashboard",
  "transactions",
  "customerLedger",
  "counterSale",
  "counterSalesLedger",
  "newSale",
  "salesList",
  "newEmployee",
  "employeesList",
  "employees",
  "salaryEntry",
  "salarySheet",
  "addAttendance",
  "breakfastBoard",
  "attendanceList",
  "attendance",
  "reports",
  "settings",
  "newSupplier",
  "suppliersList",
  "suppliers",
  "newPurchase",
  "purchaseList",
  "paySupplierDue",
  "newUser",
  "usersList",
  "rolesList",
  "profileView",
  "inventory",
  "auditTrail"
];

export default function App() {
  const { language, setLanguage, t, formatDate } = useLanguage();
  const [activeView, setActiveView] = useState<View>(() => {
    if (typeof window !== "undefined") {
      try {
        const hash = window.location.hash.replace("#", "") as View;
        if (hash && VALID_VIEWS.includes(hash)) {
          return hash;
        }
        const saved = localStorage.getItem("activeView") as View;
        if (saved && VALID_VIEWS.includes(saved)) {
          return saved;
        }
      } catch (e) {
        console.warn("Error reading activeView from storage/hash:", e);
      }
    }
    return "dashboard";
  });

  // Keep localStorage and URL hash in sync with activeView
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("activeView", activeView);
        if (window.location.hash !== `#${activeView}`) {
          window.history.replaceState(null, "", `#${activeView}`);
        }
      } catch (e) {
        console.warn("Error saving activeView:", e);
      }
    }
  }, [activeView]);

  // Support browser Back/Forward navigation
  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash.replace("#", "") as View;
      if (VALID_VIEWS.includes(hash) && hash !== activeView) {
        setActiveView(hash);
      }
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, [activeView]);
  const [initialActiveTab, setInitialActiveTab] = useState<"income" | "expense">("income");
  const [salesEditDate, setSalesEditDate] = useState<string>("");
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => {
    if (typeof window !== "undefined") {
      return window.innerWidth >= 1024;
    }
    return false;
  });

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("darkMode");
      return saved ? saved === "true" : false;
    }
    return false;
  });

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add("dark");
      localStorage.setItem("darkMode", "true");
    } else {
      document.documentElement.classList.remove("dark");
      localStorage.setItem("darkMode", "false");
    }
  }, [darkMode]);

  const [expandedMenus, setExpandedMenus] = useState<Record<string, boolean>>({});
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [customRoles, setCustomRoles] = useState<RolePermission[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const cached = localStorage.getItem("mcs_custom_roles_cache");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) return parsed as RolePermission[];
        }
      } catch {}
    }
    return [];
  });
  const [rolesLoaded, setRolesLoaded] = useState(false);
  const [loading, setLoading] = useState(true);

  // -------------------------------------------------------------
  // IndexedDB Local Storage Fallback & Offline State Management
  // -------------------------------------------------------------
  const [isOffline, setIsOffline] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      return !navigator.onLine;
    }
    return false;
  });

  const [offlineStats, setOfflineStats] = useState<OfflineStorageStats>({
    transactionsCount: 0,
    salesCount: 0,
    pendingSyncCount: 0,
    lastSyncTime: null,
    isStorageReady: false
  });

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{ type: "success" | "error" | "info"; message: string } | null>(null);
  const [showStorageModal, setShowStorageModal] = useState(false);
  const [quotaBanner, setQuotaBanner] = useState<{ upgradeUrl: string; pricingUrl: string } | null>(null);

  useEffect(() => {
    const handleQuotaExceeded = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      setQuotaBanner({
        upgradeUrl: detail?.upgradeUrl || FIRESTORE_UPGRADE_URL,
        pricingUrl: detail?.pricingUrl || FIRESTORE_PRICING_URL,
      });
    };
    window.addEventListener(FIRESTORE_QUOTA_EXCEEDED_EVENT, handleQuotaExceeded);
    return () => window.removeEventListener(FIRESTORE_QUOTA_EXCEEDED_EVENT, handleQuotaExceeded);
  }, []);

  // Initialize and refresh IndexedDB storage stats
  const refreshStorageStats = async () => {
    try {
      const stats = await getOfflineStorageStats();
      setOfflineStats(stats);
    } catch (e) {
      console.warn("Could not load IndexedDB stats:", e);
    }
  };

  useEffect(() => {
    // Initial IndexedDB verification
    getIndexedDB().then(() => {
      refreshStorageStats();
    }).catch((err) => {
      console.warn("IndexedDB initialization warning:", err);
    });

    const handleOnline = async () => {
      setIsOffline(false);
      setSyncFeedback({ type: "info", message: "Network connection restored. Syncing pending data with Firestore..." });
      if (user?.uid) {
        await handleAutoSync();
      }
    };

    const handleOffline = () => {
      setIsOffline(true);
      setSyncFeedback({ type: "info", message: "Offline mode active: Critical transactions and sales are securely saved in IndexedDB." });
      refreshStorageStats();
    };

    const handleStorageUpdate = () => {
      refreshStorageStats();
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("indexeddb-storage-updated", handleStorageUpdate);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("indexeddb-storage-updated", handleStorageUpdate);
    };
  }, [user]);

  // Background mirroring of Firestore transactions into IndexedDB for zero data loss
  useEffect(() => {
    if (!user) return;

    let unsub: (() => void) | null = null;
    try {
      const q = query(collection(db, "transactions"), orderBy("date", "desc"), limit(150));
      unsub = onSnapshot(q, (snapshot) => {
        const liveTxs = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Transaction));
        if (liveTxs.length > 0) {
          saveTransactionsToIndexedDB(liveTxs).then(() => {
            refreshStorageStats();
          });
        }
        setIsOffline(false);
      }, (err) => {
        console.warn("Firestore snapshot unreachable or restricted, activating IndexedDB fallback layer:", err);
        notifyFirestoreQuotaIfNeeded(err);
        setIsOffline(true);
        refreshStorageStats();
      });
    } catch (e) {
      console.warn("Error establishing transaction backup listener:", e);
      setIsOffline(true);
    }

    return () => {
      if (unsub) unsub();
    };
  }, [user]);

  const handleAutoSync = async () => {
    if (!user?.uid || isSyncing) return;
    setIsSyncing(true);
    try {
      const result = await syncOfflineDataWithFirestore(db, user.uid);
      await refreshStorageStats();
      if (result.syncedCount > 0) {
        setSyncFeedback({
          type: "success",
          message: `Successfully synchronized ${result.syncedCount} queued offline change${result.syncedCount > 1 ? "s" : ""} with Cloud Firestore!`
        });
      }
    } catch (e) {
      console.error("Auto sync error:", e);
    } finally {
      setIsSyncing(false);
      setTimeout(() => setSyncFeedback(null), 5000);
    }
  };

  const handleManualSync = async () => {
    if (!user?.uid) return;
    setIsSyncing(true);
    setSyncFeedback({ type: "info", message: "Connecting to Cloud Firestore..." });
    try {
      const result = await syncOfflineDataWithFirestore(db, user.uid);
      await refreshStorageStats();
      if (result.syncedCount > 0) {
        setSyncFeedback({
          type: "success",
          message: `Synced ${result.syncedCount} queued change${result.syncedCount > 1 ? "s" : ""} to Firestore successfully!`
        });
      } else {
        setSyncFeedback({
          type: "success",
          message: "All local transactions & sales are already up-to-date with Firestore!"
        });
      }
    } catch (e: any) {
      setSyncFeedback({
        type: "error",
        message: `Sync failed: ${e?.message || "Check network/Firestore connection."}`
      });
    } finally {
      setIsSyncing(false);
      setTimeout(() => setSyncFeedback(null), 5000);
    }
  };

  const handleTestOfflineWrite = async () => {
    if (!user?.uid) return;
    const testTx: Transaction = {
      date: new Date().toISOString(),
      type: "income",
      category: "Employee Sales",
      subCategory: "Diagnostic Test",
      amount: 1250,
      paymentMethod: "Cash",
      notes: "Offline Diagnostic Transaction stored via IndexedDB fallback layer",
      createdBy: user.uid
    };

    try {
      await saveSingleTransactionOffline(testTx, true);
      await refreshStorageStats();
      setSyncFeedback({
        type: "success",
        message: "Offline test transaction successfully saved to IndexedDB and queued for sync!"
      });
    } catch (err) {
      setSyncFeedback({
        type: "error",
        message: "Failed to write offline test record."
      });
    }
    setTimeout(() => setSyncFeedback(null), 5000);
  };

  // Dynamic Company Branding & Profile States
  const [companyName, setCompanyName] = useState(() => {
    try {
      const cached = localStorage.getItem("mcs_company_settings");
      if (cached) return JSON.parse(cached).companyName || "Modern Cloth Store";
    } catch {}
    return "Modern Cloth Store";
  });
  const [companyTagline, setCompanyTagline] = useState(() => {
    try {
      const cached = localStorage.getItem("mcs_company_settings");
      if (cached) return JSON.parse(cached).companyTagline || "Since : 1983 - POS & Inventory";
    } catch {}
    return "Since : 1983 - POS & Inventory";
  });
  const [companyLogoUrl, setCompanyLogoUrl] = useState(() => {
    try {
      const cached = localStorage.getItem("mcs_company_settings");
      if (cached) return JSON.parse(cached).companyLogoUrl || "";
    } catch {}
    return "";
  });

  useEffect(() => {
    // Primary real-time listener on Firestore settings/company
    const unsubFirestoreBranding = onSnapshot(
      doc(db, "settings", "company"),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          const nextName = data.companyName || "Modern Cloth Store";
          const nextTagline = data.companyTagline || "Since : 1983 - POS & Inventory";
          const nextLogo = typeof data.companyLogoUrl === "string" && data.companyLogoUrl !== "/logo.png"
            ? data.companyLogoUrl
            : "";
          setCompanyName(nextName);
          setCompanyTagline(nextTagline);
          setCompanyLogoUrl(nextLogo);
          try {
            localStorage.setItem(
              "mcs_company_settings",
              JSON.stringify({
                companyName: nextName,
                companyTagline: nextTagline,
                companyLogoUrl: nextLogo,
              })
            );
          } catch {}
        }
      },
      (err) => {
        notifyFirestoreQuotaIfNeeded(err);
        console.warn("Firestore branding listener fallback:", err);
      }
    );

    // Secondary Supabase branding fallback (only if non-empty & non-placeholder)
    fetchCompanySettingsFromSupabase()
      .then((data) => {
        if (data) {
          if (data.companyName) setCompanyName((prev: string) => prev || data.companyName);
          if (data.companyTagline) setCompanyTagline((prev: string) => prev || data.companyTagline);
          if (data.companyLogoUrl && data.companyLogoUrl !== "/logo.png") {
            setCompanyLogoUrl((prev: string) => prev || data.companyLogoUrl);
          }
        }
      })
      .catch(() => {});

    const unsubBranding = subscribeToSupabaseTable("company_settings", (rows: any[]) => {
      if (rows && rows.length > 0) {
        const data = rows[0];
        const sbLogo = data.logoUrl || data.logo_url || "";
        if (data.companyName || data.company_name) {
          setCompanyName(data.companyName || data.company_name);
        }
        if (data.tagline || data.companyTagline) {
          setCompanyTagline(data.tagline || data.companyTagline);
        }
        if (sbLogo && sbLogo !== "/logo.png") {
          setCompanyLogoUrl(sbLogo);
        }
      }
    });

    const handleLocalBrandingSync = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (detail) {
        if (detail.companyName) setCompanyName(detail.companyName);
        if (detail.companyTagline) setCompanyTagline(detail.companyTagline);
        if (typeof detail.companyLogoUrl === "string") setCompanyLogoUrl(detail.companyLogoUrl);
      }
    };
    window.addEventListener("mcs-company-branding-updated", handleLocalBrandingSync);

    return () => {
      unsubFirestoreBranding();
      unsubBranding();
      window.removeEventListener("mcs-company-branding-updated", handleLocalBrandingSync);
    };
  }, []);

  // Load custom roles directly from Firestore (with Supabase fallback)
  useEffect(() => {
    if (!user) {
      setCustomRoles([]);
      setRolesLoaded(false);
      return;
    }
    const unsubRoles = onSnapshot(
      collection(db, "roles"),
      (snap) => {
        const parsedRoles: RolePermission[] = [];
        snap.forEach((docSnap) => {
          parsedRoles.push({ id: docSnap.id, ...docSnap.data() } as RolePermission);
        });
        setCustomRoles(parsedRoles);
        try {
          localStorage.setItem("mcs_custom_roles_cache", JSON.stringify(parsedRoles));
        } catch {}
        setRolesLoaded(true);
      },
      async (err) => {
        notifyFirestoreQuotaIfNeeded(err);
        console.warn("Firestore roles listener fallback:", err);
        try {
          const sbRoles = await fetchRolesFromSupabase();
          if (sbRoles && sbRoles.length > 0) {
            setCustomRoles(sbRoles as RolePermission[]);
            try {
              localStorage.setItem("mcs_custom_roles_cache", JSON.stringify(sbRoles));
            } catch {}
          }
        } catch {}
        setRolesLoaded(true);
      }
    );
    return () => unsubRoles();
  }, [user]);

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;

    const unsubscribe = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      
      // Immediately unsubscribe from previous profile listener if any
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }

      if (u) {
        try {
          // Fetch or create profile. First, check if there's an invited user with this email
          const usersRef = collection(db, "users");
          const q = query(usersRef, where("email", "==", u.email?.toLowerCase() || ""));
          const querySnap = await getDocs(q);
          
          let profileData: UserProfile | null = null;
          let profileId: string | null = null;

          if (!querySnap.empty) {
            const docSnap = querySnap.docs[0];
            const oldDocId = docSnap.id;
            profileData = docSnap.data() as UserProfile;
            
            if (oldDocId !== u.uid) {
              // Document ID is different from u.uid. Copy the data to u.uid!
              profileData.uid = u.uid;
              await setDoc(doc(db, "users", u.uid), profileData);
              
              // Delete the legacy document
              try {
                await deleteDoc(doc(db, "users", oldDocId));
              } catch (delErr) {
                console.warn("Could not delete legacy invited record", delErr);
              }
              profileId = u.uid;
            } else {
              profileId = oldDocId;
              if (!profileData.uid) {
                profileData.uid = u.uid;
                await setDoc(doc(db, "users", profileId), { uid: u.uid }, { merge: true });
              }
            }
          } else {
            // Fallback to check directly at uid path
            const profileRef = doc(db, "users", u.uid);
            const profileSnap = await getDoc(profileRef);
            if (profileSnap.exists()) {
              profileData = profileSnap.data() as UserProfile;
              profileId = u.uid;
            }
          }

          if (!profileData) {
            // If no profile found at all, check if first user in system
            const allUsersSnap = await getDocs(collection(db, "users"));
            const isFirstUser = allUsersSnap.empty;
            const isModernAdmin = u.email?.toLowerCase() === "modern@admin.com";

            const newProfile: UserProfile = {
              uid: u.uid,
              email: u.email || "",
              displayName: isModernAdmin ? "Main Administrator" : (u.displayName || "New User"),
              role: (isFirstUser || isModernAdmin) ? "admin" : "sales", // First user or modern@admin.com is admin
              createdAt: new Date().toISOString(),
              status: "active",
              photoURL: u.photoURL || `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(isModernAdmin ? "Main Administrator" : "New User")}`
            };
            
            profileId = u.uid;
            await setDoc(doc(db, "users", profileId), newProfile);
            profileData = newProfile;
          } else if (u.email?.toLowerCase() === "modern@admin.com" && (profileData.role !== "admin" || profileData.status !== "active")) {
            // Force main admin state to active and role to admin in Firestore
            profileData.role = "admin";
            profileData.status = "active";
            await setDoc(doc(db, "users", profileId), { role: "admin", status: "active" }, { merge: true });
          }

          setProfile(profileData);

          // Listen for profile changes (role updates)
          if (profileId) {
            const profileRef = doc(db, "users", profileId);
            unsubProfile = onSnapshot(profileRef, (snap) => {
              if (snap.exists()) setProfile(snap.data() as UserProfile);
            }, (error) => {
              handleSnapshotError(error, OperationType.GET, `users/${profileId}`);
              if (auth.currentUser) {
                console.warn("Profile sync fallback:", error);
              }
            });
          }
        } catch (err) {
          console.warn("Error loading user profile from Firestore, using offline fallback:", err);
          const isModernAdmin = u.email?.toLowerCase() === "modern@admin.com" || u.email?.toLowerCase() === "joydutta398878@gmail.com";
          setProfile({
            uid: u.uid,
            email: u.email || "",
            displayName: isModernAdmin ? "Main Administrator" : (u.displayName || "User"),
            role: isModernAdmin ? "admin" : "sales",
            createdAt: new Date().toISOString(),
            status: "active",
            photoURL: u.photoURL || `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(isModernAdmin ? "Main Administrator" : "User")}`
          });
        } finally {
          setLoading(false);
        }
      } else {
        setProfile(null);
        setLoading(false);
      }
    });

    return () => {
      unsubscribe();
      if (unsubProfile) {
        unsubProfile();
      }
    };
  }, []);

  // User session activity log for other users (non-super-admin only, single notification to check later)
  useEffect(() => {
    if (!profile || !user) return;
    // Super Admin never generates notifications
    if (isSuperAdminUser(profile.role, user.email || undefined)) return;

    const sessionKey = `user_active_session_${user.uid}_${new Date().toDateString()}`;
    if (!sessionStorage.getItem(sessionKey)) {
      sessionStorage.setItem(sessionKey, "true");
      logUserActivity({
        userId: user.uid,
        userName: profile.displayName || user.displayName || user.email?.split("@")[0] || "User",
        userEmail: user.email || "",
        userRole: profile.role,
        userPhoto: profile.photoURL || user.photoURL || undefined,
        menuId: "session",
        menuLabel: "সিস্টেম ব্যবহার (User Active)",
        action: "create",
        title: `${profile.displayName || user.email?.split("@")[0]} সিস্টেমে কাজ শুরু করেছেন`,
        note: `ইউজার (${profile.role}) সফলভাবে সিস্টেমে প্রবেশ করে কাজ শুরু করেছেন।`
      });
    }
  }, [profile, user]);

  const navItems = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "customerLedger", label: "Customer Ledger", icon: UserCheck },
    { id: "transactions", label: "Transactions", icon: ReceiptIndianRupee },
    { 
      id: "sales", 
      label: "Sales Hub", 
      icon: ShoppingCart, 
      children: [
        { id: "counterSale", label: "Counter Sale" },
        { id: "counterSalesLedger", label: "Counter Sales Ledger" },
        { id: "customerLedger", label: "Customer Ledger" },
        { id: "newSale", label: "Staff Daily Sales" },
        { id: "salesList", label: "Staff Sales Ledger" }
      ]
    },
    { 
      id: "suppliers", 
      label: "Suppliers", 
      icon: UserPlus, 
      children: [
        { id: "newSupplier", label: "New Supplier Info" },
        { id: "suppliersList", label: "Suppliers Ledger" }
      ]
    },
    { 
      id: "purchases", 
      label: "Purchase Book", 
      icon: CreditCard, 
      children: [
        { id: "newPurchase", label: "New Procurement" },
        { id: "purchaseList", label: "Bills & Purchase List" },
        { id: "paySupplierDue", label: "Supplier Due Payment" }
      ]
    },
    { 
      id: "employees", 
      label: "Employees", 
      icon: Users, 
      children: [
        { id: "newEmployee", label: "Add New Employee" },
        { id: "employeesList", label: "Registered Staff" },
        { id: "salaryEntry", label: "Disburse Salary" },
        { id: "salarySheet", label: "Monthly Ledger" }
      ]
    },
    { 
      id: "attendance", 
      label: "Attendance", 
      icon: ShieldCheck, 
      children: [
        { id: "addAttendance", label: "Daily Input" },
        { id: "breakfastBoard", label: "Breakfast & Late Chart Board" },
        { id: "attendanceList", label: "Attendance Book" }
      ]
    },
    { id: "inventory", label: "Inventory Hub", icon: Boxes },
    { id: "reports", label: "Reports & PDFs", icon: FileText },
    { 
      id: "users", 
      label: "Users", 
      icon: Users, 
      children: [
        { id: "newUser", label: "New User" },
        { id: "usersList", label: "Users List" },
        { id: "rolesList", label: "Roles List" },
        { id: "auditTrail", label: "Audit Notifications" }
      ]
    },
    { id: "settings", label: "Settings Pane", icon: SettingsIcon },
  ];

  const hasAccessToView = (viewId: string) => {
    return hasMenuAccess(viewId, profile, customRoles, user?.email || undefined);
  };

  // Enforce menu access guard: redirect away from unauthorized views (only once roles & profile have loaded)
  useEffect(() => {
    if (loading || !user || !profile || !rolesLoaded) return;
    if (!hasAccessToView(activeView)) {
      let fallbackView: View = "profileView";
      for (const item of navItems) {
        if ("children" in item && Array.isArray((item as any).children)) {
          const firstChild = (item as any).children.find((c: any) => hasAccessToView(c.id));
          if (firstChild) {
            fallbackView = firstChild.id as View;
            break;
          }
        } else if (hasAccessToView(item.id)) {
          fallbackView = item.id as View;
          break;
        }
      }
      if (fallbackView !== activeView) {
        setActiveView(fallbackView);
      }
    }
  }, [loading, user, profile, customRoles, rolesLoaded, activeView]);

  useEffect(() => {
    // Automatically close other menus and expand only the active view's parent folder
    const parent = navItems.find(item => 
      "children" in item && Array.isArray((item as any).children) && 
      (item as any).children.some((child: any) => child.id === activeView)
    );
    if (parent) {
      setExpandedMenus({ [parent.id]: true });
    } else {
      setExpandedMenus({});
    }
  }, [activeView]);

  const handleLogout = () => signOut(auth);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen bg-[#F5F5F4]">
        <div className="animate-spin rounded-full h-12 w-12 border-slate-900 border-b-2"></div>
      </div>
    );
  }

  if (!user || !profile) {
    return <Login />;
  }

  const filteredNavItems = navItems.map(item => {
    if ("children" in item && Array.isArray((item as any).children)) {
      const allowedChildren = (item as any).children.filter((child: any) => hasAccessToView(child.id));
      if (allowedChildren.length > 0) {
        return {
          ...item,
          children: allowedChildren
        };
      }
      return null;
    }
    if (hasAccessToView(item.id)) {
      return item;
    }
    return null;
  }).filter((item): item is NonNullable<typeof item> => item !== null);

  return (
    <div className="min-h-screen bg-slate-50/50 flex font-sans text-slate-800 antialiased selection:bg-slate-200">
      {/* Mobile Header */}
      <div className="lg:hidden fixed top-0 left-0 right-0 h-16 bg-white/95 backdrop-blur border-b border-slate-100 z-50 flex items-center justify-between px-4 print:hidden">
        <div className="flex items-center gap-2">
          <AppLogo src={companyLogoUrl} size="sm" rounded="lg" />
          <span className="font-extrabold tracking-tight text-slate-900 text-base">{companyName}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setDarkMode(!darkMode)}
            className="p-2 text-slate-700 hover:bg-slate-50 dark:hover:bg-zinc-800/40 rounded-xl transition-all flex items-center justify-center cursor-pointer"
            title={t("Toggle theme (Golden & Black)")}
          >
            {darkMode ? (
              <Sun className="w-5 h-5 text-[#d4af37]" />
            ) : (
              <Moon className="w-5 h-5 text-slate-600" />
            )}
          </button>

          <div className="bg-slate-50 p-0.5 rounded-lg border border-slate-200 flex items-center">
            <button
              onClick={() => setLanguage("en")}
              className={cn(
                "px-2 py-1 text-[10px] font-bold rounded-md transition-all",
                language === "en" ? "bg-white text-slate-900 shadow-xs border border-slate-200/50" : "text-slate-500"
              )}
            >
              EN
            </button>
            <button
              onClick={() => setLanguage("bn")}
              className={cn(
                "px-2 py-1 text-[10px] font-bold rounded-md transition-all font-sans",
                language === "bn" ? "bg-slate-900 text-white shadow-xs" : "text-slate-500"
              )}
            >
              বাংলা
            </button>
          </div>
          <button onClick={() => setIsSidebarOpen(!isSidebarOpen)} className="p-2 text-slate-700 hover:bg-slate-50 rounded-xl transition-colors">
            {isSidebarOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>
      </div>

      {/* Mobile Sidebar Backdrop Overlay */}
      {isSidebarOpen && (
        <div 
          onClick={() => setIsSidebarOpen(false)}
          className="fixed inset-0 bg-black/60 z-35 lg:hidden backdrop-blur-xs transition-opacity duration-300 animate-in fade-in"
          aria-label={t("Close sidebar menu")}
        />
      )}

      {/* Sidebar */}
      <aside className={cn(
        "fixed inset-y-0 left-0 z-40 w-72 sm:w-80 lg:w-64 bg-white border-r border-slate-100 transform transition-transform duration-300 ease-in-out lg:translate-x-0 lg:static flex flex-col shadow-2xl lg:shadow-none print:hidden",
        isSidebarOpen ? "translate-x-0" : "-translate-x-full"
      )}>
        <div className="h-full flex flex-col p-5 overflow-y-auto [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-slate-100 [&::-webkit-scrollbar-track]:transparent">
          {/* Menu top logo */}
          <div className="flex items-center gap-3 mb-8 px-2">
            <AppLogo src={companyLogoUrl} size="md" rounded="xl" />
            <div className="truncate">
              <span className="text-lg font-black tracking-tight text-slate-900 block leading-none truncate">{companyName}</span>
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5 block truncate">{companyTagline}</span>
            </div>
          </div>

          {/* Navigation menus */}
          <nav className="flex-1 space-y-1">
            {filteredNavItems.map((item) => {
              const hasChildren = "children" in item && Array.isArray((item as any).children);
              const isSelected = activeView === item.id || 
                (hasChildren && (item as any).children.some((child: any) => activeView === child.id));

              if (hasChildren) {
                const isExpanded = !!expandedMenus[item.id];
                return (
                  <div key={item.id} className="space-y-0.5">
                    <button
                      onClick={() => {
                        setExpandedMenus(prev => {
                          const wasExpanded = !!prev[item.id];
                          return wasExpanded ? {} : { [item.id]: true };
                        });
                      }}
                      className={cn(
                        "w-full flex items-center justify-between px-3.5 py-3 rounded-xl transition-all group text-left cursor-pointer",
                        isSelected 
                          ? "bg-slate-50 text-slate-900 font-bold" 
                          : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                      )}
                    >
                      <div className="flex items-center gap-3">
                        <item.icon className={cn(
                          "w-5 h-5 transition-transform group-hover:scale-105 duration-200",
                          isSelected ? "text-slate-950" : "text-slate-400 group-hover:text-slate-700"
                        )} />
                        <span className="font-semibold text-sm">{t(item.label)}</span>
                      </div>
                      {isExpanded ? (
                        <ChevronDown className="w-4 h-4 text-slate-400 group-hover:text-slate-600 transition-colors" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-slate-600 transition-colors" />
                      )}
                    </button>
                    
                    {isExpanded && (
                      <div className="pl-4 space-y-0.5 mt-0.5 border-l-2 border-slate-100 ml-5 mb-1.5 animate-in slide-in-from-top-1 duration-150">
                        {(item as any).children.map((child: any) => {
                          const isChildActive = activeView === child.id;
                          return (
                            <button
                              key={child.id}
                              onClick={() => {
                                setActiveView(child.id as View);
                                if (window.innerWidth < 1024) setIsSidebarOpen(false);
                              }}
                              className={cn(
                                "w-full text-left px-3.5 py-2 rounded-lg text-[11px] font-bold uppercase tracking-wider transition-all cursor-pointer",
                                isChildActive 
                                  ? "bg-slate-950 text-white shadow-sm shadow-slate-950/10" 
                                  : "text-slate-400 hover:text-slate-800 hover:bg-slate-50"
                              )}
                            >
                              {t(child.label)}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <button
                  key={item.id}
                  onClick={() => {
                    setActiveView(item.id as View);
                    setExpandedMenus({});
                    if (window.innerWidth < 1024) setIsSidebarOpen(false);
                  }}
                  className={cn(
                    "w-full flex items-center gap-3 px-3.5 py-3 rounded-xl transition-all group cursor-pointer",
                    activeView === item.id 
                      ? "bg-slate-950 text-white shadow-md shadow-slate-950/15 font-semibold" 
                      : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                  )}
                >
                  <item.icon className={cn(
                    "w-5 h-5 transition-transform group-hover:scale-105 duration-200",
                    activeView === item.id ? "text-white" : "text-slate-400 group-hover:text-slate-700"
                  )} />
                  <span className="font-semibold text-sm">{t(item.label)}</span>
                </button>
              );
            })}
          </nav>

          {/* User Profile area inside sidebar bottom */}
          <div className="mt-auto space-y-4 pt-4 border-t border-slate-100">
            <div className="p-3.5 bg-slate-50 rounded-2xl flex items-center gap-3 border border-slate-100/50">
              <div className="w-8 h-8 rounded-full bg-slate-950 text-white flex items-center justify-center shadow-md shadow-slate-950/10">
                <ShieldCheck className="w-4 h-4 text-teal-400" />
              </div>
              <div>
                <p className="text-[10px] font-black uppercase text-slate-400 tracking-wider">{t("Access Badge")}</p>
                <p className="text-xs font-black text-slate-900 uppercase tracking-widest">{t(profile.role)}</p>
              </div>
            </div>
            
            <button 
              onClick={() => {
                setActiveView("profileView");
                setExpandedMenus({});
                if (window.innerWidth < 1024) setIsSidebarOpen(false);
              }}
              className="w-full flex items-center gap-3 px-2.5 py-2 rounded-2xl hover:bg-slate-50 border border-transparent hover:border-slate-200/70 transition-all text-left group cursor-pointer"
              title={t("View my polished profile card")}
            >
              <div className="w-10 h-10 rounded-xl bg-slate-100 overflow-hidden border border-slate-200 shrink-0 relative">
                <img 
                  src={profile.photoURL || user.photoURL || `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(profile.displayName || user.displayName || "avatar")}`} 
                  alt={profile.displayName || user.displayName || "User"} 
                  referrerPolicy="no-referrer" 
                  className="w-full h-full object-cover transition-transform group-hover:scale-110 duration-200"
                />
              </div>
              <div className="flex-1 overflow-hidden">
                <p className="text-xs font-black text-slate-900 truncate group-hover:text-indigo-700 transition-colors leading-snug">
                  {profile.displayName || user.displayName}
                </p>
                <p className="text-[10px] text-slate-500 truncate font-semibold font-mono leading-none mt-0.5">
                  {profile.email || user.email}
                </p>
              </div>
            </button>

            <button 
              onClick={handleLogout}
              className="w-full py-3 bg-red-50 hover:bg-red-100 hover:text-red-700 text-red-600 rounded-xl font-bold text-xs uppercase tracking-wider transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer border border-transparent hover:border-red-200"
            >
              <LogOut className="w-4 h-4" />
              {t("Sign Out Securely")}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 h-screen overflow-y-auto p-3 sm:p-5 lg:p-6 xl:p-8 pt-20 sm:pt-20 lg:pt-6 xl:pt-8 pb-28 lg:pb-10 bg-slate-50/30 print:p-0 print:bg-white print:h-auto print:overflow-visible">
        <div className="max-w-7xl mx-auto space-y-6">
          {/* Global Header Bar */}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-4 sm:px-6 sm:py-4 rounded-2xl border border-slate-100 shadow-sm print:hidden">
            <div>
              <h1 className="text-lg font-extrabold text-slate-900 tracking-tight">
                {t(activeView === "dashboard" ? "Dashboard" : 
                   activeView === "customerLedger" ? "Customer Ledger" :
                   activeView === "transactions" ? "Transactions" :
                   activeView === "counterSale" ? "Counter Sale" :
                   activeView === "counterSalesLedger" ? "Counter Sales Ledger" :
                   activeView === "newSale" ? "New Sale" :
                   activeView === "salesList" ? "Sales Ledger" :
                   activeView === "newEmployee" ? "New Employee" :
                   activeView === "employeesList" ? "Employees List" :
                   activeView === "employees" ? "Employees List" :
                   activeView === "salaryEntry" ? "Salary Entry" :
                   activeView === "salarySheet" ? "Salary Sheet" :
                   activeView === "addAttendance" ? "Add Attendance" :
                   activeView === "breakfastBoard" ? "Breakfast & Late Chart Board" :
                   activeView === "attendanceList" ? "Attendance List" :
                   activeView === "attendance" ? "Add Attendance" :
                   activeView === "newSupplier" ? "New Supplier" :
                   activeView === "suppliersList" ? "Suppliers List" :
                   activeView === "suppliers" ? "Suppliers List" :
                   activeView === "newPurchase" ? "New Purchase" :
                   activeView === "purchaseList" ? "Purchase List" :
                   activeView === "paySupplierDue" ? "Supplier Due Payment" :
                   activeView === "inventory" ? "Inventory Hub" :
                   activeView === "reports" ? "Reports" :
                   activeView === "settings" ? "Settings" : 
                   activeView === "usersList" ? "Users List" :
                   activeView === "rolesList" ? "Roles List" :
                   activeView === "auditTrail" ? "Audit Notifications" :
                   activeView === "newUser" ? "Pre-Register User" :
                   activeView === "profileView" ? "Profile View" : companyName)}
              </h1>
              <p className="text-[11px] text-slate-400 font-bold uppercase tracking-wider mt-0.5">
                {formatDate(new Date())}
              </p>
            </div>
            
            <div className="flex items-center gap-3 self-stretch sm:self-auto justify-between sm:justify-end">
              {/* Super Admin Live Activity Notifications Center */}
              {profile && (profile.role === "admin" || profile.role === "superadmin") && (
                <AdminNotificationCenter
                  currentUserId={user.uid}
                  userRole={profile.role}
                  onNavigateMenu={(menuId) => {
                    if (VALID_VIEWS.includes(menuId as View)) {
                      setActiveView(menuId as View);
                    }
                  }}
                />
              )}

              {/* Dark Mode Switcher Button */}
              <div className="bg-slate-50 p-1 rounded-xl border border-slate-200 flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setDarkMode(false)}
                  className={cn(
                    "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5",
                    !darkMode 
                      ? "bg-white text-slate-900 shadow-xs border border-slate-200/50" 
                      : "text-slate-400 hover:text-slate-200"
                  )}
                  title={t("Switch to Light Theme")}
                >
                  <Sun className="w-3.5 h-3.5 text-yellow-500" />
                  <span className="hidden sm:inline">{t("Light")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDarkMode(true)}
                  className={cn(
                    "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5",
                    darkMode 
                      ? "bg-[#d4af37] text-black shadow-xs font-black" 
                      : "text-slate-500 hover:text-slate-900"
                  )}
                  title={t("Switch to Golden Black Theme")}
                >
                  <Moon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t("Golden Black")}</span>
                </button>
              </div>

              {/* Language Switcher Button */}
              <div className="bg-slate-50 p-1 rounded-xl border border-slate-200 inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setLanguage("en")}
                  className={cn(
                    "px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer",
                    language === "en" 
                      ? "bg-white text-slate-900 shadow-xs border border-slate-200/50" 
                      : "text-slate-500 hover:text-slate-900"
                  )}
                >
                  English
                </button>
                <button
                  type="button"
                  onClick={() => setLanguage("bn")}
                  className={cn(
                    "px-3 py-1.5 text-xs font-bold rounded-lg transition-all font-sans cursor-pointer",
                    language === "bn" 
                      ? "bg-slate-950 text-white shadow-xs" 
                      : "text-slate-500 hover:text-slate-950"
                  )}
                >
                  বাংলা
                </button>
              </div>
            </div>
          </div>

          {/* Firestore Daily Quota Limit Banner */}
          {quotaBanner && (
            <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-rose-900 dark:text-rose-200 shadow-xs">
              <div className="flex items-start gap-3">
                <div className="p-2 bg-rose-100 dark:bg-rose-900/40 rounded-xl text-rose-600 dark:text-rose-400 shrink-0">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-bold tracking-tight">
                    {t("Firestore Free Daily Read Quota Reached")}
                  </p>
                  <p className="text-[11px] text-rose-700 dark:text-rose-300/80">
                    {t("Daily free tier database read units are exhausted and will reset automatically tomorrow. Cached records remain available locally.")}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] font-bold">
                    <a
                      href={quotaBanner.upgradeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline text-rose-800 dark:text-rose-200 hover:text-rose-950 inline-flex items-center gap-1"
                    >
                      {t("Open Firestore Database Console")}
                      <ArrowUpRight className="w-3 h-3" />
                    </a>
                    <a
                      href={quotaBanner.pricingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline text-rose-700 dark:text-rose-300 hover:text-rose-900 inline-flex items-center gap-1"
                    >
                      {t("View Spark / Enterprise Quota Details")}
                      <ArrowUpRight className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuotaBanner(null)}
                className="p-1.5 hover:bg-rose-100 dark:hover:bg-rose-900/40 rounded-lg text-rose-600 dark:text-rose-300 self-end sm:self-center cursor-pointer"
                aria-label="Dismiss"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Offline Fallback Alert Banner */}
          {isOffline && (
            <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-amber-900 dark:text-amber-200 shadow-xs">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-amber-100 dark:bg-amber-900/40 rounded-xl text-amber-600 dark:text-amber-400 shrink-0">
                  <CloudOff className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs font-bold tracking-tight">
                    {t("IndexedDB Local Storage Active (Offline Mode)")}
                  </p>
                  <p className="text-[11px] text-amber-700 dark:text-amber-300/80 mt-0.5">
                    {t("The database server is unreachable. Transactions and sales are securely stored in your browser's local IndexedDB and will auto-sync when online.")}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 self-stretch sm:self-auto justify-end">
                <button
                  type="button"
                  onClick={() => setShowStorageModal(true)}
                  className="px-3 py-1.5 bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/40 dark:hover:bg-amber-900/60 text-amber-900 dark:text-amber-200 rounded-xl text-xs font-bold transition-all cursor-pointer"
                >
                  {t("Storage Details")}
                </button>
                <button
                  type="button"
                  onClick={handleManualSync}
                  disabled={isSyncing}
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-xs disabled:opacity-50"
                >
                  <RefreshCw className={cn("w-3.5 h-3.5", isSyncing && "animate-spin")} />
                  {t("Retry Sync")}
                </button>
              </div>
            </div>
          )}

          {/* Sync Feedback Toast */}
          <AnimatePresence>
            {syncFeedback && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className={cn(
                  "p-3.5 rounded-xl text-xs font-semibold flex items-center justify-between gap-3 shadow-md border",
                  syncFeedback.type === "success" 
                    ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800" 
                    : syncFeedback.type === "error"
                    ? "bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800"
                    : "bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800"
                )}
              >
                <div className="flex items-center gap-2">
                  {syncFeedback.type === "success" ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : syncFeedback.type === "error" ? (
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  ) : (
                    <RefreshCw className="w-4 h-4 text-sky-600 animate-spin shrink-0" />
                  )}
                  <span>{t(syncFeedback.message)}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSyncFeedback(null)}
                  className="p-1 hover:bg-black/5 dark:hover:bg-white/5 rounded text-current opacity-70 hover:opacity-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence mode="wait">
            <motion.div
              key={activeView}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.15, ease: "easeOut" }}
            >
              <Suspense
                fallback={
                  <div className="flex items-center justify-center py-24">
                    <div className="w-8 h-8 border-4 border-slate-200 border-t-rose-500 rounded-full animate-spin" />
                  </div>
                }
              >
               {rolesLoaded && !hasAccessToView(activeView) && (
                 <div className="bg-white border border-rose-200 rounded-3xl p-10 text-center space-y-3 shadow-sm">
                   <ShieldCheck className="w-10 h-10 text-rose-500 mx-auto" />
                   <h3 className="text-lg font-black text-slate-900">{t("Access Restricted")}</h3>
                   <p className="text-xs text-slate-500 max-w-md mx-auto">
                     {t("You do not have permission to view this section. Please contact your Super Administrator.")}
                   </p>
                 </div>
               )}
              {activeView === "dashboard" && hasAccessToView("dashboard") && (
                <Dashboard 
                  user={user} 
                  role={profile.role}
                  canViewAmounts={canProfileViewAllAmounts(profile, customRoles, user?.email || undefined)}
                  onNavigate={(view, extra) => {
                    if (view === "transactions" && extra?.activeTab) {
                      setInitialActiveTab(extra.activeTab);
                    }
                    if (view === "newSale") {
                      setSalesEditDate(""); // clear edit date for new sale
                    }
                    setActiveView(view);
                  }}
                />
              )}
              {activeView === "transactions" && hasAccessToView("transactions") && (
                <Transactions 
                  user={user} 
                  role={profile.role}
                  canViewAmounts={canProfileViewAllAmounts(profile, customRoles, user?.email || undefined)}
                  initialActiveTab={initialActiveTab}
                  onClearInitialActiveTab={() => setInitialActiveTab("income")}
                />
              )}
              {activeView === "customerLedger" && hasAccessToView("customerLedger") && (
                <CustomerLedger 
                  user={user} 
                  role={profile.role} 
                  onNavigateToCounterSale={() => setActiveView("counterSale")}
                />
              )}
              {activeView === "counterSale" && hasAccessToView("counterSale") && (
                <CounterSaleView 
                  user={user} 
                  role={profile.role} 
                  initialTab="entry"
                  onNavigateToStaffSales={() => setActiveView("newSale")}
                  onNavigateToSalesLedger={() => setActiveView("counterSalesLedger")}
                  onNavigateToCustomerLedger={() => setActiveView("customerLedger")}
                />
              )}
              {activeView === "counterSalesLedger" && hasAccessToView("counterSalesLedger") && (
                <CounterSaleView 
                  user={user} 
                  role={profile.role} 
                  initialTab="register"
                  onNavigateToStaffSales={() => setActiveView("newSale")}
                  onNavigateToSalesLedger={() => setActiveView("counterSalesLedger")}
                  onNavigateToCustomerLedger={() => setActiveView("customerLedger")}
                />
              )}
              {activeView === "newSale" && hasAccessToView("newSale") && (
                <NewSale 
                  user={user} 
                  role={profile.role} 
                  editDate={salesEditDate} 
                  onClearEditDate={() => setSalesEditDate("")} 
                  onSaveSuccess={() => setActiveView("salesList")}
                />
              )}
              {activeView === "salesList" && hasAccessToView("salesList") && (
                <SalesList 
                  user={user} 
                  role={profile.role} 
                  onEditSales={(date) => {
                    setSalesEditDate(date);
                    setActiveView("newSale");
                  }} 
                  onNavigateToNewSale={() => {
                    setSalesEditDate(""); // clear edit date to register fresh sale
                    setActiveView("newSale");
                  }}
                />
              )}
              {activeView === "newEmployee" && hasAccessToView("newEmployee") && (
                <div key="new-employee">
                  <Employees 
                    user={user} 
                    role={profile.role}
                    canViewAmounts={canProfileViewAllAmounts(profile, customRoles, user?.email || undefined)}
                    mode="new"
                    onSuccess={() => setActiveView("employeesList")}
                  />
                </div>
              )}
              {activeView === "employeesList" && hasAccessToView("employeesList") && (
                <div key="employees-list">
                  <Employees 
                    user={user} 
                    role={profile.role}
                    canViewAmounts={canProfileViewAllAmounts(profile, customRoles, user?.email || undefined)}
                    mode="list"
                  />
                </div>
              )}
              {activeView === "employees" && hasAccessToView("employees") && (
                <div key="employees-fallback">
                  <Employees 
                    user={user} 
                    role={profile.role}
                    canViewAmounts={canProfileViewAllAmounts(profile, customRoles, user?.email || undefined)}
                    mode="list"
                  />
                </div>
              )}
              {activeView === "salaryEntry" && hasAccessToView("salaryEntry") && (
                <SalaryEntry 
                  user={user} 
                  role={profile.role}
                  canViewAmounts={canProfileViewAllAmounts(profile, customRoles, user?.email || undefined)}
                />
              )}
              {activeView === "salarySheet" && hasAccessToView("salarySheet") && (
                <SalarySheet 
                  user={user} 
                  role={profile.role}
                  canViewAmounts={canProfileViewAllAmounts(profile, customRoles, user?.email || undefined)}
                />
              )}
              {activeView === "addAttendance" && hasAccessToView("addAttendance") && (
                <div key="add-attendance">
                  <Attendance 
                    user={user} 
                    role={profile.role} 
                    mode="add"
                    onSuccess={() => setActiveView("attendanceList")} 
                  />
                </div>
              )}
              {activeView === "breakfastBoard" && hasAccessToView("breakfastBoard") && (
                <div key="attendance-breakfast-board">
                  <Attendance 
                    user={user} 
                    role={profile.role} 
                    mode="breakfastBoard" 
                    onSuccess={() => setActiveView("attendanceList")}
                  />
                </div>
              )}
              {activeView === "attendanceList" && hasAccessToView("attendanceList") && (
                <div key="attendance-list">
                  <Attendance 
                    user={user} 
                    role={profile.role} 
                    mode="list" 
                  />
                </div>
              )}
              {activeView === "attendance" && hasAccessToView("attendance") && (
                <div key="attendance-fallback">
                  <Attendance 
                    user={user} 
                    role={profile.role} 
                    mode="add" 
                  />
                </div>
              )}
              {activeView === "newSupplier" && hasAccessToView("newSupplier") && (
                <div key="new-supplier">
                  <Suppliers 
                    user={user} 
                    role={profile.role} 
                    mode="new"
                    onSuccess={() => setActiveView("suppliersList")} 
                  />
                </div>
              )}
              {activeView === "suppliersList" && hasAccessToView("suppliersList") && (
                <div key="suppliers-list">
                  <Suppliers 
                    user={user} 
                    role={profile.role} 
                    mode="list" 
                  />
                </div>
              )}
              {activeView === "suppliers" && hasAccessToView("suppliers") && (
                <div key="suppliers-fallback">
                  <Suppliers 
                    user={user} 
                    role={profile.role} 
                    mode="list" 
                  />
                </div>
              )}
              {activeView === "newPurchase" && hasAccessToView("newPurchase") && (
                <div key="new-purchase">
                  <Purchase 
                    user={user} 
                    role={profile.role} 
                    mode="new"
                    onSuccess={() => setActiveView("purchaseList")} 
                  />
                </div>
              )}
              {activeView === "purchaseList" && hasAccessToView("purchaseList") && (
                <div key="purchase-list">
                  <Purchase 
                    user={user} 
                    role={profile.role} 
                    mode="list" 
                  />
                </div>
              )}
              {activeView === "paySupplierDue" && hasAccessToView("paySupplierDue") && (
                <div key="pay-supplier-due">
                  <Purchase 
                    user={user} 
                    role={profile.role} 
                    mode="payDue"
                    onSuccess={() => setActiveView("purchaseList")} 
                  />
                </div>
              )}
              {activeView === "inventory" && hasAccessToView("inventory") && <Inventory user={user} role={profile.role} />}
              {activeView === "reports" && hasAccessToView("reports") && (
                <Reports 
                  user={user} 
                  role={profile.role} 
                  allowedReports={resolveUserAllowedReports(profile, customRoles, user?.email || undefined)}
                />
              )}
              {activeView === "settings" && hasAccessToView("settings") && <Settings user={user} role={profile.role} />}
              {activeView === "auditTrail" && hasAccessToView("auditTrail") && (
                <AuditTrail 
                  currentUserId={user.uid} 
                  userRole={profile.role} 
                  onNavigateMenu={(menuId) => {
                    if (VALID_VIEWS.includes(menuId as View)) {
                      setActiveView(menuId as View);
                    }
                  }}
                />
              )}
              {(activeView === "newUser" || activeView === "usersList" || activeView === "rolesList" || activeView === "profileView") && hasAccessToView(activeView) && (
                <UsersManager 
                  user={user} 
                  role={profile.role} 
                  activeSubView={activeView as any}
                  onSelectView={(v) => setActiveView(v as View)}
                  onProfileUpdated={async () => {
                    const pRef = doc(db, "users", user.uid);
                    const snap = await getDoc(pRef);
                    if (snap.exists()) setProfile(snap.data() as UserProfile);
                  }}
                />
              )}
              </Suspense>
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* IndexedDB Local Storage Diagnostics & Management Modal */}
      <AnimatePresence>
        {showStorageModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="bg-white dark:bg-zinc-900 max-w-lg w-full rounded-2xl border border-slate-200 dark:border-zinc-800 shadow-2xl p-6 space-y-6 relative overflow-hidden"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-100 dark:border-indigo-900/30">
                    <Database className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-neutral-100">
                      {t("IndexedDB Local Storage Fallback")}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-neutral-400">
                      Database: <span className="font-mono font-semibold" data-no-translate="true">modern_pos_offline_db</span> (v1)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowStorageModal(false)}
                  className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-neutral-200 rounded-xl transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Status and Metric Cards */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 bg-slate-50 dark:bg-zinc-800 rounded-xl border border-slate-100 dark:border-zinc-800">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">{t("Cached Transactions")}</p>
                    <ReceiptIndianRupee className="w-4 h-4 text-slate-400" />
                  </div>
                  <p className="text-xl font-black text-slate-900 dark:text-neutral-100 mt-1 font-mono">
                    {offlineStats.transactionsCount}
                  </p>
                  <p className="text-[10px] text-slate-500 mt-0.5">{t("In indexeddb: transactions")}</p>
                </div>

                <div className="p-3.5 bg-slate-50 dark:bg-zinc-800 rounded-xl border border-slate-100 dark:border-zinc-800">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">{t("Cached Daily Sales")}</p>
                    <ShoppingCart className="w-4 h-4 text-slate-400" />
                  </div>
                  <p className="text-xl font-black text-slate-900 dark:text-neutral-100 mt-1 font-mono">
                    {offlineStats.salesCount}
                  </p>
                  <p className="text-[10px] text-slate-500 mt-0.5">{t("In indexeddb: sales_records")}</p>
                </div>

                <div className="p-3.5 bg-slate-50 dark:bg-zinc-800 rounded-xl border border-slate-100 dark:border-zinc-800">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">{t("Pending Sync Queue")}</p>
                    <RefreshCw className={cn("w-4 h-4", offlineStats.pendingSyncCount > 0 ? "text-amber-500" : "text-slate-400")} />
                  </div>
                  <p className={cn(
                    "text-xl font-black mt-1 font-mono",
                    offlineStats.pendingSyncCount > 0 ? "text-amber-600 dark:text-amber-400" : "text-slate-900 dark:text-neutral-100"
                  )}>
                    {offlineStats.pendingSyncCount}
                  </p>
                  <p className="text-[10px] text-slate-500 mt-0.5">{t("Offline mutations queued")}</p>
                </div>

                <div className="p-3.5 bg-slate-50 dark:bg-zinc-800 rounded-xl border border-slate-100 dark:border-zinc-800">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">{t("Storage Engine")}</p>
                    <HardDrive className="w-4 h-4 text-emerald-500" />
                  </div>
                  <p className="text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                    {offlineStats.isStorageReady ? t("Active & Healthy") : t("Initializing...")}
                  </p>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    {offlineStats.lastSyncTime ? t(`Synced: ${formatDate(new Date(offlineStats.lastSyncTime))}`) : t("Sync pending")}
                  </p>
                </div>
              </div>

              {/* Status explanation */}
              <div className="p-3.5 bg-slate-50 dark:bg-zinc-950 rounded-xl border border-slate-200 dark:border-zinc-800 space-y-1.5 text-xs text-slate-600 dark:text-neutral-400">
                <p className="font-bold text-slate-800 dark:text-neutral-200">
                  {t("Offline Fallback Guarantee:")}
                </p>
                <p className="leading-relaxed">
                  {t("When internet connectivity or Firestore cloud services are unreachable or restricted, all transaction entries, sales records, and ledger mutations remain 100% durable in IndexedDB and are queued for automatic background replication once connectivity is restored.")}
                </p>
              </div>

              {/* Action Buttons */}
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={handleManualSync}
                  disabled={isSyncing}
                  className="w-full py-2.5 bg-slate-950 dark:bg-[#d4af37] dark:text-black text-white hover:bg-slate-800 font-bold text-xs uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md disabled:opacity-50"
                >
                  <RefreshCw className={cn("w-4 h-4", isSyncing && "animate-spin")} />
                  <span>{isSyncing ? t("Synchronizing with Firestore...") : t("Synchronize with Cloud Firestore")}</span>
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleTestOfflineWrite}
                    className="py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-neutral-200 font-semibold text-xs rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t("Test Offline Write")}</span>
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      if (window.confirm(t("Are you sure you want to clear the pending sync queue?"))) {
                        await clearAllPendingSyncQueue();
                        await refreshStorageStats();
                        setSyncFeedback({ type: "info", message: t("Pending sync queue reset.") });
                      }
                    }}
                    className="py-2.5 bg-slate-100 hover:bg-red-50 hover:text-red-600 dark:bg-zinc-800 dark:hover:bg-red-950/40 text-slate-600 dark:text-neutral-300 font-semibold text-xs rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <span>{t("Clear Sync Queue")}</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Mobile Bottom Quick Navigation Bar */}
      <nav 
        id="mobile-bottom-nav" 
        className="lg:hidden fixed bottom-0 left-0 right-0 h-16 bg-white/95 border-t border-slate-200/90 z-30 flex items-center justify-around px-1 shadow-2xl print:hidden safe-area-bottom backdrop-blur-md"
      >
        <button
          type="button"
          onClick={() => {
            setActiveView("dashboard");
            setIsSidebarOpen(false);
          }}
          className={cn(
            "flex flex-col items-center justify-center flex-1 py-1.5 px-1 transition-all rounded-xl cursor-pointer",
            activeView === "dashboard" ? "text-blue-600 font-extrabold" : "text-slate-500 hover:text-slate-800"
          )}
        >
          <LayoutDashboard className="w-5 h-5 mb-0.5" />
          <span className="text-[10px] tracking-tight leading-none">{t("Dashboard")}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveView("newSale");
            setIsSidebarOpen(false);
          }}
          className={cn(
            "flex flex-col items-center justify-center flex-1 py-1.5 px-1 transition-all rounded-xl cursor-pointer",
            activeView === "newSale" ? "text-blue-600 font-extrabold" : "text-slate-500 hover:text-slate-800"
          )}
        >
          <ShoppingCart className="w-5 h-5 mb-0.5" />
          <span className="text-[10px] tracking-tight leading-none">{t("New Sale")}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveView("transactions");
            setIsSidebarOpen(false);
          }}
          className={cn(
            "flex flex-col items-center justify-center flex-1 py-1.5 px-1 transition-all rounded-xl cursor-pointer",
            activeView === "transactions" ? "text-blue-600 font-extrabold" : "text-slate-500 hover:text-slate-800"
          )}
        >
          <ArrowUpDown className="w-5 h-5 mb-0.5" />
          <span className="text-[10px] tracking-tight leading-none">{t("Transactions")}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveView("salesList");
            setIsSidebarOpen(false);
          }}
          className={cn(
            "flex flex-col items-center justify-center flex-1 py-1.5 px-1 transition-all rounded-xl cursor-pointer",
            activeView === "salesList" ? "text-blue-600 font-extrabold" : "text-slate-500 hover:text-slate-800"
          )}
        >
          <FileText className="w-5 h-5 mb-0.5" />
          <span className="text-[10px] tracking-tight leading-none">{t("Sales Ledger")}</span>
        </button>

        <button
          type="button"
          onClick={() => setIsSidebarOpen(prev => !prev)}
          className={cn(
            "flex flex-col items-center justify-center flex-1 py-1.5 px-1 transition-all rounded-xl cursor-pointer",
            isSidebarOpen ? "text-blue-600 font-extrabold" : "text-slate-500 hover:text-slate-800"
          )}
        >
          <Menu className="w-5 h-5 mb-0.5" />
          <span className="text-[10px] tracking-tight leading-none">{t("Menu")}</span>
        </button>
      </nav>
    </div>
  );
}

