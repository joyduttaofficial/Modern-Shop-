import React, { useState, useEffect } from "react";
import { User } from "firebase/auth";
import { collection, onSnapshot, query, orderBy, where, doc, getDocs, writeBatch, setDoc, deleteDoc } from "firebase/firestore";
import { db, OperationType, handleFirestoreError, handleSnapshotError } from "@/src/lib/firebase";
import { Transaction, UserRole, Employee } from "@/src/types";
import { cn, formatCurrency } from "@/src/lib/utils";
import { Calendar, UserCircle, Save, CheckCircle, Loader2, Home, ChevronRight, ShoppingCart, Printer, FileText, Receipt } from "lucide-react";
import { format, startOfDay, endOfDay } from "date-fns";
import { useLanguage } from "../contexts/LanguageContext";
import { exportHtmlToPdf, escapePdfHtml } from "@/src/lib/pdfExport";
import {
  saveSalesRecordToIndexedDB,
  getSalesRecordFromIndexedDB,
  getTransactionsFromIndexedDB,
  OfflineSaleRecord
} from "@/src/lib/indexedDbFallback";

export default function NewSale({ 
  user, 
  role, 
  editDate, 
  onClearEditDate,
  onSaveSuccess
}: { 
  user: User; 
  role: UserRole; 
  editDate?: string; 
  onClearEditDate?: () => void; 
  onSaveSuccess?: () => void;
}) {
  const { language, t, formatCurrency, formatDate, formatNumber, translateValue } = useLanguage();
  const [employees, setEmployees] = useState<Employee[]>([]);
  
  // Marketing & white-labeled branding parameters
  const [companyName, setCompanyName] = useState("Modern Cloth Store");
  const [companyPoweredBy, setCompanyPoweredBy] = useState("Powered by ModernManager");
  const [showPoweredBy, setShowPoweredBy] = useState(true);
  const [companyPhone, setCompanyPhone] = useState("+880 1234 567890");
  const [companyEmail, setCompanyEmail] = useState("info@modernmanager.com");
  const [companyAddress, setCompanyAddress] = useState("Dhaka, Bangladesh");

  useEffect(() => {
    const unsub = onSnapshot(doc(db, "settings", "company"), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setCompanyName(data.companyName || "Modern Cloth Store");
        setCompanyPoweredBy(data.companyPoweredBy || "Powered by ModernManager");
        setShowPoweredBy(data.showPoweredBy ?? true);
        setCompanyPhone(data.companyPhone || "+880 1234 567890");
        setCompanyEmail(data.companyEmail || "info@modernmanager.com");
        setCompanyAddress(data.companyAddress || "Dhaka, Bangladesh");
      }
    }, (error) => {
      handleSnapshotError(error, OperationType.GET, "settings/company");
    });
    return () => unsub();
  }, []);
  const [loadingEmployees, setLoadingEmployees] = useState(true);
  const [loadingSales, setLoadingSales] = useState(false);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);

  // Form states
  const [selectedDate, setSelectedDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [dayName, setDayName] = useState(format(new Date(), "EEEE"));

  // Check if routed with editDate
  useEffect(() => {
    if (editDate) {
      setSelectedDate(editDate);
      if (onClearEditDate) {
        onClearEditDate();
      }
    }
  }, [editDate, onClearEditDate]);

  // Key: Employee ID, Value: sale amount as string
  const [salesAmounts, setSalesAmounts] = useState<Record<string, string>>({});
  // Key: Employee ID, Value: Transaction Doc ID if it exists
  const [salesTxIds, setSalesTxIds] = useState<Record<string, string>>({});

  // Wholesale and total deposit states
  const [wholesaleAmount, setWholesaleAmount] = useState<string>("");
  const [wholesaleTxId, setWholesaleTxId] = useState<string>("");

  const [depositAmount, setDepositAmount] = useState<string>("");
  const [depositTxId, setDepositTxId] = useState<string>("");

  // Sync Day name when Date is selected
  useEffect(() => {
    if (selectedDate) {
      try {
        const parsedDate = new Date(selectedDate);
        if (!isNaN(parsedDate.getTime())) {
          setDayName(format(parsedDate, "EEEE"));
        }
      } catch (e) {
        // ignore
      }
    }
  }, [selectedDate]);

  // Load Employees (filtered in UI/Logic for "Sales" department)
  useEffect(() => {
    setLoadingEmployees(true);
    const unsub = onSnapshot(collection(db, "employees"), (snap) => {
      const allEmps = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Employee));
      // Filter for active employees in specified target sales departments/sections
      const salesEmps = allEmps.filter(emp => {
        if (emp.status !== "active") return false;
        const dept = (emp.department || "").toLowerCase().trim();
        return (
          dept === "sales" ||
          dept === "fast accountant" ||
          dept === "men's section" ||
          dept === "mens section" ||
          dept === "men section" ||
          dept === "sales ladies' section" ||
          dept === "sales ladies section" ||
          dept === "ladies' section" ||
          dept === "ladies section" ||
          dept.includes("sales") ||
          dept.includes("men's") ||
          dept.includes("mens") ||
          dept.includes("ladies") ||
          dept.includes("accountant")
        );
      });
      // Sort employees with section priority (Men's Section first, then Ladies' Section, then others)
      salesEmps.sort((a, b) => {
        const getSectionScore = (emp: Employee) => {
          const role = (emp.role || "").toLowerCase();
          const name = (emp.name || "").toLowerCase();
          const dept = (emp.department || "").toLowerCase();

          // Check if Men's Section
          const isMens = 
            role.includes("men's") || role.includes("mens") ||
            name.includes("men's") || name.includes("mens") ||
            dept.includes("men's") || dept.includes("mens") ||
            /\b(men|gents|gent)\b/i.test(role) || /\b(men|gents|gent)\b/i.test(name) || /\b(men|gents|gent)\b/i.test(dept);

          if (isMens) return 1;

          // Check if Ladies' Section
          const isLadies = 
            role.includes("ladies") || role.includes("women") || role.includes("lady") ||
            name.includes("ladies") || name.includes("women") || name.includes("lady") ||
            dept.includes("ladies") || dept.includes("women") || dept.includes("lady") ||
            /\b(ladies|lady|women|woman|girls|girl)\b/i.test(role) || /\b(ladies|lady|women|woman|girls|girl)\b/i.test(name) || /\b(all-ladies)\b/i.test(dept);

          if (isLadies) return 2;

          return 3;
        };

        const scoreA = getSectionScore(a);
        const scoreB = getSectionScore(b);

        if (scoreA !== scoreB) {
          return scoreA - scoreB;
        }

        const dateA = a.joinedDate ? new Date(a.joinedDate).getTime() : 0;
        const dateB = b.joinedDate ? new Date(b.joinedDate).getTime() : 0;
        if (dateA !== dateB) return dateA - dateB;
        return (a.name || "").localeCompare(b.name || "");
      });
      setEmployees(salesEmps);
      setLoadingEmployees(false);
    }, (error) => {
      handleSnapshotError(error, OperationType.LIST, "employees");
      setLoadingEmployees(false);
    });

    return () => unsub();
  }, []);

  // Sync existing Sales transactions for the selected Date
  useEffect(() => {
    async function fetchExistingSales() {
      if (!selectedDate) return;
      setLoadingSales(true);
      try {
        // Get start and end range for the chosen date to query Firestore safely
        const start = startOfDay(new Date(selectedDate));
        const end = endOfDay(new Date(selectedDate));

        const rangeStartStr = new Date(start.getTime() - 86400000).toISOString().slice(0, 10);
        const rangeEndStr = new Date(end.getTime() + 86400000).toISOString();
        const q = query(
          collection(db, "transactions"),
          where("date", ">=", rangeStartStr),
          where("date", "<=", rangeEndStr)
        );

        const snap = await getDocs(q);
        const allTxs = snap.docs.map(d => ({ id: d.id, ...d.data() } as Transaction));
        
        // Filter daily "Employee Sales" client-side
        const dailyEmployeeSales = allTxs.filter(tx => {
          if (tx.category !== "Employee Sales") return false;
          const txDate = new Date(tx.date);
          return txDate >= start && txDate <= end;
        });

        // Map existing transactions to states
        const amounts: Record<string, string> = {};
        const txIds: Record<string, string> = {};

        dailyEmployeeSales.forEach(tx => {
          if (tx.employeeId) {
            amounts[tx.employeeId] = tx.amount.toString();
            txIds[tx.employeeId] = tx.id || "";
          }
        });

        setSalesAmounts(amounts);
        setSalesTxIds(txIds);

        // Find existing Wholesale Sales transaction
        const dailyWholesaleTx = allTxs.find(tx => {
          if (tx.category !== "Wholesale Sales") return false;
          const txDate = new Date(tx.date);
          return txDate >= start && txDate <= end;
        });

        if (dailyWholesaleTx) {
          setWholesaleAmount(dailyWholesaleTx.amount.toString());
          setWholesaleTxId(dailyWholesaleTx.id || "");
        } else {
          setWholesaleAmount("");
          setWholesaleTxId("");
        }

        // Find existing Total Deposit transaction
        const dailyDepositTx = allTxs.find(tx => {
          if (tx.category !== "Total Deposit") return false;
          const txDate = new Date(tx.date);
          return txDate >= start && txDate <= end;
        });

        if (dailyDepositTx) {
          setDepositAmount(dailyDepositTx.amount.toString());
          setDepositTxId(dailyDepositTx.id || "");
        } else {
          setDepositAmount("");
          setDepositTxId("");
        }
      } catch (error) {
        // Offline / Unreachable Fallback: Retrieve existing record from IndexedDB
        try {
          const cachedRecord = await getSalesRecordFromIndexedDB(selectedDate);
          if (cachedRecord) {
            const amounts: Record<string, string> = {};
            for (const [empId, val] of Object.entries(cachedRecord.employeeSales)) {
              amounts[empId] = val.toString();
            }
            setSalesAmounts(amounts);
            setWholesaleAmount(cachedRecord.wholesaleAmount ? cachedRecord.wholesaleAmount.toString() : "");
            setDepositAmount(cachedRecord.depositAmount ? cachedRecord.depositAmount.toString() : "");
          } else {
            const cachedTxs = await getTransactionsFromIndexedDB();
            const start = startOfDay(new Date(selectedDate));
            const end = endOfDay(new Date(selectedDate));
            const dailySales = cachedTxs.filter(tx => {
              const txDate = new Date(tx.date);
              return txDate >= start && txDate <= end;
            });
            const amounts: Record<string, string> = {};
            dailySales.forEach(tx => {
              if (tx.category === "Employee Sales" && tx.employeeId) {
                amounts[tx.employeeId] = tx.amount.toString();
              }
            });
            setSalesAmounts(amounts);
            const wTx = dailySales.find(tx => tx.category === "Wholesale Sales");
            if (wTx) setWholesaleAmount(wTx.amount.toString());
            const dTx = dailySales.find(tx => tx.category === "Total Deposit");
            if (dTx) setDepositAmount(dTx.amount.toString());
          }
        } catch (e) {
          console.warn("IndexedDB read error in NewSale:", e);
        }
        handleSnapshotError(error, OperationType.LIST, "transactions");
      } finally {
        setLoadingSales(false);
      }
    }

    fetchExistingSales();
  }, [selectedDate]);

  // Handle saving of all amounts in bulk (Batch)
  const handleSaveSales = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSuccess(false);

    try {
      const batch = writeBatch(db);

      for (const emp of employees) {
        if (!emp.id) continue;
        const currentAmountStr = salesAmounts[emp.id] || "";
        const currentAmount = parseFloat(currentAmountStr) || 0;
        const existingTxId = salesTxIds[emp.id];

        if (currentAmount > 0) {
          if (existingTxId) {
            // Update existing transaction
            const txRef = doc(db, "transactions", existingTxId);
            batch.update(txRef, {
              amount: currentAmount,
              date: new Date(selectedDate).toISOString()
            });
          } else {
            // Create new transaction doc reference
            const newTxRef = doc(collection(db, "transactions"));
            const newTx: Transaction = {
              date: new Date(selectedDate).toISOString(),
              type: "income",
              category: "Employee Sales",
              amount: currentAmount,
              paymentMethod: "Cash",
              notes: `Daily Sales for ${emp.name}`,
              createdBy: user.uid,
              employeeId: emp.id,
              subCategory: emp.name
            };
            batch.set(newTxRef, newTx);
          }
        } else if (existingTxId) {
          // Amount was deleted or set to 0, delete the old transaction
          const txRef = doc(db, "transactions", existingTxId);
          batch.delete(txRef);
        }
      }

      // Save Wholesale Sales
      const currentWholesale = parseFloat(wholesaleAmount) || 0;
      if (currentWholesale > 0) {
        if (wholesaleTxId) {
          const txRef = doc(db, "transactions", wholesaleTxId);
          batch.update(txRef, {
            amount: currentWholesale,
            date: new Date(selectedDate).toISOString()
          });
        } else {
          const newTxRef = doc(collection(db, "transactions"));
          const newTx: Transaction = {
            date: new Date(selectedDate).toISOString(),
            type: "income",
            category: "Wholesale Sales",
            amount: currentWholesale,
            paymentMethod: "Cash",
            notes: `Wholesale Sales for ${selectedDate}`,
            createdBy: user.uid,
            subCategory: "Wholesale"
          };
          batch.set(newTxRef, newTx);
        }
      } else if (wholesaleTxId) {
        const txRef = doc(db, "transactions", wholesaleTxId);
        batch.delete(txRef);
      }

      // Save Total Deposit
      const currentDeposit = parseFloat(depositAmount) || 0;
      if (currentDeposit > 0) {
        if (depositTxId) {
          const txRef = doc(db, "transactions", depositTxId);
          batch.update(txRef, {
            amount: currentDeposit,
            date: new Date(selectedDate).toISOString()
          });
        } else {
          const newTxRef = doc(collection(db, "transactions"));
          const newTx: Transaction = {
            date: new Date(selectedDate).toISOString(),
            type: "income",
            category: "Total Deposit",
            amount: currentDeposit,
            paymentMethod: "Cash",
            notes: `Total Deposit for ${selectedDate}`,
            createdBy: user.uid,
            subCategory: "Deposit"
          };
          batch.set(newTxRef, newTx);
        }
      } else if (depositTxId) {
        const txRef = doc(db, "transactions", depositTxId);
        batch.delete(txRef);
      }

      await batch.commit();

      // Refresh mapping by manually querying again (triggered via slight state refresh or fake delay)
      setSuccess(true);
      setTimeout(() => {
        setSuccess(false);
        if (onSaveSuccess) {
          onSaveSuccess();
        }
      }, 1500);
    } catch (error) {
      const errStr = error instanceof Error ? error.message : String(error);
      const isOfflineErr = !navigator.onLine || 
        errStr.toLowerCase().includes("offline") || 
        errStr.toLowerCase().includes("unavailable") || 
        errStr.toLowerCase().includes("quota") ||
        errStr.toLowerCase().includes("could not reach");

      if (isOfflineErr) {
        try {
          const empSalesMap: Record<string, number> = {};
          for (const emp of employees) {
            if (emp.id && salesAmounts[emp.id]) {
              const val = parseFloat(salesAmounts[emp.id]) || 0;
              if (val > 0) empSalesMap[emp.id] = val;
            }
          }

          const record: OfflineSaleRecord = {
            date: selectedDate,
            dayName: format(new Date(selectedDate), "EEEE"),
            employeeSales: empSalesMap,
            wholesaleAmount: parseFloat(wholesaleAmount) || 0,
            depositAmount: parseFloat(depositAmount) || 0,
            totalSales: Object.values(empSalesMap).reduce((a, b) => a + b, 0) + (parseFloat(wholesaleAmount) || 0),
            savedAt: new Date().toISOString(),
            syncedToFirestore: false
          };

          await saveSalesRecordToIndexedDB(record, true);
          setSuccess(true);
          alert("Offline Mode: Sales sheet saved safely to IndexedDB. It will automatically synchronize when connection to Cloud Firestore is restored.");
          setTimeout(() => {
            setSuccess(false);
            if (onSaveSuccess) onSaveSuccess();
          }, 1500);
        } catch (e) {
          console.error("Failed to save offline sales record in IndexedDB:", e);
        }
      } else {
        handleFirestoreError(error, OperationType.UPDATE, "transactions");
      }
    } finally {
      setSaving(false);
      // Re-trigger the selectedDate sync to reload the salesTxIds
      setSelectedDate(prev => prev);
    }
  };

  const handleGenerateInvoicePDF = async () => {
    const tableRowsHtml = employees.map((emp, index) => {
      const amountValue = salesAmounts[emp.id!] || "0.00";
      return `
        <tr>
          <td style="text-align: center; font-weight: bold;">${index + 1}</td>
          <td style="font-weight: 700; color: #0f172a;">${escapePdfHtml(emp.name)}</td>
          <td style="font-weight: 600; text-transform: uppercase;">${escapePdfHtml(emp.role)}</td>
          <td>${escapePdfHtml(emp.department || "Sales")}</td>
          <td class="font-mono" style="text-align: right; font-weight: 800; color: #0f172a;">৳${(parseFloat(amountValue) || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
        </tr>
      `;
    }).join("");

    const wholesaleFloat = parseFloat(wholesaleAmount) || 0;
    const depositFloat = parseFloat(depositAmount) || 0;
    const syncStatus = Object.keys(salesTxIds).length > 0 ? "LEDGER SYNCED" : "DRAFT STATEMENT";

    const htmlContent = `
      <div style="font-size: 11.5px; color: #0f172a; line-height: 1.5;">
        <!-- Info Split Box -->
        <div class="pdf-keep-together" style="display: flex; background-color: rgba(248, 250, 252, 0.9); border: 1px solid #cbd5e1; border-left: 4px solid #dc2626; border-radius: 8px; padding: 12px 14px; margin-bottom: 16px;">
          <div style="flex: 1; padding-right: 12px; border-right: 1px solid #e2e8f0;">
            <div style="font-size: 9.5px; font-weight: 800; color: #475569; text-transform: uppercase; margin-bottom: 4px;">STATEMENT INVOICE METADATA</div>
            <div style="font-size: 11px;"><strong>Reference:</strong> <span class="font-mono">INV-SL-${selectedDate.replace(/-/g, "")}</span></div>
            <div style="font-size: 11px;"><strong>Created By:</strong> ${escapePdfHtml(user.email || "")} (${escapePdfHtml(role)})</div>
          </div>
          <div style="flex: 1; padding-left: 12px;">
            <div style="font-size: 9.5px; font-weight: 800; color: #475569; text-transform: uppercase; margin-bottom: 4px;">STATEMENT DETAILS</div>
            <div style="font-size: 11px;"><strong>Sales Date:</strong> ${format(new Date(selectedDate), "dd MMM yyyy (EEEE)")}</div>
            <div style="font-size: 11px;"><strong>Save Status:</strong> ${syncStatus}</div>
          </div>
        </div>

        <!-- Table -->
        <div style="margin-bottom: 18px;">
          <table>
            <thead>
              <tr>
                <th style="width: 40px; text-align: center;">S.No</th>
                <th>Sales Officer</th>
                <th>Designation</th>
                <th>Department</th>
                <th style="text-align: right;">Daily Inflow Volume (৳)</th>
              </tr>
            </thead>
            <tbody>
              ${tableRowsHtml}
            </tbody>
          </table>
        </div>

        <!-- Summary Box -->
        <div class="pdf-keep-together" style="display: flex; justify-content: flex-end; margin-bottom: 24px;">
          <div style="width: 280px; background-color: rgba(248, 250, 252, 0.92); border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px;">
            <div style="display: flex; justify-content: space-between; margin-bottom: 6px; font-size: 11px;">
              <span style="color: #64748b;">Total Staff Sales:</span>
              <span class="font-mono" style="font-weight: 700;">৳${totalSale.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            </div>
            <div style="display: flex; justify-content: space-between; margin-bottom: 6px; font-size: 11px;">
              <span style="color: #64748b;">Wholesale Sales (+):</span>
              <span class="font-mono" style="font-weight: 700;">৳${wholesaleFloat.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            </div>
            <div style="display: flex; justify-content: space-between; margin-bottom: 8px; font-size: 11px; padding-bottom: 6px; border-bottom: 1px dashed #cbd5e1;">
              <span style="color: #64748b;">Due Sales (-):</span>
              <span class="font-mono" style="font-weight: 700; color: #ef4444;">৳${depositFloat.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            </div>
            <div style="display: flex; justify-content: space-between; padding: 8px 10px; background-color: #0f172a; color: #ffffff; border-radius: 6px; font-size: 12px; font-weight: 800;">
              <span>Grand Net Total:</span>
              <span class="font-mono" style="color: #10b981;">৳${grandTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            </div>
          </div>
        </div>

        <!-- Signatures -->
        <div class="pdf-keep-together" style="display: flex; justify-content: space-between; margin-top: 38px; padding-top: 10px;">
          <div style="width: 210px; text-align: center; border-top: 1px dashed #64748b; padding-top: 6px; font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase;">
            PREPARED BY (STAFF SIGNATURE)
          </div>
          <div style="width: 210px; text-align: center; border-top: 1px dashed #64748b; padding-top: 6px; font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase;">
            APPROVED BY (AUTHORIZED SIGNATURE)
          </div>
        </div>
      </div>
    `;

    await exportHtmlToPdf(htmlContent, `Invoice_Sales_${selectedDate}.pdf`, {
      company: {
        companyName,
        companyPhone,
        companyEmail,
        companyAddress,
        companyPoweredBy,
        showPoweredBy,
      },
      padHeader: {
        docType: "DAILY SALES INVOICE",
        title: "DAILY SALES SHIFT STATEMENT & INVOICE",
        subtitle: `Sales Date: ${format(new Date(selectedDate), "dd MMM yyyy (EEEE)")}`,
        accentColor: "#dc2626",
        metaRight: [
          { label: "Reference", value: `INV-SL-${selectedDate.replace(/-/g, "")}` },
          { label: "Status", value: syncStatus },
          { label: "Generated", value: format(new Date(), "dd/MM/yyyy HH:mm") },
        ],
      },
    });
  };

  const handleAmountChange = (empId: string, val: string) => {
    setSalesAmounts(prev => ({
      ...prev,
      [empId]: val
    }));
  };

  const totalSale = (Object.values(salesAmounts) as string[]).reduce<number>((acc, curr) => acc + (parseFloat(curr) || 0), 0);
  const grandTotal = totalSale + (parseFloat(wholesaleAmount) || 0) - (parseFloat(depositAmount) || 0);

  return (
    <div className="space-y-6">
      {/* Breadcrumbs and Topbar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight mb-1 text-gray-900">Sales</h2>
          <p className="text-sm text-gray-500 font-medium">Add/Update Sales</p>
        </div>
        <div className="flex items-center gap-2 text-xs font-bold text-gray-400">
          <span className="hover:text-gray-900 cursor-pointer flex items-center gap-1">
            <Home className="w-3.5 h-3.5" /> {t("Home")}
          </span>
          <ChevronRight className="w-3 h-3" />
          <span className="hover:text-gray-900 cursor-pointer">{t("Sales List")}</span>
          <ChevronRight className="w-3 h-3" />
          <span className="hover:text-gray-900 cursor-pointer text-gray-900">{t("New Sale")}</span>
          <ChevronRight className="w-3 h-3" />
          <span className="text-blue-600">{t("Sales")}</span>
        </div>
      </div>

      {/* Sales Mode Switcher Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-2 bg-white rounded-2xl border border-gray-200 shadow-2xs">
        <div className="flex items-center gap-2">
          <div className="px-4 py-2 rounded-xl text-xs font-black bg-gray-900 text-white shadow-xs flex items-center gap-2">
            <UserCircle className="w-4 h-4 text-white" />
            <span>স্টাফ দৈনিক সেল (Staff Daily Sales)</span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (typeof window !== "undefined") {
                window.location.hash = "#counterSale";
                window.dispatchEvent(new HashChangeEvent("hashchange"));
              }
            }}
            className="px-4 py-2 rounded-xl text-xs font-bold text-gray-700 hover:text-gray-900 hover:bg-gray-50 transition-all flex items-center gap-2 cursor-pointer border border-transparent hover:border-gray-200"
          >
            <Receipt className="w-4 h-4 text-gray-700" />
            <span>কাউন্টার সেল (স্লিপ ভিত্তিক এন্ট্রি)</span>
          </button>
        </div>

        <p className="text-[11px] text-gray-500 font-medium hidden md:block px-2">
          কাউন্টার সেল থেকে স্লিপ অনুযায়ী দ্রুত টাকা ইনপুট ও সমান সমান মিলকরণ করুন
        </p>
      </div>

      {success && (
        <div className="bg-emerald-50 border border-emerald-100 p-4 rounded-2xl flex items-center gap-3 text-emerald-800 animate-in fade-in duration-300">
          <CheckCircle className="w-5 h-5 text-emerald-500 shrink-0" />
          <div>
            <span className="font-bold text-sm block">{t("Daily sales recorded successfully!")}</span>
            <span className="text-xs text-emerald-600">{t("Transactions ledger has been synchronized for the select date.")}</span>
          </div>
        </div>
      )}

      {/* Main Form Container */}
      <div className="bg-white rounded-3xl border border-gray-100 shadow-sm overflow-hidden p-4 sm:p-8">
        <form onSubmit={handleSaveSales} className="space-y-6 sm:space-y-8">
          {/* Top Selection Row */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 pb-6 border-b border-gray-100">
            {/* Sales Date field */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-red-500 uppercase tracking-widest flex items-center gap-1.5 pl-1">
                {t("Sales Date")} <span className="text-red-500 font-bold">*</span>
              </label>
              <div className="relative">
                <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400 pointer-events-none" />
                <input
                  type="date"
                  required
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="w-full pl-12 pr-4 py-3.5 sm:py-4 bg-gray-50 hover:bg-gray-100/50 rounded-2xl border-none focus:ring-2 focus:ring-gray-200 transition-all font-bold text-gray-800"
                />
              </div>
            </div>

            {/* Day display field */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-red-500 uppercase tracking-widest pl-1">
                {t("Day")} <span className="text-red-500 font-bold">*</span>
              </label>
              <select
                disabled
                value={dayName}
                className="w-full px-4 py-3.5 sm:py-4 bg-gray-100 rounded-2xl border-none font-bold text-gray-500 cursor-not-allowed appearance-none"
              >
                <option value={dayName}>{language === "bn" ? translateValue(dayName) : dayName}</option>
              </select>
            </div>
          </div>

          {/* Daily Table of filtered Sales Employees */}
          <div className="space-y-4">
            <div className="flex justify-between items-center px-1">
              <h3 className="font-bold text-gray-800 text-base sm:text-lg flex items-center gap-2">
                <ShoppingCart className="w-5 h-5 text-gray-500" />
                {t("Staff Sales Entry")}
              </h3>
              <span className="text-[11px] sm:text-xs font-semibold px-2.5 sm:px-3 py-1 bg-blue-50 text-blue-600 rounded-full">
                {formatNumber(employees.length)} {t("Sales Officers")}
              </span>
            </div>

            <div className="border border-gray-100 rounded-2xl overflow-hidden shadow-sm">
              <div className="grid grid-cols-12 bg-[#2D7BBF] text-white text-xs sm:text-sm font-bold p-3 sm:p-4">
                <div className="col-span-7 sm:col-span-8">{t("Employee Name")}</div>
                <div className="col-span-5 sm:col-span-4 text-center">{t("Amount")}</div>
              </div>

              {loadingEmployees ? (
                <div className="py-20 text-center text-gray-400 font-medium">
                  <Loader2 className="w-8 h-8 animate-spin mx-auto mb-3 text-blue-500" />
                  {t("Loading active staff roster...")}
                </div>
              ) : employees.length === 0 ? (
                <div className="p-10 sm:p-16 text-center text-gray-400 bg-gray-50/50 italic">
                  {t("No active employees exist in the designated sales departments.")}
                  <p className="not-italic text-xs text-gray-500 mt-2 font-medium">
                    {t("Go to the Employees tab and set their department to one of: Sales, Fast Accountant, Men's Section, or Sales Ladies' Section.")}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-gray-100 bg-white">
                  {employees.map(emp => {
                    const avatarImage = emp.documents?.find(d => d.type.startsWith("image/"));
                    const amountValue = salesAmounts[emp.id!] || "";

                    return (
                      <div key={emp.id} className="grid grid-cols-12 items-center p-3 sm:p-4 hover:bg-slate-50/50 transition-colors gap-2 sm:gap-4">
                        {/* Profile Photo and Employee Details */}
                        <div className="col-span-7 sm:col-span-8 flex items-center gap-2.5 sm:gap-4 min-w-0">
                          <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-full overflow-hidden bg-blue-50 flex items-center justify-center border border-blue-100 shrink-0">
                            {avatarImage ? (
                              <img src={avatarImage.data} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <UserCircle className="w-5 h-5 sm:w-7 sm:h-7 text-blue-400" />
                            )}
                          </div>
                          <div className="truncate">
                            <p className="font-bold text-xs sm:text-sm text-gray-900 truncate">{emp.name}</p>
                            <p className="text-[9px] sm:text-[10px] font-bold text-gray-400 uppercase tracking-wider truncate">{t(emp.role)}</p>
                          </div>
                        </div>

                        {/* Amount Input */}
                        <div className="col-span-5 sm:col-span-4">
                          <div className="relative max-w-xs mx-auto">
                            <span className="absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 text-gray-400 text-xs font-bold font-mono">৳</span>
                            <input
                              type="number"
                              min="0"
                              placeholder="0.00"
                              value={amountValue}
                              onChange={(e) => handleAmountChange(emp.id!, e.target.value)}
                              disabled={loadingSales || saving}
                              className="w-full pl-6 sm:pl-7 pr-2.5 sm:pr-3 py-2.5 sm:py-3 border border-gray-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 rounded-xl outline-none font-bold text-xs sm:text-sm text-gray-800 bg-white transition-all text-right font-mono"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* Total / Summary Section below the Employee List */}
                  <div className="bg-gray-50/30 divide-y divide-gray-100 border-t border-gray-100">
                    {/* Total Sale */}
                    <div className="grid grid-cols-12 items-center p-3 sm:p-4">
                      <div className="col-span-7 sm:col-span-8 text-right font-bold text-gray-700 pr-3 sm:pr-10 text-xs sm:text-sm">
                        {t("Total Sale")}
                      </div>
                      <div className="col-span-5 sm:col-span-4 flex justify-between items-center px-1">
                        <div className="w-full max-w-xs mx-auto text-right pr-2 sm:pr-4 font-bold text-gray-900 font-mono text-xs sm:text-sm">
                          {formatNumber(totalSale.toFixed(2))}
                        </div>
                      </div>
                    </div>

                    {/* Wholesale */}
                    <div className="grid grid-cols-12 items-center p-2.5 sm:p-3">
                      <div className="col-span-7 sm:col-span-8 text-right font-bold text-gray-700 pr-3 sm:pr-10 text-xs sm:text-sm">
                        {t("Wholesale")}
                      </div>
                      <div className="col-span-5 sm:col-span-4">
                        <div className="relative max-w-xs mx-auto animate-in fade-in duration-200">
                          <input
                            type="number"
                            min="0"
                            placeholder={language === "bn" ? "পরিমাণ লিখুন" : "Enter amount"}
                            value={wholesaleAmount}
                            onChange={(e) => setWholesaleAmount(e.target.value)}
                            disabled={saving || loadingSales}
                            className="w-full px-3 sm:px-4 py-2.5 sm:py-3 border border-gray-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 rounded-xl outline-none font-medium text-xs sm:text-sm text-gray-700 bg-white transition-all placeholder:text-gray-400 text-right"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Due Sales */}
                    <div className="grid grid-cols-12 items-center p-2.5 sm:p-3">
                      <div className="col-span-7 sm:col-span-8 text-right font-bold text-gray-700 pr-3 sm:pr-10 text-xs sm:text-sm">
                        {t("Due Sales")}
                      </div>
                      <div className="col-span-5 sm:col-span-4">
                        <div className="relative max-w-xs mx-auto animate-in fade-in duration-200">
                          <input
                            type="number"
                            min="0"
                            placeholder={language === "bn" ? "পরিমাণ লিখুন" : "Enter amount"}
                            value={depositAmount}
                            onChange={(e) => setDepositAmount(e.target.value)}
                            disabled={saving || loadingSales}
                            className="w-full px-3 sm:px-4 py-2.5 sm:py-3 border border-gray-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 rounded-xl outline-none font-medium text-xs sm:text-sm text-gray-700 bg-gray-50 hover:bg-gray-100/50 transition-all placeholder:text-gray-400 text-right"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Grand Total */}
                    <div className="grid grid-cols-12 items-center p-3 sm:p-4">
                      <div className="col-span-7 sm:col-span-8 text-right font-bold text-gray-700 pr-3 sm:pr-10 text-xs sm:text-sm">
                        {t("Grand Total")}
                      </div>
                      <div className="col-span-5 sm:col-span-4 flex justify-between items-center px-1">
                        <div className="w-full max-w-xs mx-auto text-right pr-2 sm:pr-4 font-bold text-emerald-600 font-mono text-sm sm:text-base">
                          {formatNumber(grandTotal.toFixed(2))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Action Buttons */}
          {employees.length > 0 && (
            <div className="pt-6 flex flex-col md:flex-row items-center gap-4">
              <button
                id="download-invoice-btn"
                type="button"
                onClick={handleGenerateInvoicePDF}
                className="w-full md:w-1/2 bg-slate-900 hover:bg-slate-800 text-white py-4 font-bold flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.99] rounded-xl text-base"
              >
                <Printer className="w-5 h-5 text-amber-400" />
                <span>{t("Download Invoice PDF")}</span>
              </button>
              <button
                id="save-sales-btn"
                type="submit"
                disabled={saving || loadingSales || success}
                className={cn(
                  "w-full md:w-1/2 py-4 font-bold flex items-center justify-center transition-all cursor-pointer active:scale-[0.99] disabled:opacity-55 rounded-xl text-base text-white",
                  success ? "bg-emerald-600 hover:bg-emerald-700" : "bg-[#D12765] hover:bg-[#B41A50]"
                )}
              >
                {saving ? (
                  <div className="flex items-center gap-2">
                    <Loader2 className="w-5 h-5 animate-spin text-white" />
                    <span>{t("saving...")}</span>
                  </div>
                ) : success ? (
                  <div className="flex items-center gap-2 animate-in fade-in zoom-in-95 duration-200">
                    <CheckCircle className="w-5 h-5 text-white animate-bounce" />
                    <span>{t("Saved Successfully!")}</span>
                  </div>
                ) : (
                  <span>{t("save")}</span>
                )}
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Footer */}
      <div className="flex flex-col sm:flex-row justify-between items-center text-[11px] text-gray-400 pt-6 px-2 font-medium border-t border-gray-100 mt-8">
        <div>
          Copyright &copy; 2026-2027 {companyName}. {showPoweredBy ? companyPoweredBy : "All rights reserved."}
        </div>
        <div className="mt-1 sm:mt-0 font-semibold text-gray-500">
          Corporate System v2.4
        </div>
      </div>
    </div>
  );
}
