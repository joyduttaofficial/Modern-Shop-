import React, { useState, useEffect } from "react";
import { User } from "firebase/auth";
import { collection, onSnapshot, addDoc, deleteDoc, doc, query, orderBy, setDoc, getDocs } from "firebase/firestore";
import { db, OperationType, handleFirestoreError, updateDoc } from "@/src/lib/firebase";
import { Category, Bank, TransactionType, UserRole, UserProfile, Transaction } from "@/src/types";
import { cn, compressLogoImage } from "@/src/lib/utils";
import { Plus, Trash2, Landmark, Tag, Briefcase, PlusCircle, LayoutGrid, Users, ShieldAlert, Archive, Download, FileText, Database, RefreshCw, CheckCircle2, Upload, Image, Pencil, Check, X } from "lucide-react";
import { format } from "date-fns";
import { exportStructuredPdf, PdfTableColumn, PdfCellInput } from "@/src/lib/pdfExport";
import { clearAllOfflineData } from "@/src/lib/indexedDbFallback";
import SupabaseSqlHub from "./SupabaseSqlHub";
import AppLogo, { defaultStoreLogo } from "./AppLogo";
import { isSuperAdminUser } from "@/src/lib/activityLogger";
import { isSupabaseConfigured } from "@/src/lib/supabase";
import { saveCompanySettingsToSupabase } from "@/src/lib/supabaseDb";
import { computeTopCategories } from "@/src/lib/categoryRanking";
import { computeAllBanksSummary, computeBankAccountSummary } from "@/src/lib/bankCalculations";

export default function Settings({ user, role }: { user: User; role: UserRole }) {
  const isSuperAdmin = isSuperAdminUser(role, user?.email || undefined);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(false);

  // Form State
  const [catName, setCatName] = useState("");
  const [isWiping, setIsWiping] = useState(false);

  const handleWipeDatabase = async () => {
    if (!isSuperAdmin) {
      alert("Only Super Admin can perform a system reset.");
      return;
    }
    const confirm1 = confirm("⚠️ DANGER ZONE: Are you sure you want to remove ALL demo data? This will permanently wipe all Employees, Transactions, Attendance logs, Bank balances, Suppliers, Purchases, Products, Stock Ledger, and Custom Categories. This action cannot be undone!");
    if (!confirm1) return;

    const confirm2 = confirm("Please confirm once more. Click 'OK' to proceed with wiping the database and seeding a clean blank slate.");
    if (!confirm2) return;

    setIsWiping(true);
    try {
      // 1. Fetch & delete Transactions
      const txSnap = await getDocs(collection(db, "transactions"));
      await Promise.all(txSnap.docs.map(d => deleteDoc(doc(db, "transactions", d.id))));

      // 2. Fetch & delete Employees
      const empSnap = await getDocs(collection(db, "employees"));
      await Promise.all(empSnap.docs.map(d => deleteDoc(doc(db, "employees", d.id))));

      // 3. Fetch & delete Attendance
      const attSnap = await getDocs(collection(db, "attendance"));
      await Promise.all(attSnap.docs.map(d => deleteDoc(doc(db, "attendance", d.id))));

      // 4. Fetch & delete Banks
      const bankSnap = await getDocs(collection(db, "banks"));
      await Promise.all(bankSnap.docs.map(d => deleteDoc(doc(db, "banks", d.id))));

      // 5. Fetch & delete Categories
      const catSnap = await getDocs(collection(db, "categories"));
      await Promise.all(catSnap.docs.map(d => deleteDoc(doc(db, "categories", d.id))));

      // 6. Fetch & delete Purchases
      const purchaseSnap = await getDocs(collection(db, "purchases"));
      await Promise.all(purchaseSnap.docs.map(d => deleteDoc(doc(db, "purchases", d.id))));

      // 7. Fetch & delete Suppliers
      const supplierSnap = await getDocs(collection(db, "suppliers"));
      await Promise.all(supplierSnap.docs.map(d => deleteDoc(doc(db, "suppliers", d.id))));

      // 8. Fetch & delete Supplier Transactions
      const sTxSnap = await getDocs(collection(db, "supplierTransactions"));
      await Promise.all(sTxSnap.docs.map(d => deleteDoc(doc(db, "supplierTransactions", d.id))));

      // 9. Fetch & delete Products
      const prodSnap = await getDocs(collection(db, "products"));
      await Promise.all(prodSnap.docs.map(d => deleteDoc(doc(db, "products", d.id))));

      // 10. Fetch & delete Stock Ledger
      const stockSnap = await getDocs(collection(db, "stockLedger"));
      await Promise.all(stockSnap.docs.map(d => deleteDoc(doc(db, "stockLedger", d.id))));

      // 11. Clear local offline IndexedDB cache
      await clearAllOfflineData();

      // Seed Default Blank Slate (Categories & Default Cash bank)
      const defaultCats = [
        { name: "Previous Cash", type: "income" },
        { name: "Opening Balance", type: "income" },
        { name: "Retail Sales", type: "income" },
        { name: "Wholesale Sales", type: "income" },
        { name: "Rent", type: "expense" },
        { name: "Electricity", type: "expense" },
        { name: "Staff Salary", type: "expense" },
        { name: "Employee Advance", type: "expense" },
        { name: "Employee", type: "expense" },
        { name: "Food", type: "expense" },
        { name: "Courier", type: "expense" }
      ];
      await Promise.all(defaultCats.map(cat => addDoc(collection(db, "categories"), cat)));

      await addDoc(collection(db, "banks"), { 
        name: "Cash", 
        balance: 0,
        initialBalance: 0,
        lastUpdated: new Date().toISOString()
      });

      alert("All demo or mock data has been successfully wiped, and a clean blank slate (standard categories and default Cash account) has been seeded!");
    } catch (e) {
      handleFirestoreError(e, OperationType.DELETE, "all-collections");
    } finally {
      setIsWiping(false);
    }
  };
  const [catType, setCatType] = useState<TransactionType>("income");
  const [bankName, setBankName] = useState("");
  const [bankBalance, setBankBalance] = useState("");
  const [editingBankId, setEditingBankId] = useState<string | null>(null);
  const [editingBankName, setEditingBankName] = useState("");
  const [editingBankBalance, setEditingBankBalance] = useState("");
  const [isSavingBank, setIsSavingBank] = useState(false);

  // Company Branding States
  const [companyName, setCompanyName] = useState("Modern Cloth Store");
  const [companyTagline, setCompanyTagline] = useState("Since : 1983 - POS & Inventory");
  const [companyLogoUrl, setCompanyLogoUrl] = useState("");
  const [companyPhone, setCompanyPhone] = useState("+880 1234 567890");
  const [companyEmail, setCompanyEmail] = useState("info@modernmanager.com");
  const [companyAddress, setCompanyAddress] = useState("Dhaka, Bangladesh");
  const [companyPoweredBy, setCompanyPoweredBy] = useState("Powered by ModernManager");
  const [showPoweredBy, setShowPoweredBy] = useState(true);
  const [isUpdatingBranding, setIsUpdatingBranding] = useState(false);
  const [brandingSuccess, setBrandingSuccess] = useState(false);

  // Logo file upload states and handlers
  const [dragActive, setDragActive] = useState(false);

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    const file = e.dataTransfer.files?.[0];
    if (!file) return;

    try {
      const optimizedLogo = await compressLogoImage(file);
      if (optimizedLogo) {
        setCompanyLogoUrl(optimizedLogo);
      }
    } catch (err: any) {
      alert(err?.message || "Please upload a valid image file (PNG, JPG, SVG, WEBP).");
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const optimizedLogo = await compressLogoImage(file);
      if (optimizedLogo) {
        setCompanyLogoUrl(optimizedLogo);
      }
    } catch (err: any) {
      alert(err?.message || "Please upload a valid image file (PNG, JPG, SVG, WEBP).");
    } finally {
      e.target.value = "";
    }
  };

  // Departments & Employee ID Rule State
  const [departmentsList, setDepartmentsList] = useState<{ id?: string; name: string }[]>([]);
  const [deptName, setDeptName] = useState("");
  const [idPrefixInput, setIdPrefixInput] = useState("MCS");
  const [isUpdatingIdRules, setIsUpdatingIdRules] = useState(false);
  const [idRulesSuccess, setIdRulesSuccess] = useState(false);

  // Attendance Settings
  const [lateThreshold, setLateThreshold] = useState("10:00");
  const [lunchDurationLimit, setLunchDurationLimit] = useState(60);
  const [halfDayThreshold, setHalfDayThreshold] = useState("11:30");
  const [breakfastAllowanceAmount, setBreakfastAllowanceAmount] = useState<number>(20);
  const [deductBreakfastOnLate, setDeductBreakfastOnLate] = useState<boolean>(true);
  const [deductBreakfastOnAbsent, setDeductBreakfastOnAbsent] = useState<boolean>(true);
  const [gracePeriodMinutes, setGracePeriodMinutes] = useState<number>(0);
  const [isUpdatingSettings, setIsUpdatingSettings] = useState(false);
  const [settingsSuccess, setSettingsSuccess] = useState(false);

  // Backup & Archival States/Functions
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [scanning, setScanning] = useState(false);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportingFull, setExportingFull] = useState(false);

  const scanDataPools = async () => {
    setScanning(true);
    try {
      const pools = [
        "transactions",
        "employees",
        "attendance",
        "suppliers",
        "purchases",
        "supplierTransactions",
        "banks",
        "categories",
        "departments"
      ];
      const newCounts: Record<string, number> = {};
      for (const col of pools) {
        const snap = await getDocs(collection(db, col));
        newCounts[col] = snap.size;
      }
      setCounts(newCounts);
    } catch (e) {
      console.warn("Error scanning pools:", e);
    } finally {
      setScanning(false);
    }
  };

  const downloadCSV = (colName: string, filename: string, data: any[]) => {
    if (data.length === 0) {
      alert("No records found in this data pool to export.");
      return;
    }
    
    let headers: string[] = [];
    let rowMapper: (item: any) => string[] = () => [];
    
    if (colName === "transactions") {
      headers = ["Date", "Type", "Category", "Sub-Category", "Amount (BDT)", "Payment Method", "Created By", "Employee ID", "Notes"];
      rowMapper = (item) => [
        item.date ? item.date : "",
        item.type || "",
        item.category || "",
        item.subCategory || "",
        String(item.amount || 0),
        item.paymentMethod || "",
        item.createdBy || "",
        item.employeeId || "",
        (item.notes || "").replace(/"/g, '""')
      ];
    } else if (colName === "employees") {
      headers = ["Employee ID / Code", "Name", "Role", "Salary (BDT)", "Status", "Joined Date"];
      rowMapper = (item) => [
        item.id || item.employeeId || "",
        item.name || "",
        item.role || "",
        String(item.salary || 0),
        item.status || "",
        item.joinedDate ? item.joinedDate : ""
      ];
    } else if (colName === "attendance") {
      headers = ["Date", "Employee ID", "Employee Name", "Status", "Check-In", "Check-Out", "Lunch Out", "Lunch In", "Notes"];
      rowMapper = (item) => [
        item.date ? item.date.split("T")[0] : "",
        item.employeeId || "",
        item.employeeName || "",
        item.status || "",
        item.checkIn || "",
        item.checkOut || "",
        item.lunchOut || "",
        item.lunchIn || "",
        (item.notes || "").replace(/"/g, '""')
      ];
    } else if (colName === "suppliers") {
      headers = ["Code", "Name", "Mobile", "Email", "Country", "Address", "Opening Balance", "Total Amount", "Purchase Due", "Advance Amount", "Status"];
      rowMapper = (item) => [
        item.code || "",
        item.name || "",
        item.mobile || "",
        item.email || "",
        item.country || "",
        (item.address || "").replace(/"/g, '""'),
        String(item.openingBalance || 0),
        String(item.totalAmount || 0),
        String(item.purchaseDue || 0),
        String(item.advanceAmount || 0),
        item.status || ""
      ];
    } else if (colName === "purchases") {
      headers = ["Date", "Ref No", "Supplier Name", "Total Amount (BDT)", "Paid Amount (BDT)", "Due Amount (BDT)", "Payment Method", "Notes", "Created At"];
      rowMapper = (item) => [
        item.date || "",
        item.refNo || "",
        item.supplierName || "",
        String(item.totalAmount || 0),
        String(item.paidAmount || 0),
        String(item.dueAmount || 0),
        item.paymentMethod || "",
        (item.notes || "").replace(/"/g, '""'),
        item.createdAt ? item.createdAt : ""
      ];
    } else if (colName === "supplierTransactions") {
      headers = ["Date", "Supplier ID", "Type", "Ref No", "Total Amount (BDT)", "Paid Amount (BDT)", "Due Amount (BDT)", "Payment Method", "Notes"];
      rowMapper = (item) => [
        item.date ? item.date : "",
        item.supplierId || "",
        item.type || "",
        item.refNo || "",
        String(item.totalAmount || 0),
        String(item.paidAmount || 0),
        String(item.dueAmount || 0),
        item.paymentMethod || "",
        (item.notes || "").replace(/"/g, '""')
      ];
    } else if (colName === "banks") {
      headers = ["Account Name", "Current Balance (BDT)", "Last Updated"];
      rowMapper = (item) => [
        item.name || "",
        String(item.balance || 0),
        item.lastUpdated ? item.lastUpdated : ""
      ];
    } else if (colName === "categories") {
      headers = ["Category Name", "Transaction Type"];
      rowMapper = (item) => [
        item.name || "",
        item.type || ""
      ];
    } else if (colName === "departments") {
      headers = ["Department Name"];
      rowMapper = (item) => [
        item.name || ""
      ];
    }

    const csvContent = [
      headers.join(","),
      ...data.map(item => rowMapper(item).map(val => `"${val}"`).join(","))
    ].join("\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `${filename}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const downloadPDF2 = async (colName: string, title: string, data: any[]) => {
    if (data.length === 0) {
      alert("No records found in this data pool to export.");
      return;
    }

    let columns: PdfTableColumn[] = [];
    let rows: PdfCellInput[][] = [];

    if (colName === "transactions") {
      columns = [
        { header: "Date", mono: true },
        { header: "Type", align: "center" },
        { header: "Category" },
        { header: "Sub-Category" },
        { header: "Amount", align: "right", mono: true },
        { header: "Payment" },
        { header: "Created By" },
      ];
      rows = data.map((item) => [
        item.date ? item.date.substring(0, 10) : "",
        { text: (item.type || "").toUpperCase(), bold: true, align: "center" },
        item.category || "",
        item.subCategory || "--",
        { text: `৳${Number(item.amount || 0).toLocaleString()}`, bold: true },
        item.paymentMethod || "",
        item.createdBy || "",
      ]);
    } else if (colName === "employees") {
      columns = [
        { header: "ID", mono: true },
        { header: "Name" },
        { header: "Role" },
        { header: "Salary", align: "right", mono: true },
        { header: "Status", align: "center" },
        { header: "Joined", mono: true },
      ];
      rows = data.map((item) => [
        item.id || item.employeeId || "",
        { text: item.name || "", bold: true },
        item.role || "",
        { text: `৳${Number(item.salary || 0).toLocaleString()}`, bold: true },
        { text: (item.status || "").toUpperCase(), align: "center" },
        item.joinedDate ? item.joinedDate.substring(0, 10) : "",
      ]);
    } else if (colName === "attendance") {
      columns = [
        { header: "Date", mono: true },
        { header: "Name" },
        { header: "Status", align: "center" },
        { header: "Check-In", align: "center", mono: true },
        { header: "Check-Out", align: "center", mono: true },
        { header: "Lunch Duration", align: "center" },
      ];
      rows = data.map((item) => {
        let lDur = "--";
        if (item.lunchOut && item.lunchIn) {
          try {
            const [oH, oM] = item.lunchOut.split(":").map(Number);
            const [iH, iM] = item.lunchIn.split(":").map(Number);
            const diff = iH * 60 + iM - (oH * 60 + oM);
            lDur = diff > 0 ? `${diff} mins` : "--";
          } catch {}
        }
        return [
          item.date ? item.date.split("T")[0] : "",
          { text: item.employeeName || "", bold: true },
          { text: (item.status || "").toUpperCase(), align: "center" },
          item.checkIn || "--:--",
          item.checkOut || "--:--",
          lDur,
        ];
      });
    } else if (colName === "suppliers") {
      columns = [
        { header: "Code", mono: true },
        { header: "Supplier Name" },
        { header: "Mobile", mono: true },
        { header: "Country" },
        { header: "Purchase Due", align: "right", mono: true },
        { header: "Status", align: "center" },
      ];
      rows = data.map((item) => [
        item.code || "",
        { text: item.name || "", bold: true, subtext: item.address || undefined },
        item.mobile || "",
        item.country || "",
        { text: `৳${Number(item.purchaseDue || 0).toLocaleString()}`, bold: true },
        { text: (item.status || "").toUpperCase(), align: "center" },
      ]);
    } else if (colName === "purchases") {
      columns = [
        { header: "Date", mono: true },
        { header: "Ref No", mono: true },
        { header: "Supplier" },
        { header: "Total", align: "right", mono: true },
        { header: "Paid", align: "right", mono: true },
        { header: "Due", align: "right", mono: true },
        { header: "Payment" },
      ];
      rows = data.map((item) => [
        item.date || "",
        item.refNo || "",
        { text: item.supplierName || "", bold: true },
        { text: `৳${Number(item.totalAmount || 0).toLocaleString()}`, bold: true },
        { text: `৳${Number(item.paidAmount || 0).toLocaleString()}`, color: "#047857" },
        { text: `৳${Number(item.dueAmount || 0).toLocaleString()}`, color: "#be123c" },
        item.paymentMethod || "",
      ]);
    } else if (colName === "supplierTransactions") {
      columns = [
        { header: "Date", mono: true },
        { header: "Type", align: "center" },
        { header: "Ref No", mono: true },
        { header: "Total", align: "right", mono: true },
        { header: "Paid", align: "right", mono: true },
        { header: "Due", align: "right", mono: true },
        { header: "Payment" },
      ];
      rows = data.map((item) => [
        item.date ? item.date.substring(0, 10) : "",
        { text: (item.type || "").toUpperCase(), bold: true, align: "center" },
        item.refNo || "",
        { text: `৳${Number(item.totalAmount || 0).toLocaleString()}`, bold: true },
        { text: `৳${Number(item.paidAmount || 0).toLocaleString()}`, color: "#047857" },
        { text: `৳${Number(item.dueAmount || 0).toLocaleString()}`, color: "#be123c" },
        item.paymentMethod || "",
      ]);
    } else if (colName === "banks") {
      columns = [
        { header: "Account Name" },
        { header: "Current Balance", align: "right", mono: true },
        { header: "Last Synchronized", mono: true },
      ];
      rows = data.map((item) => [
        { text: item.name || "", bold: true },
        { text: `৳${Number(item.balance || 0).toLocaleString()}`, bold: true },
        item.lastUpdated ? item.lastUpdated.substring(0, 16).replace("T", " ") : "",
      ]);
    } else if (colName === "categories") {
      columns = [
        { header: "Category Name" },
        { header: "Transaction Type", align: "center" },
      ];
      rows = data.map((item) => [
        { text: item.name || "", bold: true },
        { text: (item.type || "").toUpperCase(), align: "center" },
      ]);
    } else if (colName === "departments") {
      columns = [{ header: "Department Title" }];
      rows = data.map((item) => [{ text: item.name || "", bold: true }]);
    }

    await exportStructuredPdf({
      fileName: `${colName}_compliance_backup_${new Date().toISOString().split("T")[0]}.pdf`,
      title: `COMPLIANCE ARCHIVAL BACKUP: ${title}`,
      subtitle: `Total Records Exported: ${data.length}`,
      docType: "BACKUP ARCHIVE",
      accentColor: "#d12765",
      company: {
        companyName,
        companyTagline,
        companyLogoUrl,
        companyPhone,
        companyEmail,
        companyAddress,
        companyPoweredBy,
        showPoweredBy,
      },
      metaRight: [
        { label: "Dataset", value: title },
        { label: "Compiled", value: new Date().toISOString().replace("T", " ").substring(0, 19) },
      ],
      tables: [
        {
          title: `${title} Snapshot Records (${data.length})`,
          columns,
          rows,
        },
      ],
    });
  };

  const handleExportPool = async (colName: string, format: "csv" | "pdf", label: string) => {
    const opId = `${colName}-${format}`;
    setExportingId(opId);
    try {
      const snap = await getDocs(collection(db, colName));
      const items = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      if (format === "csv") {
        downloadCSV(colName, `${colName}_snapshot_${new Date().toISOString().split("T")[0]}`, items);
      } else {
        await downloadPDF2(colName, label.toUpperCase(), items);
      }
    } catch (e) {
      console.error("Backup export error:", e);
      alert(`Could not process export snapshot: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExportingId(null);
    }
  };

  const handleExportFullJSON = async () => {
    setExportingFull(true);
    try {
      const collectionsPool = [
        "transactions",
        "employees",
        "attendance",
        "suppliers",
        "purchases",
        "supplierTransactions",
        "banks",
        "categories",
        "departments"
      ];
      
      const fullBackup: Record<string, any[]> = {};
      for (const col of collectionsPool) {
        const snap = await getDocs(collection(db, col));
        fullBackup[col] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      }
      
      const jsonStr = JSON.stringify({
        system: "ModernManager Retail ERP",
        version: "3.2.1-compliance",
        timestamp: new Date().toISOString(),
        exporterUid: user.uid,
        company: companyName,
        data: fullBackup
      }, null, 2);
      
      const blob = new Blob([jsonStr], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `full_system_mirror_${new Date().toISOString().split("T")[0]}.json`;
      link.click();
    } catch (e) {
      console.error(e);
      alert("Error compiling complete database snapshot: " + String(e));
    } finally {
      setExportingFull(false);
    }
  };

  useEffect(() => {
    scanDataPools();
    const unsubCats = onSnapshot(query(collection(db, "categories"), orderBy("name")), (snap) => {
      setCategories(snap.docs.map(d => ({ id: d.id, ...d.data() } as Category)));
    });
    const unsubTxs = onSnapshot(collection(db, "transactions"), (snap) => {
      setTransactions(snap.docs.map(d => ({ id: d.id, ...d.data() } as Transaction)));
    });
    const unsubBanks = onSnapshot(query(collection(db, "banks"), orderBy("name")), (snap) => {
      setBanks(snap.docs.map(d => ({ id: d.id, ...d.data() } as Bank)));
    });

    const unsubCompanySettings = onSnapshot(doc(db, "settings", "company"), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setCompanyName(data.companyName || "Modern Cloth Store");
        setCompanyTagline(data.companyTagline || "Since : 1983 - POS & Inventory");
        setCompanyLogoUrl(data.companyLogoUrl || "");
        setCompanyPhone(data.companyPhone || "+880 1234 567890");
        setCompanyEmail(data.companyEmail || "info@modernmanager.com");
        setCompanyAddress(data.companyAddress || "Dhaka, Bangladesh");
        setCompanyPoweredBy(data.companyPoweredBy || "Powered by ModernManager");
        setShowPoweredBy(data.showPoweredBy ?? true);
      }
    });

    const unsubDepts = onSnapshot(query(collection(db, "departments"), orderBy("name")), (snap) => {
      setDepartmentsList(snap.docs.map(d => ({ id: d.id, name: d.data().name } as { id?: string; name: string })));
    });

    const unsubIdSettings = onSnapshot(doc(db, "settings", "employeeId"), (docSnap) => {
      if (docSnap.exists()) {
        setIdPrefixInput(docSnap.data().prefix || "MCS");
      }
    });

    const unsubSettings = onSnapshot(doc(db, "settings", "attendance"), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setLateThreshold(data.lateThreshold || "10:00");
        setLunchDurationLimit(data.lunchDurationLimit ?? 60);
        setHalfDayThreshold(data.halfDayThreshold || "11:30");
        setBreakfastAllowanceAmount(data.breakfastAllowanceAmount ?? 20);
        setDeductBreakfastOnLate(data.deductBreakfastOnLate ?? true);
        setDeductBreakfastOnAbsent(data.deductBreakfastOnAbsent ?? true);
        setGracePeriodMinutes(data.gracePeriodMinutes ?? 0);
      }
    });

    let unsubProfiles = () => {};
    if (role === "admin") {
      unsubProfiles = onSnapshot(query(collection(db, "users"), orderBy("createdAt", "desc")), (snap) => {
        setProfiles(snap.docs.map(d => ({ id: d.id, ...d.data() } as UserProfile)));
      });
    }

    return () => { 
      unsubCats(); 
      unsubTxs();
      unsubBanks(); 
      unsubCompanySettings();
      unsubProfiles(); 
      unsubDepts(); 
      unsubIdSettings(); 
      unsubSettings();
    };
  }, [role]);

  const saveCompanySettings = async () => {
    setIsUpdatingBranding(true);
    setBrandingSuccess(false);
    const payload = {
      companyName: companyName.trim() || "Modern Cloth Store",
      companyTagline: companyTagline.trim(),
      companyLogoUrl: companyLogoUrl.trim(),
      companyPhone: companyPhone.trim(),
      companyEmail: companyEmail.trim(),
      companyAddress: companyAddress.trim(),
      companyPoweredBy: companyPoweredBy.trim(),
      showPoweredBy,
      lastUpdated: new Date().toISOString(),
      updatedBy: user.uid
    };
    try {
      await setDoc(doc(db, "settings", "company"), payload);
      try {
        localStorage.setItem("mcs_company_settings", JSON.stringify(payload));
        window.dispatchEvent(new CustomEvent("mcs-company-branding-updated", { detail: payload }));
      } catch {}
      if (isSupabaseConfigured()) {
        saveCompanySettingsToSupabase(payload).catch(() => {});
      }
      setBrandingSuccess(true);
      setTimeout(() => setBrandingSuccess(false), 4000);
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, "settings");
    } finally {
      setIsUpdatingBranding(false);
    }
  };

  const handleUpdateRole = async (uid: string, newRole: UserRole) => {
    if (!confirm(`Change user role to ${newRole}?`)) return;
    try {
      await updateDoc(doc(db, "users", uid), { role: newRole });
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, "users");
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName) return;
    try {
      await addDoc(collection(db, "categories"), { name: catName, type: catType });
      setCatName("");
    } catch (e) { handleFirestoreError(e, OperationType.CREATE, "categories"); }
  };

  const handleAddBank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bankName.trim()) return;
    const initVal = parseFloat(bankBalance || "0");
    if (isNaN(initVal)) {
      alert("Please enter a valid initial balance.");
      return;
    }
    try {
      await addDoc(collection(db, "banks"), { 
        name: bankName.trim(), 
        initialBalance: initVal,
        balance: initVal,
        lastUpdated: new Date().toISOString()
      });
      setBankName(""); setBankBalance("");
    } catch (e) { handleFirestoreError(e, OperationType.CREATE, "banks"); }
  };

  const handleStartEditBank = (bank: Bank) => {
    const summary = computeBankAccountSummary(bank, transactions);
    setEditingBankId(bank.id || null);
    setEditingBankName(bank.name);
    setEditingBankBalance(summary.initialBalance.toString());
  };

  const handleCancelEditBank = () => {
    setEditingBankId(null);
    setEditingBankName("");
    setEditingBankBalance("");
  };

  const handleSaveEditBank = async (bankId: string) => {
    if (!editingBankName.trim()) {
      alert("Bank name cannot be empty.");
      return;
    }
    const newInitial = parseFloat(editingBankBalance);
    if (isNaN(newInitial)) {
      alert("Please enter a valid amount.");
      return;
    }
    const targetBank = banks.find(b => b.id === bankId);
    const summary = targetBank ? computeBankAccountSummary(targetBank, transactions) : null;
    const recomputedCurrentBalance = summary
      ? newInitial + summary.allTimeDepositBalance - summary.allTimeCreditBalance
      : newInitial;

    setIsSavingBank(true);
    try {
      await updateDoc(doc(db, "banks", bankId), {
        name: editingBankName.trim(),
        initialBalance: newInitial,
        balance: recomputedCurrentBalance,
        lastUpdated: new Date().toISOString()
      });
      setEditingBankId(null);
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, "banks");
    } finally {
      setIsSavingBank(false);
    }
  };

  const handleAddDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deptName) return;
    try {
      await addDoc(collection(db, "departments"), { name: deptName });
      setDeptName("");
    } catch (e) { handleFirestoreError(e, OperationType.CREATE, "departments"); }
  };

  const saveEmployeeIdSettings = async () => {
    setIsUpdatingIdRules(true);
    setIdRulesSuccess(false);
    try {
      await setDoc(doc(db, "settings", "employeeId"), {
        prefix: idPrefixInput.trim(),
        lastUpdated: new Date().toISOString(),
        updatedBy: user.uid
      });
      setIdRulesSuccess(true);
      setTimeout(() => setIdRulesSuccess(false), 4000);
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, "settings");
    } finally {
      setIsUpdatingIdRules(false);
    }
  };

  const [deleteConfirm, setDeleteConfirm] = useState<{ coll: string; id: string } | null>(null);

  const executeDelete = async (coll: string, id: string) => {
    if (!isSuperAdmin) return;
    try { 
      await deleteDoc(doc(db, coll, id)); 
      setDeleteConfirm(null);
    } catch (e) { 
      handleFirestoreError(e, OperationType.DELETE, coll); 
    }
  };

  const saveAttendanceSettings = async () => {
    setIsUpdatingSettings(true);
    setSettingsSuccess(false);
    try {
      await setDoc(doc(db, "settings", "attendance"), {
        lateThreshold,
        lunchDurationLimit: Number(lunchDurationLimit),
        halfDayThreshold,
        breakfastAllowanceAmount: Number(breakfastAllowanceAmount),
        deductBreakfastOnLate: Boolean(deductBreakfastOnLate),
        deductBreakfastOnAbsent: Boolean(deductBreakfastOnAbsent),
        gracePeriodMinutes: Number(gracePeriodMinutes),
        lastUpdated: new Date().toISOString(),
        updatedBy: user.uid
      });
      setSettingsSuccess(true);
      setTimeout(() => setSettingsSuccess(false), 4000);
    } catch (e) {
      handleFirestoreError(e, OperationType.UPDATE, "settings");
    } finally {
      setIsUpdatingSettings(false);
    }
  };

  // Seed default data if empty
  const seedDefaults = async () => {
    const defaultCats = [
      { name: "Previous Cash", type: "income" },
      { name: "Opening Balance", type: "income" },
      { name: "Retail Sales", type: "income" },
      { name: "Wholesale Sales", type: "income" },
      { name: "Rent", type: "expense" },
      { name: "Electricity", type: "expense" },
      { name: "Staff Salary", type: "expense" },
      { name: "Employee Advance", type: "expense" },
      { name: "Employee", type: "expense" },
      { name: "Food", type: "expense" },
      { name: "Courier", type: "expense" }
    ];
    for (const cat of defaultCats) {
      if (!categories.find(c => c.name === cat.name)) {
        await addDoc(collection(db, "categories"), cat);
      }
    }
  };

  return (
    <div className="space-y-10">
      <header>
        <h2 className="text-2xl font-bold tracking-tight mb-1">Preferences</h2>
        <p className="text-sm text-gray-500">Customize your shop's categories, branding logo, system name, and policies.</p>
      </header>

      {/* Dynamic Branding & Corporate Profile Configuration Block */}
      <section className="space-y-6">
        <h3 className="text-lg font-black flex items-center gap-2 text-slate-800">
          <LayoutGrid className="w-5 h-5 text-indigo-500" />
          Company Identity & Branding Studio
        </h3>
        
        <div className="bg-white p-6 md:p-8 rounded-3xl border border-gray-100 shadow-sm space-y-6">
          {brandingSuccess && (
            <div className="p-4 bg-emerald-50 text-emerald-800 text-xs font-bold uppercase tracking-wider rounded-2xl border border-emerald-100/50 flex items-center gap-2 animate-in fade-in slide-in-from-top-2 duration-300">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping shrink-0" />
              Dynamic company identity & logo parameters updated and synced across all registers!
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Input Details */}
            <div className="space-y-4">
              <div>
                <label className="text-xs font-bold text-gray-400 uppercase tracking-wider pl-1">System Title / Shop Name</label>
                <input 
                  value={companyName}
                  onChange={e => setCompanyName(e.target.value)}
                  placeholder="e.g. Dhaka Apparel Studio"
                  className="w-full px-4 py-3 bg-gray-50 rounded-xl border-none focus:ring-2 focus:ring-gray-200 mt-1 font-bold outline-none text-slate-800"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-gray-400 uppercase tracking-wider pl-1 font-medium">Tagline / Subtitle</label>
                <input 
                  value={companyTagline}
                  onChange={e => setCompanyTagline(e.target.value)}
                  placeholder="e.g. High Performance Automated POS"
                  className="w-full px-4 py-3 bg-gray-50 rounded-xl border-none focus:ring-2 focus:ring-gray-200 mt-1 font-semibold outline-none text-slate-700"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-gray-400 uppercase tracking-wider pl-1 font-medium">Shop Brand Logo</label>
                
                <div 
                  onDragEnter={handleDrag}
                  onDragOver={handleDrag}
                  onDragLeave={handleDrag}
                  onDrop={handleDrop}
                  className={cn(
                    "mt-1 p-5 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center transition-all relative group cursor-pointer text-center",
                    dragActive ? "border-blue-500 bg-blue-50/50" : "border-gray-200 bg-gray-50/50 hover:border-gray-300 hover:bg-gray-100"
                  )}
                >
                  <input
                    type="file"
                    id="logoUploadInput"
                    accept="image/*"
                    onChange={handleLogoUpload}
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                  {companyLogoUrl ? (
                    <div className="flex flex-col items-center relative z-10 pointer-events-none">
                      <AppLogo src={companyLogoUrl} size="lg" rounded="xl" className="mb-3" />
                      <p className="text-xs font-bold text-gray-800">Logo Ready (Click Save Branding below)</p>
                      <button 
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setCompanyLogoUrl("");
                        }}
                        className="pointer-events-auto text-red-600 hover:text-red-700 text-[11px] font-bold mt-2 transition-colors inline-flex items-center gap-1 bg-red-50 hover:bg-red-100 px-2.5 py-1 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove Image
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center">
                      <div className="p-3 bg-white rounded-full border border-gray-200 shadow-xs text-gray-500 mb-2 group-hover:scale-110 transition-transform duration-200">
                        <Upload className="w-5 h-5" />
                      </div>
                      <p className="text-xs font-semibold text-gray-700">Drag & drop your logo here, or <span className="text-blue-600 font-bold underline">browse</span></p>
                      <p className="text-[10px] text-gray-500 mt-1">Supports PNG, JPG, WEBP, SVG (Auto-optimized)</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-gray-400 uppercase tracking-wider pl-1 font-medium">Company Phone</label>
                  <input 
                    value={companyPhone}
                    onChange={e => setCompanyPhone(e.target.value)}
                    placeholder="+880 1700-000000"
                    className="w-full px-4 py-3 bg-gray-50 rounded-xl border-none focus:ring-2 focus:ring-gray-200 mt-1 font-mono text-xs outline-none text-slate-800"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-400 uppercase tracking-wider pl-1 font-medium">Company Email</label>
                  <input 
                    value={companyEmail}
                    onChange={e => setCompanyEmail(e.target.value)}
                    placeholder="billing@company.com"
                    className="w-full px-4 py-3 bg-gray-50 rounded-xl border-none focus:ring-2 focus:ring-gray-200 mt-1 font-mono text-xs outline-none text-slate-800"
                  />
                </div>
              </div>
            </div>

            {/* Preview Column */}
            <div className="space-y-4 bg-gray-50/50 p-6 rounded-2xl border border-gray-100 flex flex-col justify-between">
              <div>
                <h4 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3">Instant Brand Shell Preview</h4>
                
                {/* Brand Preview layout resembling header-bar logo */}
                <div className="flex items-center gap-4 bg-white p-4 rounded-xl border border-gray-100 shadow-xs mb-4">
                  <AppLogo src={companyLogoUrl} size="lg" rounded="xl" />
                  <div className="truncate">
                    <span className="text-base font-black tracking-tight text-slate-900 block leading-tight">{companyName}</span>
                    <span className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-0.5 block truncate">{companyTagline}</span>
                  </div>
                </div>

                <div className="space-y-1.5 text-[11px] text-gray-500 pl-1">
                  <p className="truncate"><span className="font-bold text-gray-700">Address Address:</span> {companyAddress || "Not entered"}</p>
                  <p><span className="font-bold text-gray-700">Official Contact:</span> {companyPhone}</p>
                  <p><span className="font-bold text-gray-700">Email Contact:</span> {companyEmail}</p>
                </div>
              </div>

              <div className="space-y-4 pt-4 border-t border-gray-200">
                <div>
                  <label className="text-xs font-bold text-gray-400 uppercase tracking-wider pl-1 font-medium">Billed Address / Header Location</label>
                  <input 
                    value={companyAddress}
                    onChange={e => setCompanyAddress(e.target.value)}
                    placeholder="e.g. Block C, Banani, Dhaka"
                    className="w-full px-4 py-3 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-gray-200 mt-1 font-medium text-xs outline-none text-slate-800"
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="space-y-0.5">
                      <p className="text-xs font-bold text-slate-800">White-Label Branding Footer</p>
                      <p className="text-[10px] text-gray-400 leading-none">Enable custom Powered-By footnote across pages</p>
                    </div>
                    <input 
                      type="checkbox" 
                      id="branding-powered-checkbox"
                      checked={showPoweredBy}
                      onChange={e => setShowPoweredBy(e.target.checked)}
                      className="w-4.5 h-4.5 text-indigo-600 rounded-md border-gray-300 focus:ring-indigo-500 bg-white"
                    />
                  </div>

                  {showPoweredBy && (
                    <div className="animate-in fade-in duration-200">
                      <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider pl-1">Sign-off Attribution Credit Text</label>
                      <input 
                        value={companyPoweredBy}
                        onChange={e => setCompanyPoweredBy(e.target.value)}
                        placeholder="e.g. Powered by Dhaka Apparel Group"
                        className="w-full px-3 py-2 bg-white border border-gray-200 rounded-xl focus:ring-2 focus:ring-gray-200 mt-1 font-semibold text-xs outline-none text-slate-800"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-gray-100 flex justify-end">
            <button 
              onClick={saveCompanySettings}
              disabled={isUpdatingBranding}
              className="px-8 py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-2xl font-black text-xs uppercase tracking-wider transition-all disabled:opacity-50 cursor-pointer"
            >
              {isUpdatingBranding ? "Syncing Identity..." : "Save Corporate Brand"}
            </button>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
        {/* Categories Section */}
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold flex items-center gap-2">
              <Tag className="w-5 h-5 text-gray-400" />
              Categories
            </h3>
            {categories.length === 0 && (
              <button 
                onClick={seedDefaults}
                className="text-xs font-bold text-blue-600 bg-blue-50 px-3 py-1 rounded-full uppercase tracking-wider hover:bg-blue-100 transition-colors"
              >
                Seed Defaults
              </button>
            )}
          </div>

          <div className="bg-white p-6 rounded-3xl border border-gray-100 shadow-sm space-y-6">
            <form onSubmit={handleAddCategory} className="flex gap-2">
              <input 
                placeholder="New Category..." 
                value={catName} 
                onChange={e => setCatName(e.target.value)}
                className="flex-1 px-4 py-3 bg-gray-50 rounded-xl border-none focus:ring-2 focus:ring-gray-200"
              />
              <select 
                value={catType} 
                onChange={e => setCatType(e.target.value as TransactionType)}
                className="px-3 bg-gray-50 rounded-xl border-none font-bold text-xs"
              >
                <option value="income">Income</option>
                <option value="expense">Expense</option>
              </select>
              <button type="submit" className="p-3 bg-gray-900 text-white rounded-xl hover:bg-gray-800 transition-all">
                <Plus className="w-5 h-5" />
              </button>
            </form>

            <div className="space-y-2 max-h-[400px] overflow-y-auto pr-2 scrollbar-hide">
              {(() => {
                const { allRanked } = computeTopCategories({
                  customCategories: categories,
                  transactions,
                  type: "all",
                  limit: 10,
                });
                const statsByKey = new Map(
                  allRanked.map((item) => [item.name.toLowerCase(), item])
                );
                const sortedCats = [...categories].sort((a, b) => {
                  const sa = statsByKey.get((a.name || "").trim().toLowerCase());
                  const sb = statsByKey.get((b.name || "").trim().toLowerCase());
                  const countDiff = (sb?.usageCount || 0) - (sa?.usageCount || 0);
                  if (countDiff !== 0) return countDiff;
                  return (a.name || "").localeCompare(b.name || "");
                });
                return sortedCats.map((cat, idx) => {
                  const stat = statsByKey.get((cat.name || "").trim().toLowerCase());
                  return (
                    <div key={cat.id || `cat-${idx}`} className="flex items-center justify-between p-3 border border-gray-50 rounded-2xl hover:bg-gray-50 transition-all group">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={cn(
                          "w-2 h-2 rounded-full shrink-0",
                          cat.type === "income" ? "bg-green-500" : "bg-red-500"
                        )} />
                        <span className="font-semibold text-gray-700 truncate">{cat.name}</span>
                        {stat?.isTopTen && (
                          <span className="px-1.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[9px] font-black uppercase shrink-0">
                            ★ Top #{stat.rank}
                          </span>
                        )}
                        {stat && stat.usageCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-mono font-bold shrink-0">
                            {stat.usageCount}x
                          </span>
                        )}
                      </div>
                      {isSuperAdmin && (
                        deleteConfirm?.coll === "categories" && deleteConfirm?.id === cat.id ? (
                          <div className="flex items-center gap-1 shrink-0 animate-in fade-in duration-100">
                            <button 
                              onClick={() => executeDelete("categories", cat.id!)}
                              className="px-2 py-1 text-[9px] font-black uppercase tracking-wider bg-red-600 hover:bg-red-700 text-white rounded-md cursor-pointer transition-all"
                            >
                              Confirm
                            </button>
                            <button 
                              onClick={() => setDeleteConfirm(null)}
                              className="px-2 py-1 text-[9px] font-black uppercase tracking-wider bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-zinc-700/60 rounded-md cursor-pointer transition-all"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button 
                            onClick={() => setDeleteConfirm({ coll: "categories", id: cat.id! })}
                            className="opacity-100 md:opacity-0 group-hover:opacity-100 p-1.5 text-gray-400 hover:text-red-500 dark:text-zinc-500 dark:hover:text-red-400 transition-all cursor-pointer"
                            title="Delete Category"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>

        {/* Banks Section */}
        <div className="space-y-6">
          <h3 className="text-lg font-bold flex items-center gap-2 text-primary">
            <Landmark className="w-5 h-5 text-gray-400" />
            Bank Accounts
          </h3>

          <div className="bg-white p-6 rounded-3xl border border-gray-100 shadow-sm space-y-6">
            <form onSubmit={handleAddBank} className="space-y-3">
              <input 
                placeholder="Bank Name (e.g. City Bank)" 
                value={bankName} 
                onChange={e => setBankName(e.target.value)}
                className="w-full px-4 py-3 bg-gray-50 rounded-xl border-none focus:ring-2 focus:ring-gray-200"
              />
              <div className="flex gap-2">
                <input 
                  type="number" 
                  placeholder="Initial Balance" 
                  value={bankBalance} 
                  onChange={e => setBankBalance(e.target.value)}
                  className="flex-1 px-4 py-3 bg-gray-50 rounded-xl border-none focus:ring-2 focus:ring-gray-200"
                />
                <button type="submit" className="px-6 py-3 bg-gray-900 text-white rounded-xl font-bold hover:bg-gray-800 transition-all">
                  Add Bank
                </button>
              </div>
            </form>

            {(() => {
              const allBanksCalc = computeAllBanksSummary(banks, transactions);
              if (allBanksCalc.bankSummaries.length === 0) return null;
              return (
                <div className="p-4 rounded-2xl bg-slate-900 text-white space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-300">All Bank Calculation Formula</span>
                    <span className="text-xs font-mono font-black text-emerald-400">৳{allBanksCalc.totalClosingBalance.toLocaleString()}</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                    <div className="bg-slate-800/80 px-3 py-2 rounded-xl">
                      <span className="block text-[9px] uppercase text-slate-400 font-sans font-bold">Initial Balance</span>
                      <span className="font-bold text-slate-100">৳{allBanksCalc.totalInitialBalance.toLocaleString()}</span>
                    </div>
                    <div className="bg-emerald-950/60 px-3 py-2 rounded-xl border border-emerald-800/40">
                      <span className="block text-[9px] uppercase text-emerald-300 font-sans font-bold">+ Deposit Balance</span>
                      <span className="font-bold text-emerald-300">+৳{allBanksCalc.totalDepositBalance.toLocaleString()}</span>
                    </div>
                    <div className="bg-rose-950/60 px-3 py-2 rounded-xl border border-rose-800/40">
                      <span className="block text-[9px] uppercase text-rose-300 font-sans font-bold">- Credit Balance</span>
                      <span className="font-bold text-rose-300">-৳{allBanksCalc.totalCreditBalance.toLocaleString()}</span>
                    </div>
                    <div className="bg-indigo-950/60 px-3 py-2 rounded-xl border border-indigo-700/50">
                      <span className="block text-[9px] uppercase text-indigo-200 font-sans font-bold">= Total All Bank</span>
                      <span className="font-black text-white">৳{allBanksCalc.totalClosingBalance.toLocaleString()}</span>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="space-y-3">
              {banks.map((bank, idx) => {
                const summary = computeBankAccountSummary(bank, transactions);
                const parsedEditInitial = parseFloat(editingBankBalance);
                const previewTotal = !isNaN(parsedEditInitial)
                  ? parsedEditInitial + summary.allTimeDepositBalance - summary.allTimeCreditBalance
                  : summary.allTimeClosingBalance;

                return editingBankId === bank.id ? (
                  <div key={bank.id || `bank-${idx}`} className="p-4 bg-amber-50/70 dark:bg-amber-950/20 rounded-2xl border-2 border-amber-300 dark:border-amber-700/50 shadow-sm space-y-3 transition-all animate-in fade-in duration-150">
                    <div className="flex items-center justify-between pb-1 border-b border-amber-200/60 dark:border-amber-800/40">
                      <div className="flex items-center gap-2">
                        <Landmark className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                        <span className="text-xs font-bold text-amber-900 dark:text-amber-300">Edit Bank & Initial Balance</span>
                      </div>
                      <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wider">Account ID: {bank.id?.slice(0, 6)}</span>
                    </div>
                    <form 
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (bank.id) handleSaveEditBank(bank.id);
                      }}
                      className="space-y-3"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">Bank Name</label>
                          <input
                            type="text"
                            value={editingBankName}
                            onChange={e => setEditingBankName(e.target.value)}
                            placeholder="Bank Name"
                            className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 rounded-xl border border-amber-300 dark:border-amber-700 focus:outline-none focus:ring-2 focus:ring-amber-500 font-semibold text-gray-900 dark:text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">Initial Balance (৳)</label>
                          <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-sm">৳</span>
                            <input
                              type="number"
                              step="any"
                              value={editingBankBalance}
                              onChange={e => setEditingBankBalance(e.target.value)}
                              placeholder="0.00"
                              className="w-full pl-8 pr-3 py-2 text-sm bg-white dark:bg-zinc-900 rounded-xl border border-amber-300 dark:border-amber-700 focus:outline-none focus:ring-2 focus:ring-amber-500 font-mono font-bold text-gray-900 dark:text-white"
                              autoFocus
                            />
                          </div>
                        </div>
                      </div>
                      <div className="px-3 py-2 rounded-xl bg-white/80 dark:bg-zinc-900/70 border border-amber-200/70 dark:border-amber-800/40 text-[11px] font-mono flex flex-wrap items-center justify-between gap-2">
                        <span className="text-gray-600 dark:text-gray-300">
                          Initial: ৳{(isNaN(parsedEditInitial) ? 0 : parsedEditInitial).toLocaleString()} + Deposit: ৳{summary.allTimeDepositBalance.toLocaleString()} - Credit: ৳{summary.allTimeCreditBalance.toLocaleString()}
                        </span>
                        <span className="font-black text-amber-900 dark:text-amber-300">
                          = Total: ৳{previewTotal.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleCancelEditBank}
                          className="px-3 py-1.5 text-xs font-bold text-gray-600 dark:text-gray-300 bg-white dark:bg-zinc-800 hover:bg-gray-100 dark:hover:bg-zinc-700 rounded-xl border border-gray-200 dark:border-zinc-700 transition-all flex items-center gap-1.5 cursor-pointer"
                          disabled={isSavingBank}
                        >
                          <X className="w-3.5 h-3.5" />
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isSavingBank}
                          className="px-4 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 dark:bg-amber-500 dark:hover:bg-amber-600 rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          {isSavingBank ? "Saving..." : "Save Initial & Total"}
                        </button>
                      </div>
                    </form>
                  </div>
                ) : (
                  <div key={bank.id || `bank-${idx}`} className="p-4 bg-gray-50 dark:bg-zinc-800/60 rounded-2xl border border-gray-100 dark:border-zinc-700/50 flex items-center justify-between gap-3 group hover:border-gray-200 dark:hover:border-zinc-600 transition-all">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-10 h-10 bg-white dark:bg-zinc-900 rounded-xl flex items-center justify-center border border-gray-100 dark:border-zinc-800 shadow-xs shrink-0">
                        <Landmark className="w-5 h-5 text-gray-400 dark:text-zinc-400" />
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-gray-900 dark:text-white truncate">{bank.name}</p>
                        <p className="text-[11px] font-mono font-semibold text-gray-500 dark:text-zinc-400 mt-0.5">
                          Init: ৳{summary.initialBalance.toLocaleString()}
                          <span className="text-emerald-600 dark:text-emerald-400"> + Dep: ৳{summary.allTimeDepositBalance.toLocaleString()}</span>
                          <span className="text-rose-600 dark:text-rose-400"> - Cred: ৳{summary.allTimeCreditBalance.toLocaleString()}</span>
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <p className="text-[9px] uppercase font-bold text-gray-400 dark:text-zinc-500">Total Balance</p>
                        <p className="font-mono font-bold text-lg text-gray-900 dark:text-white">৳{summary.allTimeClosingBalance.toLocaleString()}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button 
                          type="button"
                          onClick={() => handleStartEditBank(bank)}
                          className="opacity-100 md:opacity-0 group-hover:opacity-100 p-2 text-gray-400 hover:text-amber-600 dark:text-zinc-500 dark:hover:text-amber-400 transition-all bg-white dark:bg-zinc-900 rounded-lg border border-gray-100 dark:border-zinc-800 hover:border-amber-200 dark:hover:border-amber-800 shadow-xs cursor-pointer"
                          title="Edit Bank & Initial Balance"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        {isSuperAdmin && (
                          deleteConfirm?.coll === "banks" && deleteConfirm?.id === bank.id ? (
                            <div className="flex items-center gap-1 shrink-0 animate-in fade-in duration-100">
                              <button 
                                onClick={() => executeDelete("banks", bank.id!)}
                                className="px-2 py-1 text-[9px] font-black uppercase tracking-wider bg-red-600 hover:bg-red-700 text-white rounded-md cursor-pointer transition-all"
                              >
                                Confirm
                              </button>
                              <button 
                                onClick={() => setDeleteConfirm(null)}
                                className="px-2 py-1 text-[9px] font-black uppercase tracking-wider bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-zinc-700 rounded-md cursor-pointer transition-all"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button 
                              onClick={() => setDeleteConfirm({ coll: "banks", id: bank.id! })}
                              className="opacity-100 md:opacity-0 group-hover:opacity-100 p-2 text-gray-400 hover:text-red-500 dark:text-zinc-500 dark:hover:text-red-400 transition-all bg-white dark:bg-zinc-900 rounded-lg border border-gray-100 dark:border-zinc-800 hover:border-red-200 dark:hover:border-red-800 shadow-xs cursor-pointer"
                              title="Delete Bank Account"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Departments & Employee ID Generator Config section */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
        {/* Custom Employee Departments Section */}
        <div className="space-y-6">
          <h3 className="text-lg font-bold flex items-center gap-2">
            <Briefcase className="w-5 h-5 text-gray-400" />
            Employee Departments Customizer
          </h3>
          <div className="bg-white p-6 rounded-3xl border border-gray-100 shadow-sm space-y-6">
            <form onSubmit={handleAddDept} className="flex gap-2">
              <input 
                placeholder="New Department (e.g. Sales, Accounts, IT)..." 
                value={deptName} 
                onChange={e => setDeptName(e.target.value)}
                className="flex-1 px-4 py-3 bg-gray-50 rounded-xl border-none focus:ring-2 focus:ring-gray-200"
              />
              <button type="submit" className="p-3 bg-gray-900 text-white rounded-xl hover:bg-gray-800 transition-all">
                <Plus className="w-5 h-5" />
              </button>
            </form>

            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-2 scrollbar-hide">
              {departmentsList.length === 0 ? (
                <p className="text-xs text-gray-400 italic py-4 pl-1">No custom departments yet. Default system categories will be loaded (Sales, Accounts, Marketing, IT / Support, Management, Delivery, Others).</p>
              ) : (
                departmentsList.map((dept, idx) => (
                  <div key={dept.id || `dept-${idx}`} className="flex items-center justify-between p-3 border border-gray-50 rounded-2xl hover:bg-gray-50 transition-all group">
                    <span className="font-semibold text-gray-700">{dept.name}</span>
                    {isSuperAdmin && (
                      deleteConfirm?.coll === "departments" && deleteConfirm?.id === dept.id ? (
                        <div className="flex items-center gap-1 shrink-0 animate-in fade-in duration-100">
                          <button 
                            onClick={() => executeDelete("departments", dept.id!)}
                            className="px-2 py-1 text-[9px] font-black uppercase tracking-wider bg-red-600 hover:bg-red-700 text-white rounded-md cursor-pointer transition-all"
                          >
                            Confirm
                          </button>
                          <button 
                            onClick={() => setDeleteConfirm(null)}
                            className="px-2 py-1 text-[9px] font-black uppercase tracking-wider bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-zinc-700/60 rounded-md cursor-pointer transition-all"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button 
                          onClick={() => setDeleteConfirm({ coll: "departments", id: dept.id! })}
                          className="opacity-100 md:opacity-0 group-hover:opacity-100 p-1.5 text-gray-400 hover:text-red-500 dark:text-zinc-500 dark:hover:text-red-400 transition-all cursor-pointer"
                          title="Delete Department"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Employee ID Format Rule Settings Section */}
        <div className="space-y-6">
          <h3 className="text-lg font-bold flex items-center gap-2">
            <Tag className="w-5 h-5 text-gray-400" />
            Auto Employee ID Settings
          </h3>
          <div className="bg-white p-6 rounded-3xl border border-gray-100 shadow-sm space-y-6">
            {idRulesSuccess && (
              <div className="p-3 bg-emerald-50 text-emerald-800 text-[10px] font-bold uppercase tracking-wider rounded-xl border border-emerald-100 flex items-center gap-2 animate-in fade-in slide-in-from-top-1 duration-200">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping shrink-0" />
                Employee ID custom template synchronized perfectly!
              </div>
            )}
            
            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-gray-400 uppercase tracking-widest pl-1">Default ID Prefix</label>
                <input 
                  placeholder="e.g. MCS" 
                  value={idPrefixInput} 
                  onChange={e => setIdPrefixInput(e.target.value)}
                  className="w-full px-4 py-3 bg-gray-50 rounded-xl border-none focus:ring-2 focus:ring-gray-200 mt-1 font-bold font-mono"
                />
              </div>

              <div className="p-4 bg-gray-50 rounded-2xl border border-gray-100">
                <p className="text-xs font-bold text-gray-600 uppercase mb-1">Quick Preview</p>
                <div className="flex gap-2 text-xs font-bold font-mono">
                  <span className="bg-blue-50 text-blue-600 px-2 py-1 rounded">
                    {idPrefixInput.trim() || "(Empty)"} 01
                  </span>
                  <span className="bg-blue-50 text-blue-600 px-2 py-1 rounded">
                    {idPrefixInput.trim() || "(Empty)"} 02
                  </span>
                  <span className="bg-blue-50 text-blue-600 px-2 py-1 rounded">
                    {idPrefixInput.trim() || "(Empty)"} 03
                  </span>
                </div>
                <p className="text-[10.5px] text-gray-400 mt-2 leading-relaxed">New registrations will calculate the highest digit with matching prefix and suggest sequentially.</p>
              </div>

              <div className="pt-2 flex justify-end">
                <button 
                  onClick={saveEmployeeIdSettings}
                  disabled={isUpdatingIdRules}
                  className="px-6 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-50 cursor-pointer"
                >
                  {isUpdatingIdRules ? "Syncing..." : "Save ID Setup"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Attendance Policy Section */}
      <div className="space-y-6">
        <h3 className="text-lg font-bold flex items-center gap-2 text-gray-900">
          <ShieldAlert className="w-5 h-5 text-zinc-400" />
          Attendance Policy & Lunch Configurations
        </h3>
        
        <div className="bg-white rounded-3xl border border-gray-100 shadow-sm overflow-hidden p-6 md:p-8 space-y-6">
          {settingsSuccess && (
            <div className="p-4 bg-emerald-50 text-emerald-800 text-xs font-bold uppercase tracking-wider rounded-2xl border border-emerald-100/50 flex items-center gap-2 animate-in fade-in slide-in-from-top-2 duration-300">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping shrink-0" />
              Attendance parameters updated and synced across all staff registries successfully!
            </div>
          )}

          <div className="divide-y divide-gray-100">
            {/* Setting 1: Late Threshold (অফিস শুরু ও লেট কাটার সময়) */}
            <div className="py-4 first:pt-0 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="font-extrabold text-sm text-gray-900 uppercase tracking-tight">
                  অফিস শুরু ও লেট কাটার সময় (Late Arrival Threshold)
                </p>
                <p className="text-xs text-gray-500">
                  নির্ধারিত এই সময়ের পরে চেক-ইন করলে কর্মীকে স্বয়ংক্রিয়ভাবে <span className="font-bold text-amber-600">"লেট (Late)"</span> হিসেবে গণ্য করা হবে এবং নাস্তার টাকা কাটার নিয়ম প্রযোজ্য হবে।
                </p>
              </div>
              <input 
                type="time"
                value={lateThreshold}
                onChange={e => setLateThreshold(e.target.value)}
                className="px-4 py-2.5 text-sm bg-gray-50 border border-gray-200 hover:border-gray-300 focus:border-slate-800 rounded-xl font-bold font-mono outline-none focus:ring-0 max-w-[200px]"
              />
            </div>

            {/* Setting 2: Breakfast Allowance Amount (দৈনিক নাস্তার টাকার পরিমাণ) */}
            <div className="py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="font-extrabold text-sm text-gray-900 uppercase tracking-tight">
                  দৈনিক নাস্তার টাকার পরিমাণ (Daily Breakfast / Snacks Allowance)
                </p>
                <p className="text-xs text-gray-500">
                  যথাসময়ে উপস্থিত থাকলে প্রত্যেক কর্মীকে দৈনিক কত টাকা নাস্তা বাবদ দেওয়া হবে (ডিফল্ট: ৳২০)।
                </p>
              </div>
              <div className="flex items-center gap-2 max-w-[200px] w-full">
                <span className="text-sm font-black text-gray-500">৳</span>
                <input 
                  type="number"
                  min="0"
                  step="1"
                  value={breakfastAllowanceAmount}
                  onChange={e => setBreakfastAllowanceAmount(Number(e.target.value) || 0)}
                  className="w-full px-4 py-2.5 text-sm bg-gray-50 border border-gray-200 hover:border-gray-300 focus:border-slate-800 rounded-xl font-black font-mono outline-none focus:ring-0"
                />
                <span className="text-xs font-extrabold text-gray-400 uppercase shrink-0">টাকা</span>
              </div>
            </div>

            {/* Setting 3: Deduct Breakfast on Late (১০টার পরে আসলে নাস্তার টাকা কাটা যাবে) */}
            <div className="py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="font-extrabold text-sm text-gray-900 uppercase tracking-tight">
                  লেট আসলে নাস্তার টাকা কাটা যাবে (Deduct Breakfast on Late)
                </p>
                <p className="text-xs text-gray-500">
                  চালু থাকলে, কর্মী নির্ধারিত সময়ের (সকাল ১০:০০) পর আসলে তার ঐ দিনের নাস্তার টাকা (<span className="font-bold text-rose-600">৳{breakfastAllowanceAmount}</span>) কাটা যাবে।
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input 
                  type="checkbox"
                  checked={deductBreakfastOnLate}
                  onChange={e => setDeductBreakfastOnLate(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-12 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-slate-900"></div>
                <span className="ml-3 text-xs font-bold text-gray-800 font-mono">
                  {deductBreakfastOnLate ? "সক্রিয় (কাটা যাবে)" : "নিষ্ক্রিয় (কাটা যাবে না)"}
                </span>
              </label>
            </div>

            {/* Setting 4: Deduct Breakfast on Absent (অনুপস্থিত থাকলে নাস্তা কাটা যাবে) */}
            <div className="py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="font-extrabold text-sm text-gray-900 uppercase tracking-tight">
                  অনুপস্থিত থাকলে নাস্তা প্রযোজ্য নয় (Deduct on Absent / Leave)
                </p>
                <p className="text-xs text-gray-500">
                  কর্মী অনুপস্থিত থাকলে কোনো নাস্তার ভাতা যুক্ত হবে না।
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input 
                  type="checkbox"
                  checked={deductBreakfastOnAbsent}
                  onChange={e => setDeductBreakfastOnAbsent(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-12 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-slate-900"></div>
                <span className="ml-3 text-xs font-bold text-gray-800 font-mono">
                  {deductBreakfastOnAbsent ? "সক্রিয়" : "নিষ্ক্রিয়"}
                </span>
              </label>
            </div>

            {/* Setting 5: Grace Period Minutes (গ্রেস পিরিয়ড বা মিনিট ছাড়) */}
            <div className="py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="font-extrabold text-sm text-gray-900 uppercase tracking-tight">
                  গ্রেস পিরিয়ড / মিনিট ছাড় (Grace Period in Minutes)
                </p>
                <p className="text-xs text-gray-500">
                  নির্ধারিত সময়ের পরেও কয় মিনিট পর্যন্ত লেট না ধরে ছাড় দেওয়া হবে (যেমন: ০ বা ৫ মিনিট)।
                </p>
              </div>
              <div className="flex items-center gap-2 max-w-[200px] w-full">
                <input 
                  type="number"
                  min="0"
                  max="60"
                  value={gracePeriodMinutes}
                  onChange={e => setGracePeriodMinutes(Number(e.target.value) || 0)}
                  className="w-full px-4 py-2.5 text-sm bg-gray-50 border border-gray-200 hover:border-gray-300 focus:border-slate-800 rounded-xl font-black font-mono outline-none focus:ring-0"
                />
                <span className="text-xs font-extrabold text-gray-400 uppercase shrink-0">মিনিট</span>
              </div>
            </div>

            {/* Setting 6: Half-Day Threshold */}
            <div className="py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="font-extrabold text-sm text-gray-900 uppercase tracking-tight">Half-Day Arrival Threshold</p>
                <p className="text-xs text-gray-400">Checking in after this time automatically sets the marker to <span className="font-bold text-yellow-600">"Half Day"</span> status.</p>
              </div>
              <input 
                type="time"
                value={halfDayThreshold}
                onChange={e => setHalfDayThreshold(e.target.value)}
                className="px-4 py-2 text-sm bg-gray-50 border border-gray-100 hover:border-gray-200 focus:border-slate-300 rounded-xl font-bold font-mono outline-none focus:ring-0 max-w-[200px]"
              />
            </div>

            {/* Setting 7: Allowed Lunch Break (minutes) */}
            <div className="py-4 last:pb-0 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="font-extrabold text-sm text-gray-900 uppercase tracking-tight">Allowed Lunch Duration (Minutes)</p>
                <p className="text-xs text-gray-400">The official time given for lunch. Anyone exceeding this limit will trigger an <span className="font-bold text-red-500">Overtime Breach</span> audit flag.</p>
              </div>
              <div className="flex items-center gap-2 max-w-[200px] w-full">
                <input 
                  type="number"
                  min="10"
                  max="180"
                  value={lunchDurationLimit}
                  onChange={e => setLunchDurationLimit(Number(e.target.value))}
                  className="w-full px-4 py-2 text-sm bg-gray-50 border border-gray-100 hover:border-gray-200 focus:border-slate-300 rounded-xl font-black font-mono outline-none focus:ring-0"
                />
                <span className="text-xs font-extrabold text-gray-400 uppercase shrink-0">Mins</span>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-gray-200 flex justify-end">
            <button 
              onClick={saveAttendanceSettings}
              disabled={isUpdatingSettings}
              className="px-8 py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-2xl font-black text-xs uppercase tracking-wider transition-all shadow-sm active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              {isUpdatingSettings ? "Syncing..." : "Save Policy Suite"}
            </button>
          </div>
        </div>
      </div>

      {role === "admin" && (
        <div className="space-y-6">
          <h3 className="text-xl font-bold flex items-center gap-2">
            <Users className="w-6 h-6 text-gray-900" />
            User Management
          </h3>
          <div className="bg-white rounded-3xl border border-gray-100 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="bg-gray-50/50 text-gray-400 text-[10px] uppercase tracking-widest italic">
                  <tr>
                    <th className="px-6 py-4">User</th>
                    <th className="px-6 py-4">Role</th>
                    <th className="px-6 py-4">Joined</th>
                    <th className="px-6 py-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {profiles.map((profile, idx) => (
                    <tr key={profile.id || profile.uid || `prof-${idx}`} className="hover:bg-gray-50/50 transition-colors">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center font-bold text-xs text-gray-400">
                            {profile.displayName ? profile.displayName[0] : "U"}
                          </div>
                          <div>
                            <p className="text-sm font-bold text-gray-900">{profile.displayName}</p>
                            <p className="text-xs text-gray-400">
                              {profile.username || (profile.email && (profile.email.endsWith("@modernmanager.com") ? profile.email.replace("@modernmanager.com", "") : (profile.email.endsWith("@modernmanager.local") ? profile.email.replace("@modernmanager.local", "") : profile.email)))}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <select 
                          value={profile.role}
                          onChange={(e) => handleUpdateRole(profile.uid, e.target.value as UserRole)}
                          className={cn(
                            "text-xs font-bold uppercase tracking-wider py-1.5 px-3 rounded-full border-none focus:ring-0 cursor-pointer",
                            profile.role === "admin" ? "bg-purple-50 text-purple-700" :
                            profile.role === "accountant" ? "bg-blue-50 text-blue-700" : "bg-orange-50 text-orange-700"
                          )}
                        >
                          <option value="admin">Administrator</option>
                          <option value="accountant">Accountant</option>
                          <option value="sales">Sales Staff</option>
                        </select>
                      </td>
                      <td className="px-6 py-4 text-xs text-gray-400 font-medium">
                        {format(new Date(profile.createdAt), "MMM dd, yyyy")}
                      </td>
                      <td className="px-6 py-4">
                        <span className="flex items-center gap-1.5 text-xs font-bold text-green-500 uppercase tracking-widest">
                          <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                          Active
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* EXHAUSTIVE SYSTEM BACKUP & COMPLIANCE EXTRACTION CARD */}
      <section className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-lg font-black flex items-center gap-2 text-slate-900">
              <Archive className="w-5 h-5 text-indigo-500" />
              Automated Daily Backup & Archival Engine
            </h3>
            <p className="text-xs text-slate-400 uppercase pl-1 font-semibold tracking-wider">
              Permanent document compliance ledger & direct data extraction exports
            </p>
          </div>
          
          <div className="flex items-center gap-2">
            <button
              onClick={scanDataPools}
              disabled={scanning}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl font-bold text-xs uppercase tracking-wide transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", scanning && "animate-spin")} />
              {scanning ? "Syncing..." : "Scan DB Stats"}
            </button>
            
            <button
              onClick={handleExportFullJSON}
              disabled={exportingFull}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs uppercase tracking-wide transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Database className={cn("w-3.5 h-3.5", exportingFull && "animate-pulse")} />
              {exportingFull ? "Packing..." : "Full JSON Snapshot"}
            </button>
          </div>
        </div>

        <div className="bg-white rounded-3xl border border-gray-100 p-6 md:p-8 shadow-sm space-y-6">
          <div className="p-4 bg-indigo-50/50 text-indigo-900 text-xs rounded-2xl border border-indigo-100/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-0.5">
              <p className="font-extrabold uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-indigo-600 animate-ping shrink-0" />
                Continuous Audit Sandbox Active
              </p>
              <p className="text-[11px] text-slate-500 font-semibold uppercase">
                Instant cryptographic client-side compile is certified secure & conforms to corporate archiving policies.
              </p>
            </div>
            <div className="text-right text-[10px] font-mono text-slate-400 uppercase font-black">
              System Health: Optimized
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              {
                id: "transactions",
                label: "Financial Ledger (Sales & Expenses)",
                desc: "Complete accounting log including sales, payouts, and company operational bills.",
                color: "bg-emerald-50 text-emerald-600 border-emerald-100",
                badge: "Ledger"
              },
              {
                id: "employees",
                label: "Staff Directory (Personnel)",
                desc: "Active salary registries, employee roles, joined dates, and contract details.",
                color: "bg-blue-50 text-blue-600 border-blue-100",
                badge: "Personnel"
              },
              {
                id: "attendance",
                label: "Daily Attendance Records",
                desc: "Audit logs of daily staff check-ins, lunch timestamps, and checkout markers.",
                color: "bg-yellow-50 text-yellow-700 border-yellow-200",
                badge: "Logistics"
              },
              {
                id: "suppliers",
                label: "Supplier Directory & Balances",
                desc: "Active list of supplier accounts, country origins, email metrics, and opening statements.",
                color: "bg-purple-50 text-purple-600 border-purple-100",
                badge: "Supply"
              },
              {
                id: "purchases",
                label: "Purchases Ledger (Invoices)",
                desc: "Sourcing invoices registry, invoice tags, payables, and due amounts.",
                color: "bg-pink-50 text-pink-600 border-pink-100",
                badge: "Sourcing"
              },
              {
                id: "supplierTransactions",
                label: "Supplier Settlement Ledger",
                desc: "Individual credit, debit, refund settlement log entries for supplier balances.",
                color: "bg-teal-50 text-teal-600 border-teal-100",
                badge: "Transactions"
              },
              {
                id: "banks",
                label: "Bank Accounts & Vaults",
                desc: "Active liquid bank deposit account statements and current balance totals.",
                color: "bg-amber-50 text-amber-600 border-amber-100",
                badge: "Assets"
              },
              {
                id: "categories",
                label: "Operational Categories List",
                desc: "Custom categorizer classifications for mapping transactions.",
                color: "bg-indigo-50 text-indigo-600 border-indigo-100",
                badge: "Taxonomy"
              },
              {
                id: "departments",
                label: "Corporate Departments List",
                desc: "Registered branches, corporate divisions, and functional teams.",
                color: "bg-slate-50 text-slate-600 border-slate-100",
                badge: "Structure"
              }
            ].map((pool) => {
              const liveCount = counts[pool.id] !== undefined ? counts[pool.id] : null;
              
              return (
                <div 
                  key={pool.id} 
                  className="p-5 border border-slate-100 hover:border-slate-200 hover:shadow-xs rounded-2xl flex flex-col justify-between transition-all group bg-slate-50/20"
                >
                  <div className="space-y-1.5 mb-4">
                    <div className="flex items-center justify-between">
                      <span className={cn("px-2 py-0.5 rounded text-[9px] font-extrabold uppercase tracking-wide", pool.color)}>
                        {pool.badge}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 font-bold bg-white px-2 py-0.5 rounded border border-slate-100">
                        {scanning ? (
                          <RefreshCw className="w-2.5 h-2.5 animate-spin inline" />
                        ) : liveCount !== null ? (
                          `${liveCount} Recs`
                        ) : (
                          "Ready"
                        )}
                      </span>
                    </div>
                    
                    <h4 className="text-xs font-black text-slate-800 group-hover:text-slate-900 leading-snug">{pool.label}</h4>
                    <p className="text-[10.5px] text-slate-400 leading-relaxed font-semibold">{pool.desc}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100/50">
                    <button
                      onClick={() => handleExportPool(pool.id, "csv", pool.label)}
                      disabled={exportingId !== null}
                      id={`backup-dl-csv-${pool.id}`}
                      className="px-2 py-1.5 bg-slate-50 hover:bg-emerald-50 text-slate-600 hover:text-emerald-700 rounded-lg text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1 cursor-pointer transition-all border border-transparent hover:border-emerald-100 disabled:opacity-50"
                    >
                      {exportingId === `${pool.id}-csv` ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <Download className="w-3 h-3" />
                      )}
                      Excel (CSV)
                    </button>
                    
                    <button
                      onClick={() => handleExportPool(pool.id, "pdf", pool.label)}
                      disabled={exportingId !== null}
                      id={`backup-dl-pdf-${pool.id}`}
                      className="px-2 py-1.5 bg-slate-50 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 rounded-lg text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1 cursor-pointer transition-all border border-transparent hover:border-indigo-100 disabled:opacity-50"
                    >
                      {exportingId === `${pool.id}-pdf` ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <FileText className="w-3 h-3" />
                      )}
                      PDF Report
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Supabase PostgreSQL Schema & Migration Hub */}
      <SupabaseSqlHub />

      {isSuperAdmin && (
        <div className="space-y-6">
          <h3 className="text-xl font-bold flex items-center gap-2 text-red-600">
            <ShieldAlert className="w-6 h-6" />
            Danger Zone
          </h3>
          <div className="bg-red-50 rounded-3xl p-8 border border-red-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="space-y-1">
              <p className="font-bold text-red-900 text-lg">Wipe Database & Seed Blank Slate</p>
              <p className="text-sm text-red-700 max-w-xl">
                This will instantly and permanently erase all demo data (transactions, staff accounts, attendance records, bank stats, and categories) to restore a fresh blank environment.
              </p>
            </div>
            <button
              onClick={handleWipeDatabase}
              disabled={isWiping}
              className="px-8 py-4 bg-red-600 hover:bg-red-700 text-white rounded-2xl font-black text-xs uppercase tracking-widest transition-all shadow-lg active:scale-95 disabled:opacity-50"
            >
              {isWiping ? "Wiping Database..." : "Remove Demo Data"}
            </button>
          </div>
        </div>
      )}

      <div className="bg-gray-900 rounded-3xl p-8 text-white relative overflow-hidden">
        <div className="relative z-10">
          <h3 className="text-2xl font-bold mb-2">Need bulk imports?</h3>
          <p className="text-gray-400 max-w-lg mb-6">Contact administrator to upload large inventory or transaction datasets via JSON migration.</p>
          <button className="px-6 py-3 bg-white text-gray-900 rounded-2xl font-bold hover:bg-gray-100 transition-all active:scale-95">Contact Admin</button>
        </div>
        <LayoutGrid className="absolute -right-10 -bottom-10 w-64 h-64 text-white/5 rotate-12" />
      </div>
    </div>
  );
}
