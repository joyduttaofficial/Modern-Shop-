import React, { useState, useEffect, useMemo } from "react";
import { User } from "firebase/auth";
import { 
  collection, 
  onSnapshot, 
  doc, 
  addDoc, 
  query, 
  orderBy, 
  deleteDoc, 
  getDoc,
  where,
  getDocs
} from "firebase/firestore";
import { db, OperationType, handleFirestoreError, handleSnapshotError, notifyFirestoreQuotaIfNeeded, cleanFirestoreData, updateDoc } from "@/src/lib/firebase";
import { CustomerProfile, CustomerPayment, CounterSale, SlipItem, Bank, Transaction } from "@/src/types";
import { cn, formatCurrency, getDefaultFilterYear, MonthFilterValue, matchesYearMonth, getYearMonthFirestoreRange } from "@/src/lib/utils";
import { exportHtmlToPdf, escapePdfHtml, PdfCompanyInfo } from "@/src/lib/pdfExport";
import { printHtmlWithCompanyPad, buildPrintableCompanyBannerHtml } from "@/src/lib/customerPrintHelpers";
import { saveCounterSaleToSupabase } from "@/src/lib/supabaseDb";
import { useLanguage } from "../contexts/LanguageContext";
import YearMonthFilter from "@/src/components/YearMonthFilter";
import { 
  Users, 
  Search, 
  FileText, 
  CreditCard, 
  DollarSign, 
  Printer, 
  Download, 
  Plus, 
  CheckCircle2, 
  AlertCircle, 
  Calendar, 
  Clock, 
  Phone, 
  MapPin, 
  UserPlus, 
  ArrowRight, 
  X, 
  Receipt, 
  TrendingUp, 
  RotateCcw,
  Sparkles,
  ShoppingBag,
  ExternalLink,
  ChevronRight,
  Filter,
  Trash2,
  RefreshCw,
  Percent
} from "lucide-react";
import { format } from "date-fns";
import { motion, AnimatePresence } from "motion/react";
import { logUserActivity, isSuperAdminUser } from "@/src/lib/activityLogger";

interface CustomerLedgerProps {
  user: User | null;
  role?: string;
  initialCustomerId?: string;
  onNavigateToCounterSale?: () => void;
}

export default function CustomerLedger({
  user,
  role,
  initialCustomerId,
  onNavigateToCounterSale
}: CustomerLedgerProps) {
  const { language, t, formatDate, formatNumber } = useLanguage();
  const isSuperAdmin = isSuperAdminUser(role || "", user?.email || undefined);

  // Company Branding parameters
  const [companyName, setCompanyName] = useState("Modern Cloth Store");
  const [companyTagline, setCompanyTagline] = useState("Since : 1983 - POS & Inventory");
  const [companyLogoUrl, setCompanyLogoUrl] = useState("");
  const [companyPhone, setCompanyPhone] = useState("+880 1234 567890");
  const [companyEmail, setCompanyEmail] = useState("info@modernmanager.com");
  const [companyAddress, setCompanyAddress] = useState("Dhaka, Bangladesh");
  const [companyPoweredBy, setCompanyPoweredBy] = useState("Powered by ModernManager");
  const [showPoweredBy, setShowPoweredBy] = useState(true);

  useEffect(() => {
    const unsub = onSnapshot(doc(db, "settings", "company"), (docSnap) => {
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
    }, (err) => {
      handleSnapshotError(err, OperationType.GET, "settings/company");
    });
    return () => unsub();
  }, []);

  const fullCompanyInfo: PdfCompanyInfo = useMemo(() => ({
    companyName,
    companyTagline,
    companyLogoUrl,
    companyPhone,
    companyEmail,
    companyAddress,
    companyPoweredBy,
    showPoweredBy,
  }), [companyName, companyTagline, companyLogoUrl, companyPhone, companyEmail, companyAddress, companyPoweredBy, showPoweredBy]);

  // Main collections state
  const [customers, setCustomers] = useState<CustomerProfile[]>([]);
  const [counterSales, setCounterSales] = useState<CounterSale[]>([]);
  const [customerPayments, setCustomerPayments] = useState<CustomerPayment[]>([]);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [loading, setLoading] = useState(true);

  // Selection & Filtering
  const [selectedYear, setSelectedYear] = useState<number>(() => getDefaultFilterYear());
  const [selectedMonth, setSelectedMonth] = useState<MonthFilterValue>("all");
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(initialCustomerId || "");
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<"all" | "due" | "clear">("all");
  const [activeLedgerTab, setActiveLedgerTab] = useState<"statement" | "sales" | "payments">("statement");

  // Payment Recording State ("Record Payment")
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<string>("Cash");
  const [paymentNotes, setPaymentNotes] = useState<string>("");
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);
  const [receiptToShow, setReceiptToShow] = useState<CustomerPayment | null>(null);

  // New Purchase for Selected Customer Modal State ("+ নতুন ক্রয়")
  const [isNewPurchaseModalOpen, setIsNewPurchaseModalOpen] = useState(false);
  const [purchaseSlips, setPurchaseSlips] = useState<Array<{ slipNo: string; amount: string; notes: string }>>([
    { slipNo: "1", amount: "", notes: "" }
  ]);
  const [purchaseDiscountType, setPurchaseDiscountType] = useState<"amount" | "percent">("amount");
  const [purchaseDiscountInput, setPurchaseDiscountInput] = useState<string>("");
  const [purchaseReceivedInput, setPurchaseReceivedInput] = useState<string>("");
  const [purchasePaymentMethod, setPurchasePaymentMethod] = useState<string>("Cash");
  const [purchaseDate, setPurchaseDate] = useState<string>(() => format(new Date(), "yyyy-MM-dd"));
  const [purchaseNotes, setPurchaseNotes] = useState<string>("");
  const [isSubmittingPurchase, setIsSubmittingPurchase] = useState(false);
  const [purchaseVoucherToShow, setPurchaseVoucherToShow] = useState<CounterSale | null>(null);

  // New Customer Profile Modal State
  const [isAddCustomerModalOpen, setIsAddCustomerModalOpen] = useState(false);
  const [newCustName, setNewCustName] = useState("");
  const [newCustPhone, setNewCustPhone] = useState("");
  const [newCustAddress, setNewCustAddress] = useState("");
  const [newCustOpeningDue, setNewCustOpeningDue] = useState("");
  const [isSubmittingCustomer, setIsSubmittingCustomer] = useState(false);

  // PDF Export loading
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  // Deletion Modals State
  const [saleToDelete, setSaleToDelete] = useState<CounterSale | null>(null);
  const [isDeletingSale, setIsDeletingSale] = useState(false);
  const [paymentToDelete, setPaymentToDelete] = useState<CustomerPayment | null>(null);
  const [isDeletingPayment, setIsDeletingPayment] = useState(false);
  const [customerToDelete, setCustomerToDelete] = useState<CustomerProfile | null>(null);
  const [isDeletingCustomer, setIsDeletingCustomer] = useState(false);

  // 1. Listen for Customers
  useEffect(() => {
    const q = query(collection(db, "customers"), orderBy("name", "asc"));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as CustomerProfile));
      setCustomers(list);
      setLoading(false);
      // If no customer selected yet and list has items, auto-select the first one with due or first one
      if (!selectedCustomerId && list.length > 0) {
        const firstWithDue = list.find(c => (c.totalDue || 0) > 0);
        setSelectedCustomerId(firstWithDue?.id || list[0].id || "");
      }
    }, (err) => {
      notifyFirestoreQuotaIfNeeded(err);
      console.warn("Could not fetch customers in CustomerLedger:", err);
      setLoading(false);
    });
    return () => unsub();
  }, []);

  // 2. Listen for Counter Sales (scoped to selected Year / Month)
  useEffect(() => {
    const { startStr, endStr } = getYearMonthFirestoreRange(selectedYear, selectedMonth);
    const q = query(
      collection(db, "counterSales"),
      where("date", ">=", startStr),
      where("date", "<=", endStr),
      orderBy("date", "desc")
    );
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() } as CounterSale))
        .filter(s => matchesYearMonth(s.date || s.dateTime || s.createdAt, selectedYear, selectedMonth))
        .sort((a, b) => (b.createdAt || b.date || "").localeCompare(a.createdAt || a.date || ""));
      setCounterSales(list);
    }, (err) => {
      notifyFirestoreQuotaIfNeeded(err);
      console.warn("Could not fetch counterSales in CustomerLedger:", err);
    });
    return () => unsub();
  }, [selectedYear, selectedMonth]);

  // 3. Listen for Customer Payments (scoped to selected Year / Month)
  useEffect(() => {
    const { startStr, endStr } = getYearMonthFirestoreRange(selectedYear, selectedMonth);
    const q = query(
      collection(db, "customerPayments"),
      where("date", ">=", startStr),
      where("date", "<=", endStr),
      orderBy("date", "desc")
    );
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() } as CustomerPayment))
        .filter(p => matchesYearMonth(p.date || p.createdAt, selectedYear, selectedMonth))
        .sort((a, b) => (b.createdAt || b.date || "").localeCompare(a.createdAt || a.date || ""));
      setCustomerPayments(list);
    }, (err) => {
      notifyFirestoreQuotaIfNeeded(err);
      console.warn("Could not fetch customerPayments in CustomerLedger:", err);
    });
    return () => unsub();
  }, [selectedYear, selectedMonth]);

  // 4. Listen for Banks
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "banks"), (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as Bank));
      setBanks(list);
    }, (err) => {
      notifyFirestoreQuotaIfNeeded(err);
      console.warn("Could not load banks:", err);
    });
    return () => unsub();
  }, []);

  // Selected customer object
  const selectedCustomer = useMemo(() => {
    return customers.find(c => c.id === selectedCustomerId) || null;
  }, [customers, selectedCustomerId]);

  // Filtered customer list for the left panel
  const filteredCustomers = useMemo(() => {
    return customers.filter(cust => {
      const matchesSearch = 
        !searchTerm.trim() ||
        cust.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (cust.phone && cust.phone.includes(searchTerm)) ||
        (cust.address && cust.address.toLowerCase().includes(searchTerm.toLowerCase()));

      const hasDue = (cust.totalDue || 0) > 0.01;
      const matchesStatus = 
        statusFilter === "all" ||
        (statusFilter === "due" && hasDue) ||
        (statusFilter === "clear" && !hasDue);

      return matchesSearch && matchesStatus;
    });
  }, [customers, searchTerm, statusFilter]);

  // Overall KPIs
  const overallKpi = useMemo(() => {
    const totalCustomersCount = customers.length;
    const customersWithDueCount = customers.filter(c => (c.totalDue || 0) > 0.01).length;
    const totalOutstandingDue = customers.reduce((sum, c) => sum + (c.totalDue || 0), 0);
    const totalCollections = customerPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
    return {
      totalCustomersCount,
      customersWithDueCount,
      totalOutstandingDue,
      totalCollections
    };
  }, [customers, customerPayments]);

  // Specific customer transactions: Counter Sales
  const customerSpecificSales = useMemo(() => {
    if (!selectedCustomer) return [];
    return counterSales.filter(s => {
      if (!matchesYearMonth(s.date || s.dateTime || s.createdAt, selectedYear, selectedMonth)) return false;
      if (selectedCustomer.id && s.customerId === selectedCustomer.id) return true;
      if (selectedCustomer.phone && s.customerPhone && s.customerPhone.trim() === selectedCustomer.phone.trim()) return true;
      if (s.customerName && selectedCustomer.name && s.customerName.trim().toLowerCase() === selectedCustomer.name.trim().toLowerCase()) return true;
      return false;
    });
  }, [counterSales, selectedCustomer, selectedYear, selectedMonth]);

  // Specific customer transactions: Payments
  const customerSpecificPayments = useMemo(() => {
    if (!selectedCustomer) return [];
    return customerPayments.filter(p => {
      if (!matchesYearMonth(p.date || p.createdAt, selectedYear, selectedMonth)) return false;
      if (selectedCustomer.id && p.customerId === selectedCustomer.id) return true;
      if (selectedCustomer.phone && p.customerPhone && p.customerPhone.trim() === selectedCustomer.phone.trim()) return true;
      if (p.customerName && selectedCustomer.name && p.customerName.trim().toLowerCase() === selectedCustomer.name.trim().toLowerCase()) return true;
      return false;
    });
  }, [customerPayments, selectedCustomer, selectedYear, selectedMonth]);

  // Chronological Unified Ledger (Sales + Payments)
  interface LedgerEntry {
    id: string;
    date: string;
    time?: string;
    timestamp: number;
    type: "sale" | "payment";
    refNo: string;
    particulars: string;
    debit: number;   // Charges / Invoiced net amount (increases due)
    credit: number;  // Paid at counter or collected later (decreases due)
    dueImpact: number; // Net remaining due generated by this event
    method?: string;
    notes?: string;
    rawItem: CounterSale | CustomerPayment;
  }

  const unifiedLedgerEntries: LedgerEntry[] = useMemo(() => {
    const entries: LedgerEntry[] = [];

    // Add Sales
    customerSpecificSales.forEach(s => {
      const netPayable = s.netPayable ?? (s.totalSlipsAmount - (s.discountAmount || 0));
      const received = s.receivedAmount || 0;
      const due = s.dueAmount || 0;
      const dateStr = s.date || (s.dateTime ? s.dateTime.substring(0, 10) : "");
      let ts = 0;
      try {
        ts = new Date(s.dateTime || `${dateStr}T${s.time || "12:00:00"}`).getTime();
      } catch {
        ts = Date.now();
      }

      entries.push({
        id: `sale-${s.id || s.saleId}`,
        date: dateStr,
        time: s.time,
        timestamp: ts,
        type: "sale",
        refNo: s.saleId,
        particulars: `কাউন্টার সেল #${s.saleId} (${s.slips?.length || 1}টি স্লিপ)`,
        debit: netPayable,
        credit: received,
        dueImpact: due,
        method: s.paymentMethod || "Cash",
        notes: s.notes,
        rawItem: s
      });
    });

    // Add Payments
    customerSpecificPayments.forEach(p => {
      const dateStr = p.date;
      let ts = 0;
      try {
        ts = new Date(`${dateStr}T${p.time || "12:00:00"}`).getTime();
      } catch {
        ts = Date.now();
      }

      entries.push({
        id: `pay-${p.id || p.receiptNo}`,
        date: dateStr,
        time: p.time,
        timestamp: ts,
        type: "payment",
        refNo: p.receiptNo || "CR-REC",
        particulars: `বাকি আদায় জমা (${p.receiptNo || "রিসিট"})`,
        debit: 0,
        credit: p.amount,
        dueImpact: -p.amount,
        method: p.paymentMethod || "Cash",
        notes: p.notes,
        rawItem: p
      });
    });

    // Sort chronologically ascending for running balance calculation
    return entries.sort((a, b) => a.timestamp - b.timestamp);
  }, [customerSpecificSales, customerSpecificPayments]);

  // -------------------------------------------------------------
  // ACTION: Record Payment (আদায় ও বকেয়া পরিশোধ)
  // -------------------------------------------------------------
  const handleOpenRecordPayment = () => {
    if (!selectedCustomer) return;
    setPaymentAmount(selectedCustomer.totalDue > 0 ? selectedCustomer.totalDue.toString() : "");
    setPaymentMethod("Cash");
    setPaymentNotes("");
    setIsPaymentModalOpen(true);
  };

  const handleClearFullBalance = () => {
    if (!selectedCustomer) return;
    setPaymentAmount(Math.max(0, selectedCustomer.totalDue).toString());
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer || !selectedCustomer.id) return;
    const amountNum = parseFloat(paymentAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      alert("অনুগ্রহ করে সঠিক টাকার পরিমাণ লিখুন (Please enter a valid payment amount)");
      return;
    }

    setIsSubmittingPayment(true);
    try {
      const now = new Date();
      const dateStr = format(now, "yyyy-MM-dd");
      const timeStr = format(now, "HH:mm:ss");
      const receiptNo = `CR-${format(now, "yyMMdd")}-${Math.floor(1000 + Math.random() * 9000)}`;

      const currentDue = selectedCustomer.totalDue || 0;
      const newTotalDue = Math.max(0, currentDue - amountNum);
      const newTotalPaid = (selectedCustomer.totalPaid || 0) + amountNum;
      const newPaymentsCount = (selectedCustomer.totalPaymentsCount || 0) + 1;

      // 1. Create CustomerPayment record
      const paymentRecord: Record<string, any> = {
        receiptNo,
        customerId: selectedCustomer.id,
        customerName: selectedCustomer.name,
        customerPhone: selectedCustomer.phone || "",
        customerAddress: selectedCustomer.address || "",
        date: dateStr,
        time: timeStr,
        amount: amountNum,
        previousDue: currentDue,
        remainingDue: newTotalDue,
        paymentMethod,
        notes: paymentNotes.trim(),
        receivedBy: user?.displayName || user?.email || "Admin",
        createdAt: now.toISOString()
      };

      const payDocRef = await addDoc(collection(db, "customerPayments"), cleanFirestoreData(paymentRecord));

      // 2. Update Customer Profile
      const custDocRef = doc(db, "customers", selectedCustomer.id);
      await updateDoc(custDocRef, cleanFirestoreData({
        totalDue: newTotalDue,
        totalPaid: newTotalPaid,
        totalPaymentsCount: newPaymentsCount,
        lastTransactionDate: dateStr,
        updatedAt: now.toISOString()
      }));

      // 3. Create Income Transaction in general transactions for 100% accurate financial sync
      try {
        const txDoc = await addDoc(collection(db, "transactions"), cleanFirestoreData({
          date: now.toISOString(),
          type: "income",
          category: "Due Collection",
          subCategory: receiptNo,
          amount: amountNum,
          paymentMethod,
          notes: `কাস্টমার বাকি আদায়: ${selectedCustomer.name} (${receiptNo}) ${paymentNotes ? `• ${paymentNotes}` : ""}`,
          createdBy: user?.uid || "system",
          createdAt: now.toISOString()
        }));

        await updateDoc(doc(db, "customerPayments", payDocRef.id), { transactionId: txDoc.id });
      } catch (txErr) {
        console.warn("Could not write transaction for due collection:", txErr);
      }

      // 4. Update bank balance if paymentMethod was not Cash
      if (paymentMethod !== "Cash") {
        const targetBank = banks.find(b => b.name === paymentMethod);
        if (targetBank && targetBank.id) {
          try {
            await updateDoc(doc(db, "banks", targetBank.id), {
              balance: (targetBank.balance || 0) + amountNum,
              lastUpdated: now.toISOString()
            });
          } catch (bErr) {
            console.warn("Could not update bank balance:", bErr);
          }
        }
      }

      const fullPayment = { id: payDocRef.id, ...paymentRecord } as CustomerPayment;
      setIsPaymentModalOpen(false);
      setPaymentAmount("");
      setPaymentNotes("");

      // Open Money Receipt Modal
      setReceiptToShow(fullPayment);

    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, "customerPayments");
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  // -------------------------------------------------------------
  // ACTION: Add New Customer
  // -------------------------------------------------------------
  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustName.trim()) {
      alert("অনুগ্রহ করে কাস্টমারের নাম লিখুন");
      return;
    }
    setIsSubmittingCustomer(true);
    try {
      const now = new Date();
      const openingDueNum = parseFloat(newCustOpeningDue) || 0;
      const newCust: Record<string, any> = {
        name: newCustName.trim(),
        totalPurchases: openingDueNum,
        totalPaid: 0,
        totalDue: openingDueNum,
        totalDiscount: 0,
        totalPurchasesCount: openingDueNum > 0 ? 1 : 0,
        totalDueCount: openingDueNum > 0 ? 1 : 0,
        totalPaymentsCount: 0,
        lastTransactionDate: format(now, "yyyy-MM-dd"),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      };
      if (newCustPhone.trim()) newCust.phone = newCustPhone.trim();
      if (newCustAddress.trim()) newCust.address = newCustAddress.trim();

      const docRef = await addDoc(collection(db, "customers"), cleanFirestoreData(newCust));
      setIsAddCustomerModalOpen(false);
      setNewCustName("");
      setNewCustPhone("");
      setNewCustAddress("");
      setNewCustOpeningDue("");
      setSelectedCustomerId(docRef.id);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, "customers");
    } finally {
      setIsSubmittingCustomer(false);
    }
  };

  // -------------------------------------------------------------
  // ACTION: Delete Counter Sale
  // -------------------------------------------------------------
  const executeDeleteSale = async (sale: CounterSale) => {
    if (!isSuperAdmin || !sale || !sale.id) return;
    setIsDeletingSale(true);
    try {
      // 1. Delete counterSales document from Firestore
      await deleteDoc(doc(db, "counterSales", sale.id));
      setCounterSales(prev => prev.filter(c => c.id !== sale.id));

      // 2. Delete linked income transaction from general transactions collection
      if (sale.transactionId) {
        try {
          await deleteDoc(doc(db, "transactions", sale.transactionId));
        } catch (e) {
          console.warn("Could not delete matching transaction by ID:", e);
        }
      }

      // Also clean up any transactions that reference this saleId
      try {
        if (sale.saleId) {
          const txSnap1 = await getDocs(query(collection(db, "transactions"), where("subCategory", "==", sale.saleId)));
          for (const tDoc of txSnap1.docs) {
            await deleteDoc(doc(db, "transactions", tDoc.id));
          }
        }
        const txSnapAll = await getDocs(collection(db, "transactions"));
        for (const tDoc of txSnapAll.docs) {
          const tData = tDoc.data();
          if (
            (sale.transactionId && tDoc.id === sale.transactionId) ||
            (sale.saleId && tData.subCategory === sale.saleId) ||
            (sale.saleId && tData.notes && tData.notes.includes(sale.saleId))
          ) {
            await deleteDoc(doc(db, "transactions", tDoc.id));
          }
        }
      } catch (qErr) {
        console.warn("Could not query matching transactions for saleId:", qErr);
      }

      // 3. Revert Customer Profile totals if this sale was linked to a customer
      if (sale.customerId) {
        try {
          const custDocRef = doc(db, "customers", sale.customerId);
          const custDocSnap = await getDoc(custDocRef);
          if (custDocSnap.exists()) {
            const cData = custDocSnap.data();
            const payable = sale.netPayable ?? (sale.totalSlipsAmount - (sale.discountAmount || 0));
            const newPurchases = Math.max(0, (cData.totalPurchases || 0) - payable);
            const newPaid = Math.max(0, (cData.totalPaid || 0) - (sale.receivedAmount || 0));
            const newDue = Math.max(0, (cData.totalDue || 0) - (sale.dueAmount || 0));
            const newDiscount = Math.max(0, (cData.totalDiscount || 0) - (sale.discountAmount || 0));
            const newPurchasesCount = Math.max(0, (cData.totalPurchasesCount || 1) - 1);
            const newDueCount = (sale.dueAmount || 0) > 0 ? Math.max(0, (cData.totalDueCount || 1) - 1) : (cData.totalDueCount || 0);

            await updateDoc(custDocRef, cleanFirestoreData({
              totalPurchases: newPurchases,
              totalPaid: newPaid,
              totalDue: newDue,
              totalDiscount: newDiscount,
              totalPurchasesCount: newPurchasesCount,
              totalDueCount: newDueCount,
              updatedAt: new Date().toISOString()
            }));
          }
        } catch (cErr) {
          console.warn("Could not revert customer stats upon sale deletion:", cErr);
        }
      }

      setSaleToDelete(null);

      if (user) {
        logUserActivity({
          userId: user.uid,
          userName: user.displayName || user.email?.split("@")[0] || "User",
          userEmail: user.email || "",
          userRole: role || "user",
          menuId: "customerLedger",
          menuLabel: "কাস্টমার লেজার (খতিয়ান)",
          action: "delete",
          title: `কাস্টমার বিক্রয় স্লিপ ডিলিট করা হয়েছে (${sale.saleId})`,
          note: `রসিদ #${sale.saleId} | পরিমাণ: ৳${sale.totalSlipsAmount} | নগদ গ্রহণ: ৳${sale.receivedAmount} | ক্রেতা: ${sale.customerName || "কাস্টমার"}`
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `counterSales/${sale.id}`);
    } finally {
      setIsDeletingSale(false);
    }
  };

  // -------------------------------------------------------------
  // ACTION: Delete Customer Payment (Rollback Due Collection)
  // -------------------------------------------------------------
  const executeDeletePayment = async (payment: CustomerPayment) => {
    if (!isSuperAdmin || !payment || !payment.id) return;
    setIsDeletingPayment(true);
    try {
      // 1. Delete customerPayments doc
      await deleteDoc(doc(db, "customerPayments", payment.id));

      // 2. Delete linked income transaction
      if (payment.transactionId) {
        try {
          await deleteDoc(doc(db, "transactions", payment.transactionId));
        } catch (e) {
          console.warn("Could not delete tx by id:", e);
        }
      }
      try {
        const txQuery = query(
          collection(db, "transactions"),
          where("category", "==", "Due Collection"),
          where("subCategory", "==", payment.receiptNo)
        );
        const txSnap = await getDocs(txQuery);
        for (const tDoc of txSnap.docs) {
          await deleteDoc(doc(db, "transactions", tDoc.id));
        }
      } catch (qErr) {
        console.warn("Could not clean up due collection tx:", qErr);
      }

      // 3. Rollback bank account balance if non-cash
      if (payment.paymentMethod && payment.paymentMethod !== "Cash") {
        const targetBank = banks.find(b => b.name === payment.paymentMethod);
        if (targetBank && targetBank.id) {
          try {
            await updateDoc(doc(db, "banks", targetBank.id), {
              balance: Math.max(0, (targetBank.balance || 0) - payment.amount),
              lastUpdated: new Date().toISOString()
            });
          } catch (bErr) {
            console.warn("Could not revert bank balance:", bErr);
          }
        }
      }

      // 4. Restore customer totalDue and revert totalPaid
      if (payment.customerId) {
        const custDocRef = doc(db, "customers", payment.customerId);
        const custDocSnap = await getDoc(custDocRef);
        if (custDocSnap.exists()) {
          const cData = custDocSnap.data();
          const restoredDue = (cData.totalDue || 0) + payment.amount;
          const revertedPaid = Math.max(0, (cData.totalPaid || 0) - payment.amount);
          const revertedPaymentsCount = Math.max(0, (cData.totalPaymentsCount || 1) - 1);

          await updateDoc(custDocRef, cleanFirestoreData({
            totalDue: restoredDue,
            totalPaid: revertedPaid,
            totalPaymentsCount: revertedPaymentsCount,
            updatedAt: new Date().toISOString()
          }));
        }
      }
      setPaymentToDelete(null);

      if (user) {
        logUserActivity({
          userId: user.uid,
          userName: user.displayName || user.email?.split("@")[0] || "User",
          userEmail: user.email || "",
          userRole: role || "user",
          menuId: "customerLedger",
          menuLabel: "কাস্টমার লেজার (খতিয়ান)",
          action: "delete",
          title: `কাস্টমার বকেয়া পেমেন্ট রসিদ ডিলিট করা হয়েছে (${payment.receiptNo})`,
          note: `রসিদ #${payment.receiptNo} | ক্রেতা: ${payment.customerName} | ফেরত আনা বকেয়া: ৳${payment.amount}`
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `customerPayments/${payment.id}`);
    } finally {
      setIsDeletingPayment(false);
    }
  };

  // -------------------------------------------------------------
  // ACTION: Delete Customer Profile
  // -------------------------------------------------------------
  const executeDeleteCustomer = async (cust: CustomerProfile) => {
    if (!isSuperAdmin || !cust || !cust.id) return;
    setIsDeletingCustomer(true);
    try {
      await deleteDoc(doc(db, "customers", cust.id));
      setSelectedCustomerId("");
      setCustomerToDelete(null);

      if (user) {
        logUserActivity({
          userId: user.uid,
          userName: user.displayName || user.email?.split("@")[0] || "User",
          userEmail: user.email || "",
          userRole: role || "user",
          menuId: "customerLedger",
          menuLabel: "কাস্টমার লেজার (খতিয়ান)",
          action: "delete",
          title: `কাস্টমার প্রোফাইল ডিলিট করা হয়েছে (${cust.name})`,
          note: `ক্রেতা: ${cust.name} | মোবাইল: ${cust.phone || "নেই"} | মোট কেনাকাটা ছিল: ৳${cust.totalPurchases} | বকেয়া ছিল: ৳${cust.totalDue}`
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `customers/${cust.id}`);
    } finally {
      setIsDeletingCustomer(false);
    }
  };

  // -------------------------------------------------------------
  // ACTION: New Purchase for Selected Customer ("+ নতুন ক্রয়")
  // -------------------------------------------------------------
  const purchaseTotalSlips = useMemo(() => {
    return purchaseSlips.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);
  }, [purchaseSlips]);

  const purchaseDiscountVal = useMemo(() => {
    const raw = parseFloat(purchaseDiscountInput) || 0;
    if (raw <= 0 || purchaseTotalSlips <= 0) return 0;
    if (purchaseDiscountType === "percent") {
      return Math.min(purchaseTotalSlips, Math.round((purchaseTotalSlips * raw) / 100));
    }
    return Math.min(purchaseTotalSlips, raw);
  }, [purchaseDiscountInput, purchaseDiscountType, purchaseTotalSlips]);

  const purchaseNetPayable = Math.max(0, purchaseTotalSlips - purchaseDiscountVal);
  const purchaseReceivedVal = Math.max(0, parseFloat(purchaseReceivedInput) || 0);
  const purchaseDueVal = Math.max(0, purchaseNetPayable - purchaseReceivedVal);
  const purchaseChangeVal = Math.max(0, purchaseReceivedVal - purchaseNetPayable);
  const purchaseIsBalanced = purchaseTotalSlips > 0 && Math.abs(purchaseNetPayable - purchaseReceivedVal) < 0.01;

  const handleOpenNewPurchase = () => {
    if (!selectedCustomer) return;
    setPurchaseSlips([{ slipNo: "1", amount: "", notes: "" }]);
    setPurchaseDiscountType("amount");
    setPurchaseDiscountInput("");
    setPurchaseReceivedInput("");
    setPurchasePaymentMethod("Cash");
    setPurchaseDate(format(new Date(), "yyyy-MM-dd"));
    setPurchaseNotes("");
    setIsNewPurchaseModalOpen(true);
  };

  const handleAddPurchaseSlipRow = () => {
    setPurchaseSlips(prev => [...prev, { slipNo: String(prev.length + 1), amount: "", notes: "" }]);
  };

  const handleRemovePurchaseSlipRow = (index: number) => {
    setPurchaseSlips(prev => prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== index));
  };

  const handleSubmitNewPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer || !selectedCustomer.id) return;
    const validSlips: SlipItem[] = purchaseSlips
      .filter(s => (parseFloat(s.amount) || 0) > 0)
      .map((s, idx) => ({
        slipNo: s.slipNo.trim() || String(idx + 1),
        amount: parseFloat(s.amount) || 0,
        notes: s.notes.trim() || undefined
      }));

    if (validSlips.length === 0 || purchaseTotalSlips <= 0) {
      return;
    }

    setIsSubmittingPurchase(true);
    try {
      const now = new Date();
      const timeStr = format(now, "HH:mm:ss");
      const saleId = `SL-${format(now, "yyMMdd")}-${Math.floor(1000 + Math.random() * 9000)}`;
      const isFullDue = purchaseReceivedVal === 0 && purchaseDueVal > 0;
      const balanceStatus: "balanced" | "due" | "change" = purchaseIsBalanced
        ? "balanced"
        : purchaseDueVal > 0
          ? "due"
          : "change";

      const salePayload: Record<string, any> = {
        saleId,
        date: purchaseDate,
        time: timeStr,
        dateTime: new Date(`${purchaseDate}T${timeStr}`).toISOString(),
        slips: validSlips,
        totalSlipsAmount: purchaseTotalSlips,
        discountType: purchaseDiscountType,
        discountPercent: purchaseDiscountType === "percent" ? (parseFloat(purchaseDiscountInput) || 0) : 0,
        discountAmount: purchaseDiscountVal,
        netPayable: purchaseNetPayable,
        receivedAmount: purchaseReceivedVal,
        dueAmount: purchaseDueVal,
        changeAmount: purchaseChangeVal,
        isBalanced: purchaseIsBalanced,
        isFullDue,
        balanceStatus,
        paymentMethod: purchasePaymentMethod,
        customerId: selectedCustomer.id,
        customerName: selectedCustomer.name,
        customerPhone: selectedCustomer.phone || "",
        customerAddress: selectedCustomer.address || "",
        notes: purchaseNotes.trim(),
        createdBy: user?.uid || "system",
        createdAt: now.toISOString()
      };

      const saleDocRef = await addDoc(collection(db, "counterSales"), cleanFirestoreData(salePayload));

      const netCashCollected = Math.min(purchaseReceivedVal, purchaseNetPayable);
      const custDocRef = doc(db, "customers", selectedCustomer.id);
      await updateDoc(custDocRef, cleanFirestoreData({
        totalPurchases: (selectedCustomer.totalPurchases || 0) + purchaseNetPayable,
        totalPaid: (selectedCustomer.totalPaid || 0) + netCashCollected,
        totalDue: (selectedCustomer.totalDue || 0) + purchaseDueVal,
        totalDiscount: (selectedCustomer.totalDiscount || 0) + purchaseDiscountVal,
        totalPurchasesCount: (selectedCustomer.totalPurchasesCount || 0) + 1,
        totalDueCount: (selectedCustomer.totalDueCount || 0) + (purchaseDueVal > 0 ? 1 : 0),
        lastTransactionDate: purchaseDate,
        updatedAt: now.toISOString()
      }));

      if (netCashCollected > 0) {
        try {
          const txDoc = await addDoc(collection(db, "transactions"), cleanFirestoreData({
            date: new Date(`${purchaseDate}T${timeStr}`).toISOString(),
            type: "income",
            category: "Counter Sale",
            subCategory: saleId,
            amount: netCashCollected,
            paymentMethod: purchasePaymentMethod,
            notes: `কাস্টমার ক্রয়: ${selectedCustomer.name} (${saleId})${purchaseNotes.trim() ? ` • ${purchaseNotes.trim()}` : ""}`,
            createdBy: user?.uid || "system",
            createdAt: now.toISOString()
          }));
          await updateDoc(doc(db, "counterSales", saleDocRef.id), { transactionId: txDoc.id });
        } catch (txErr) {
          console.warn("Could not record income transaction for new customer purchase:", txErr);
        }

        if (purchasePaymentMethod !== "Cash") {
          const targetBank = banks.find(b => b.name === purchasePaymentMethod);
          if (targetBank && targetBank.id) {
            try {
              await updateDoc(doc(db, "banks", targetBank.id), {
                balance: (targetBank.balance || 0) + netCashCollected,
                lastUpdated: now.toISOString()
              });
            } catch (bErr) {
              console.warn("Could not update bank balance:", bErr);
            }
          }
        }
      }

      const fullSavedSale = { id: saleDocRef.id, ...salePayload } as CounterSale;

      saveCounterSaleToSupabase(fullSavedSale).catch(sbErr => {
        console.warn("Supabase sync warning (counterSale):", sbErr);
      });

      if (user) {
        logUserActivity({
          userId: user.uid,
          userName: user.displayName || user.email?.split("@")[0] || "User",
          userEmail: user.email || "",
          userRole: role || "user",
          menuId: "customerLedger",
          menuLabel: "কাস্টমার লেজার (খতিয়ান)",
          action: "create",
          title: `বাকি কাস্টমারের নতুন ক্রয় এন্ট্রি (${saleId})`,
          note: `গ্রাহক: ${selectedCustomer.name} | প্রদেয়: ৳${purchaseNetPayable} | পরিশোধ: ৳${purchaseReceivedVal} | বাকি: ৳${purchaseDueVal}`
        });
      }

      setIsNewPurchaseModalOpen(false);
      setPurchaseVoucherToShow(fullSavedSale);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, "counterSales");
    } finally {
      setIsSubmittingPurchase(false);
    }
  };

  // -------------------------------------------------------------
  // PRINT SLIP VOUCHER UTILITY (Company Pad Branded)
  // -------------------------------------------------------------
  const handlePrintSlip = async (sale: CounterSale) => {
    const payable = sale.netPayable ?? (sale.totalSlipsAmount - (sale.discountAmount || 0));
    const { headerHtml, footerHtml } = await buildPrintableCompanyBannerHtml(fullCompanyInfo, {
      compact: true,
      docBadge: `কাউন্টার সেল ভাউচার (${sale.saleId})`,
      accentColor: "#0f172a"
    });

    const slipsRows = (sale.slips || [])
      .map(
        (s, idx) => `
        <div style="display: flex; justify-content: space-between; font-size: 12px; padding: 3px 0; border-bottom: 1px dashed #e2e8f0;">
          <span>স্লিপ #${escapePdfHtml(s.slipNo || idx + 1)} ${s.notes ? `(${escapePdfHtml(s.notes)})` : ""}</span>
          <span style="font-family: 'JetBrains Mono', monospace; font-weight: bold;">৳ ${s.amount.toLocaleString()}</span>
        </div>`
      )
      .join("");

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Slip Voucher - ${escapePdfHtml(sale.saleId)}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;600;700;800&family=JetBrains+Mono:wght@400;700&display=swap');
            @page { margin: 8mm; }
            body { font-family: 'Hind Siliguri', sans-serif; margin: 0 auto; max-width: 420px; padding: 16px; font-size: 12px; color: #0f172a; background: #ffffff; }
            .info-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px; margin-bottom: 12px; font-size: 11px; }
            .row { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
            .total-box { border-top: 2px solid #0f172a; border-bottom: 2px solid #0f172a; padding: 8px 0; margin: 10px 0; font-size: 12.5px; font-weight: bold; }
            .sign-row { display: flex; justify-content: space-between; margin-top: 32px; font-size: 10px; text-align: center; }
            .sign-line { border-top: 1px dashed #94a3b8; width: 120px; padding-top: 4px; color: #475569; font-weight: 700; }
          </style>
        </head>
        <body>
          ${headerHtml}
          <div class="info-box">
            <div class="row">
              <span><strong>তারিখ:</strong> ${escapePdfHtml(sale.date)} ${escapePdfHtml(sale.time || "")}</span>
              <span><strong>পদ্ধতি:</strong> ${escapePdfHtml(sale.paymentMethod || "Cash")}</span>
            </div>
            ${sale.customerName ? `<div class="row"><span><strong>গ্রাহক:</strong> ${escapePdfHtml(sale.customerName)}</span>${sale.customerPhone ? `<span><strong>মোবাইল:</strong> ${escapePdfHtml(sale.customerPhone)}</span>` : ""}</div>` : ""}
            ${sale.customerAddress ? `<div class="row"><span><strong>ঠিকানা:</strong> ${escapePdfHtml(sale.customerAddress)}</span></div>` : ""}
            ${sale.notes ? `<div class="row"><span><strong>মন্তব্য:</strong> ${escapePdfHtml(sale.notes)}</span></div>` : ""}
          </div>
          <div style="margin-bottom: 12px;">
            <div style="font-size: 10.5px; font-weight: 800; color: #475569; text-transform: uppercase; margin-bottom: 4px;">স্লিপের হিসাব বিবরণী:</div>
            ${slipsRows}
          </div>
          <div class="total-box">
            <div class="row">
              <span>মোট স্লিপ:</span>
              <span style="font-family: 'JetBrains Mono', monospace;">৳ ${sale.totalSlipsAmount.toLocaleString()}</span>
            </div>
            ${sale.discountAmount && sale.discountAmount > 0 ? `
            <div class="row" style="color: #e11d48; font-size: 11px;">
              <span>ছাড় / ডিসকাউন্ট:</span>
              <span style="font-family: 'JetBrains Mono', monospace;">- ৳ ${sale.discountAmount.toLocaleString()}</span>
            </div>` : ""}
            <div class="row" style="font-size: 14px; font-weight: 900;">
              <span>প্রদেয় বিল:</span>
              <span style="font-family: 'JetBrains Mono', monospace;">৳ ${payable.toLocaleString()}</span>
            </div>
            <div class="row" style="font-size: 11.5px; color: #047857;">
              <span>পরিশোধিত:</span>
              <span style="font-family: 'JetBrains Mono', monospace;">৳ ${(sale.receivedAmount || 0).toLocaleString()}</span>
            </div>
            ${(sale.dueAmount || 0) > 0 ? `
            <div class="row" style="font-size: 12.5px; color: #b45309; font-weight: 900;">
              <span>বকেয়া বাকি:</span>
              <span style="font-family: 'JetBrains Mono', monospace;">৳ ${sale.dueAmount.toLocaleString()}</span>
            </div>` : `
            <div class="row" style="font-size: 11px; color: #047857;">
              <span>অবস্থা:</span>
              <span>✓ সম্পূর্ণ পরিশোধিত</span>
            </div>`}
          </div>
          <div class="sign-row">
            <div class="sign-line">গ্রাহকের স্বাক্ষর</div>
            <div class="sign-line">বিক্রেতা / ক্যাশিয়ার</div>
          </div>
          ${footerHtml}
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>
    `;
    await printHtmlWithCompanyPad(html, `Slip Voucher - ${sale.saleId}`);
  };

  // -------------------------------------------------------------
  // DOWNLOAD SINGLE SLIP VOUCHER PDF (Company Pad Branded)
  // -------------------------------------------------------------
  const handleDownloadSlipPdf = async (sale: CounterSale) => {
    setIsExportingPdf(true);
    try {
      const payable = sale.netPayable ?? (sale.totalSlipsAmount - (sale.discountAmount || 0));
      const slipsRows = (sale.slips || []).map((s, idx) => `
        <tr>
          <td>স্লিপ #${escapePdfHtml(s.slipNo || idx + 1)}</td>
          <td>${escapePdfHtml(s.notes || "—")}</td>
          <td class="font-mono" style="text-align: right; font-weight: bold;">৳${s.amount.toLocaleString()}</td>
        </tr>
      `).join("");

      const html = `
        <div style="max-width: 600px; margin: 0 auto;">
          <table style="width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 14px;">
            <thead>
              <tr>
                <th style="text-align: left;">স্লিপ নং</th>
                <th style="text-align: left;">বিবরণ / মন্তব্য</th>
                <th style="text-align: right;">টাকা</th>
              </tr>
            </thead>
            <tbody>
              ${slipsRows || `<tr><td colspan="3" style="text-align:center;color:#94a3b8;padding:12px;">কোন স্লিপ তথ্য নেই</td></tr>`}
            </tbody>
          </table>

          <div class="pdf-keep-together" style="background: rgba(248, 250, 252, 0.94); border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 14px; font-size: 12px;">
            <div style="display: flex; justify-content: space-between; font-weight: bold; margin-bottom: 4px;">
              <span>সর্বমোট স্লিপ:</span>
              <span class="font-mono">৳${sale.totalSlipsAmount.toLocaleString()}</span>
            </div>
            ${(sale.discountAmount && sale.discountAmount > 0) ? `
            <div style="display: flex; justify-content: space-between; color: #b91c1c; margin-bottom: 4px;">
              <span>ছাড় / ডিসকাউন্ট ${sale.discountPercent ? `(${sale.discountPercent}%)` : ""}:</span>
              <span class="font-mono">- ৳${sale.discountAmount.toLocaleString()}</span>
            </div>` : ""}
            <div style="display: flex; justify-content: space-between; font-weight: 900; font-size: 13px; border-top: 1px dashed #cbd5e1; padding-top: 5px; margin-bottom: 4px;">
              <span>মোট প্রদেয় বিল:</span>
              <span class="font-mono">৳${payable.toLocaleString()}</span>
            </div>
            <div style="display: flex; justify-content: space-between; color: #047857; font-weight: 700; margin-bottom: 4px;">
              <span>পরিশোধিত টাকা:</span>
              <span class="font-mono">৳${(sale.receivedAmount || 0).toLocaleString()}</span>
            </div>
            <div style="display: flex; justify-content: space-between; font-weight: 900; border-top: 1px solid #cbd5e1; padding-top: 6px; margin-top: 4px; color: ${(sale.dueAmount || 0) > 0 ? "#b45309" : "#047857"};">
              <span>অবস্থা:</span>
              <span class="font-mono">${(sale.dueAmount || 0) > 0 ? `বকেয়া বাকি: ৳${sale.dueAmount.toLocaleString()}` : (sale.changeAmount || 0) > 0 ? `ফেরত: ৳${sale.changeAmount.toLocaleString()}` : "✓ সম্পূর্ণ পরিশোধিত"}</span>
            </div>
            ${sale.notes ? `<div style="margin-top: 8px; font-size: 10.5px; color: #475569; border-top: 1px dashed #e2e8f0; padding-top: 6px;"><strong>নোট:</strong> ${escapePdfHtml(sale.notes)}</div>` : ""}
          </div>

          <div class="pdf-keep-together" style="display: flex; justify-content: space-between; margin-top: 34px; padding: 0 12px; font-size: 10px;">
            <div style="text-align: center;">
              <div style="border-top: 1px dashed #64748b; width: 140px; margin-bottom: 4px;"></div>
              <span style="font-weight: 700; color: #475569;">ক্রেতার স্বাক্ষর</span>
            </div>
            <div style="text-align: center;">
              <div style="border-top: 1px dashed #64748b; width: 140px; margin-bottom: 4px;"></div>
              <span style="font-weight: 700; color: #475569;">ক্যাশিয়ার / বিক্রেতা</span>
            </div>
          </div>
        </div>
      `;

      await exportHtmlToPdf(html, `Voucher_${sale.saleId}`, {
        company: fullCompanyInfo,
        padHeader: {
          docType: "SALE VOUCHER",
          title: "কাস্টমার ক্রয় ও স্লিপ ভাউচার",
          subtitle: `ভাউচার নং: ${sale.saleId}`,
          accentColor: "#0f172a",
          metaRight: [
            { label: "ভাউচার নং", value: sale.saleId },
            { label: "তারিখ ও সময়", value: `${sale.date} ${sale.time || ""}`.trim() },
            { label: "পেমেন্ট মাধ্যম", value: sale.paymentMethod || "Cash" },
          ],
        },
        partyDetails: {
          heading: "CUSTOMER DETAILS / ক্রেতার বিবরণ",
          name: sale.customerName || selectedCustomer?.name || "কাস্টমার",
          badge: sale.customerPhone || selectedCustomer?.phone || sale.saleId,
          accentColor: "#0f172a",
          fields: [
            { label: "মোবাইল", value: sale.customerPhone || selectedCustomer?.phone || "দেওয়া হয়নি", mono: true },
            { label: "ঠিকানা", value: sale.customerAddress || selectedCustomer?.address || "দেওয়া হয়নি" },
            { label: "মোট বিল", value: `৳${payable.toLocaleString()}`, mono: true },
            {
              label: "বাকি / অবস্থা",
              value: (sale.dueAmount || 0) > 0 ? `বাকি ৳${sale.dueAmount.toLocaleString()}` : "পরিশোধিত",
              highlight: (sale.dueAmount || 0) > 0 ? "amber" : "green",
              mono: true,
            },
          ],
        },
      });
    } catch (err) {
      console.error("Failed to export slip voucher PDF:", err);
    } finally {
      setIsExportingPdf(false);
    }
  };

  // -------------------------------------------------------------
  // PRINT & PDF EXPORT UTILITIES (COLLECTION RECEIPT & LEDGER)
  // -------------------------------------------------------------
  const handlePrintCollectionReceipt = async (payment: CustomerPayment) => {
    const { headerHtml, footerHtml } = await buildPrintableCompanyBannerHtml(fullCompanyInfo, {
      compact: true,
      docBadge: "বাকি আদায় মানি রিসিট (MONEY RECEIPT)",
      accentColor: "#059669"
    });

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Money Receipt - ${escapePdfHtml(payment.receiptNo || "CR")}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;600;700;800&family=JetBrains+Mono:wght@400;700&display=swap');
            @page { margin: 8mm; }
            body { font-family: 'Hind Siliguri', sans-serif; margin: 0 auto; max-width: 420px; padding: 16px; font-size: 12px; color: #0f172a; background: #ffffff; }
            .font-mono { font-family: 'JetBrains Mono', monospace; }
            .info-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px; margin-bottom: 12px; font-size: 11px; }
            .row { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
            .amount-box { background: #ecfdf5; border: 2px solid #059669; border-radius: 8px; padding: 12px; text-align: center; margin-bottom: 12px; }
            .amount-label { font-size: 10px; font-weight: bold; color: #065f46; text-transform: uppercase; }
            .amount-val { font-size: 22px; font-weight: 900; color: #047857; font-family: 'JetBrains Mono', monospace; }
            .footer { margin-top: 28px; display: flex; justify-content: space-between; font-size: 10px; text-align: center; }
            .sign-line { border-top: 1px dashed #94a3b8; width: 120px; margin-bottom: 4px; }
          </style>
        </head>
        <body>
          ${headerHtml}

          <div class="info-box">
            <div class="row">
              <span><strong>রশিদ নং:</strong> <span class="font-mono">${escapePdfHtml(payment.receiptNo)}</span></span>
              <span><strong>তারিখ:</strong> ${escapePdfHtml(payment.date)} ${escapePdfHtml(payment.time || "")}</span>
            </div>
            <div class="row">
              <span><strong>গ্রাহক:</strong> ${escapePdfHtml(payment.customerName)}</span>
              ${payment.customerPhone ? `<span><strong>মোবাইল:</strong> ${escapePdfHtml(payment.customerPhone)}</span>` : ""}
            </div>
            ${payment.customerAddress ? `<div class="row"><span><strong>ঠিকানা:</strong> ${escapePdfHtml(payment.customerAddress)}</span></div>` : ""}
            <div class="row">
              <span><strong>মাধ্যম:</strong> ${escapePdfHtml(payment.paymentMethod)}</span>
              ${payment.notes ? `<span><strong>নোট:</strong> ${escapePdfHtml(payment.notes)}</span>` : ""}
            </div>
          </div>

          <div class="amount-box">
            <div class="amount-label">আদায়কৃত মোট টাকা (Collected Amount)</div>
            <div class="amount-val">৳ ${(payment.amount || 0).toLocaleString()}</div>
          </div>

          <div class="info-box">
            ${payment.previousDue !== undefined ? `
            <div class="row">
              <span style="color: #64748b;">পূর্বের মোট বাকি:</span>
              <span class="font-mono" style="font-weight: bold;">৳ ${payment.previousDue.toLocaleString()}</span>
            </div>` : ""}
            <div class="row" style="color: #047857; font-weight: bold;">
              <span>জমা প্রদান:</span>
              <span class="font-mono">- ৳ ${(payment.amount || 0).toLocaleString()}</span>
            </div>
            ${payment.remainingDue !== undefined ? `
            <div class="row" style="border-top: 1px dashed #cbd5e1; padding-top: 4px; font-weight: bold; font-size: 12px; color: ${payment.remainingDue > 0 ? "#b45309" : "#047857"};">
              <span>বর্তমান অবশিষ্ট বাকি:</span>
              <span class="font-mono">৳ ${payment.remainingDue.toLocaleString()}</span>
            </div>` : ""}
          </div>

          <div class="footer">
            <div>
              <div class="sign-line"></div>
              <span>গ্রাহকের স্বাক্ষর</span>
            </div>
            <div>
              <div class="sign-line"></div>
              <span>আদায়কারীর স্বাক্ষর</span>
            </div>
          </div>
          ${footerHtml}
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>
    `;
    await printHtmlWithCompanyPad(html, `Money Receipt - ${payment.receiptNo || "CR"}`);
  };

  const handleDownloadCollectionReceiptPdf = async (payment: CustomerPayment) => {
    setIsExportingPdf(true);
    try {
      const receiptNo = payment.receiptNo || `CR-${payment.date.replace(/-/g, "")}`;
      const html = `
        <div style="max-width: 560px; margin: 0 auto;">
          <div class="pdf-keep-together" style="background-color: rgba(236, 253, 245, 0.94); border: 2px solid #059669; border-radius: 10px; padding: 14px; text-align: center; margin-bottom: 14px;">
            <div style="font-size: 10px; font-weight: 800; color: #065f46; text-transform: uppercase;">আদায়কৃত মোট টাকা (Collected Amount)</div>
            <div class="font-mono" style="font-size: 26px; font-weight: 900; color: #047857; margin-top: 3px;">
              ৳ ${(payment.amount || 0).toLocaleString()}
            </div>
            ${payment.notes ? `<div style="margin-top: 6px; font-size: 10.5px; color: #334155;"><strong>মন্তব্য:</strong> ${escapePdfHtml(payment.notes)}</div>` : ""}
          </div>

          <div class="pdf-keep-together" style="font-size: 11.5px; padding: 12px 14px; background: rgba(248, 250, 252, 0.94); border: 1px solid #cbd5e1; border-radius: 8px; margin-bottom: 24px;">
            ${payment.previousDue !== undefined ? `
            <div style="display: flex; justify-content: space-between; margin-bottom: 5px;">
              <span style="color: #64748b; font-weight: 600;">পূর্বের মোট বাকি:</span>
              <span class="font-mono" style="font-weight: 700;">৳ ${payment.previousDue.toLocaleString()}</span>
            </div>` : ""}
            <div style="display: flex; justify-content: space-between; margin-bottom: 5px; color: #047857; font-weight: 700;">
              <span>জমা প্রদান:</span>
              <span class="font-mono">- ৳ ${(payment.amount || 0).toLocaleString()}</span>
            </div>
            ${payment.remainingDue !== undefined ? `
            <div style="display: flex; justify-content: space-between; border-top: 1px dashed #cbd5e1; padding-top: 6px; margin-top: 4px; font-weight: 900; color: ${payment.remainingDue > 0 ? "#b45309" : "#047857"}; font-size: 13px;">
              <span>বর্তমান অবশিষ্ট বাকি:</span>
              <span class="font-mono">৳ ${payment.remainingDue.toLocaleString()}</span>
            </div>` : ""}
          </div>

          <div class="pdf-keep-together" style="display: flex; justify-content: space-between; margin-top: 34px; padding: 0 12px; font-size: 10px;">
            <div style="text-align: center;">
              <div style="border-top: 1px dashed #64748b; width: 140px; margin-bottom: 4px;"></div>
              <span style="font-weight: 700; color: #475569;">গ্রাহকের স্বাক্ষর</span>
            </div>
            <div style="text-align: center;">
              <div style="border-top: 1px dashed #64748b; width: 140px; margin-bottom: 4px;"></div>
              <span style="font-weight: 700; color: #475569;">আদায়কারীর স্বাক্ষর</span>
            </div>
          </div>
        </div>
      `;

      await exportHtmlToPdf(html, `Money_Receipt_${receiptNo}`, {
        company: fullCompanyInfo,
        padHeader: {
          docType: "MONEY RECEIPT",
          title: "বাকি আদায়ের মানি রিসিট",
          subtitle: `রিসিট নং: ${receiptNo}`,
          accentColor: "#059669",
          metaRight: [
            { label: "রিসিট নং", value: receiptNo },
            { label: "তারিখ ও সময়", value: `${payment.date} ${payment.time || ""}`.trim() },
            { label: "পেমেন্ট মাধ্যম", value: payment.paymentMethod || "Cash" },
          ],
        },
        partyDetails: {
          heading: "CUSTOMER DETAILS / গ্রাহকের তথ্য",
          name: payment.customerName,
          badge: payment.paymentMethod || "Cash",
          accentColor: "#059669",
          fields: [
            { label: "মোবাইল", value: payment.customerPhone || "দেওয়া হয়নি", mono: true },
            { label: "ঠিকানা", value: payment.customerAddress || "দেওয়া হয়নি" },
            { label: "আদায়কৃত টাকা", value: `৳${(payment.amount || 0).toLocaleString()}`, highlight: "green", mono: true },
            {
              label: "বর্তমান বাকি",
              value: payment.remainingDue !== undefined ? `৳${payment.remainingDue.toLocaleString()}` : "—",
              highlight: (payment.remainingDue || 0) > 0 ? "amber" : "green",
              mono: true,
            },
          ],
        },
      });
    } catch (err) {
      console.error("Failed to export money receipt PDF:", err);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handlePrintLedger = async () => {
    if (!selectedCustomer) return;
    let runningBalance = 0;
    const rowsHtml = unifiedLedgerEntries.map((entry) => {
      runningBalance += entry.dueImpact;
      const isSale = entry.type === "sale";
      return `
        <tr style="border-bottom: 1px solid #e2e8f0; font-size: 11px;">
          <td style="padding: 7px 8px; font-family: 'JetBrains Mono', monospace;">${escapePdfHtml(entry.date)}</td>
          <td style="padding: 7px 8px; font-family: 'JetBrains Mono', monospace; font-weight: bold; color: ${isSale ? "#0f172a" : "#047857"};">${escapePdfHtml(entry.refNo)}</td>
          <td style="padding: 7px 8px;">
            <strong>${escapePdfHtml(entry.particulars)}</strong>
            ${entry.method ? `<span style="display:block;color:#64748b;font-size:10px;">(${escapePdfHtml(entry.method)})</span>` : ""}
          </td>
          <td style="padding: 7px 8px; text-align: right; font-family: 'JetBrains Mono', monospace; font-weight: bold;">${entry.debit > 0 ? `৳${entry.debit.toLocaleString()}` : "—"}</td>
          <td style="padding: 7px 8px; text-align: right; font-family: 'JetBrains Mono', monospace; font-weight: bold; color: #047857;">${entry.credit > 0 ? `৳${entry.credit.toLocaleString()}` : "—"}</td>
          <td style="padding: 7px 8px; text-align: right; font-family: 'JetBrains Mono', monospace; font-weight: 800; color: ${runningBalance > 0 ? "#b45309" : "#047857"};">৳${runningBalance.toLocaleString()}</td>
        </tr>
      `;
    }).join("");

    const { headerHtml, footerHtml } = await buildPrintableCompanyBannerHtml(fullCompanyInfo, {
      docBadge: "CUSTOMER STATEMENT",
      subtitle: `গ্রাহক: ${selectedCustomer.name} • তারিখ: ${format(new Date(), "yyyy-MM-dd")}`,
      accentColor: "#0284c7"
    });

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Customer Statement - ${escapePdfHtml(selectedCustomer.name)}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;600;700;800&family=JetBrains+Mono:wght@400;700&display=swap');
            @page { margin: 12mm; }
            body { font-family: 'Hind Siliguri', sans-serif; margin: 0 auto; max-width: 820px; padding: 16px; color: #0f172a; background: #ffffff; font-size: 12px; }
            table { width: 100%; border-collapse: collapse; margin-top: 8px; }
            th { background: #0f172a; color: #ffffff; font-size: 10.5px; text-transform: uppercase; padding: 8px; text-align: left; }
            .summary-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 12px 0 16px; }
            .summary-card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px; text-align: center; background: #f8fafc; }
          </style>
        </head>
        <body>
          ${headerHtml}
          <div style="border: 1px solid #bae6fd; background: #f0f9ff; border-radius: 8px; padding: 10px 14px; margin-bottom: 12px; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-size: 11.5px;">
            <div><strong>গ্রাহকের নাম:</strong> ${escapePdfHtml(selectedCustomer.name)}</div>
            <div><strong>মোবাইল:</strong> ${escapePdfHtml(selectedCustomer.phone || "দেওয়া হয়নি")}</div>
            <div><strong>ঠিকানা:</strong> ${escapePdfHtml(selectedCustomer.address || "দেওয়া হয়নি")}</div>
          </div>
          <div class="summary-grid">
            <div class="summary-card"><div style="font-size:10px;color:#64748b;font-weight:700;">মোট কেনাকাটা</div><div style="font-size:14px;font-weight:900;font-family:'JetBrains Mono',monospace;">৳${(selectedCustomer.totalPurchases || 0).toLocaleString()}</div></div>
            <div class="summary-card"><div style="font-size:10px;color:#065f46;font-weight:700;">মোট পরিশোধ</div><div style="font-size:14px;font-weight:900;color:#047857;font-family:'JetBrains Mono',monospace;">৳${(selectedCustomer.totalPaid || 0).toLocaleString()}</div></div>
            <div class="summary-card"><div style="font-size:10px;color:#92400e;font-weight:700;">মোট ছাড়</div><div style="font-size:14px;font-weight:900;color:#b45309;font-family:'JetBrains Mono',monospace;">৳${(selectedCustomer.totalDiscount || 0).toLocaleString()}</div></div>
            <div class="summary-card" style="background:#fff1f2;border-color:#fda4af;"><div style="font-size:10px;color:#9f1239;font-weight:800;">বর্তমান বাকি</div><div style="font-size:15px;font-weight:900;color:#e11d48;font-family:'JetBrains Mono',monospace;">৳${(selectedCustomer.totalDue || 0).toLocaleString()}</div></div>
          </div>
          <table>
            <thead>
              <tr>
                <th>তারিখ</th>
                <th>ভাউচার / রিসিট</th>
                <th>বিবরণ</th>
                <th style="text-align:right;">ডেবিট (+বিল)</th>
                <th style="text-align:right;">ক্রেডিট (-জমা)</th>
                <th style="text-align:right;">অবশিষ্ট বকেয়া</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml || `<tr><td colspan="6" style="padding:16px;text-align:center;color:#94a3b8;">কোন লেনদেনের রেকর্ড পাওয়া যায়নি</td></tr>`}
            </tbody>
          </table>
          <div style="display:flex;justify-content:space-between;margin-top:40px;padding:0 16px;font-size:10.5px;">
            <div style="text-align:center;"><div style="border-top:1px dashed #64748b;width:150px;margin-bottom:4px;"></div><strong>গ্রাহকের স্বাক্ষর</strong></div>
            <div style="text-align:center;"><div style="border-top:1px dashed #64748b;width:150px;margin-bottom:4px;"></div><strong>ম্যানেজার / হিসাব রক্ষক</strong></div>
          </div>
          ${footerHtml}
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>
    `;
    await printHtmlWithCompanyPad(html, `Statement - ${selectedCustomer.name}`);
  };

  const handleDownloadLedgerPdf = async () => {
    if (!selectedCustomer) return;
    setIsExportingPdf(true);
    try {
      let runningBalance = 0;
      const rowsHtml = unifiedLedgerEntries.map((entry) => {
        runningBalance += entry.dueImpact;
        const isSale = entry.type === "sale";
        return `
          <tr style="font-size: 10px;">
            <td class="font-mono">${escapePdfHtml(entry.date)}</td>
            <td class="font-mono" style="font-weight: bold; color: ${isSale ? "#0f172a" : "#047857"};">
              ${escapePdfHtml(entry.refNo)}
            </td>
            <td>
              <span style="font-weight: bold;">${escapePdfHtml(entry.particulars)}</span>
              ${entry.method ? `<span style="color: #64748b; font-size: 9px; display: block;">(${escapePdfHtml(entry.method)})</span>` : ""}
            </td>
            <td class="font-mono" style="text-align: right; font-weight: bold; color: #0f172a;">
              ${entry.debit > 0 ? `৳${entry.debit.toLocaleString()}` : "—"}
            </td>
            <td class="font-mono" style="text-align: right; font-weight: bold; color: #047857;">
              ${entry.credit > 0 ? `৳${entry.credit.toLocaleString()}` : "—"}
            </td>
            <td class="font-mono" style="text-align: right; font-weight: 800; color: ${runningBalance > 0 ? "#b45309" : "#047857"};">
              ৳${runningBalance.toLocaleString()}
            </td>
          </tr>
        `;
      }).join("");

      const salesCount = unifiedLedgerEntries.filter(e => e.type === "sale").length;
      const paymentsCount = unifiedLedgerEntries.filter(e => e.type === "payment").length;

      const html = `
        <div>
          <!-- Financial Snapshot Bento -->
          <div class="pdf-keep-together" style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 14px;">
            <div style="background-color: rgba(248, 250, 252, 0.9); border: 1px solid #cbd5e1; border-top: 3px solid #0f172a; border-radius: 6px; padding: 8px; text-align: center;">
              <span style="font-size: 9px; text-transform: uppercase; color: #64748b; font-weight: bold;">মোট কেনাকাটা</span>
              <div class="font-mono" style="font-size: 13px; font-weight: 800; color: #0f172a; margin-top: 2px;">৳${selectedCustomer.totalPurchases.toLocaleString()}</div>
            </div>
            <div style="background-color: rgba(236, 253, 245, 0.9); border: 1px solid #a7f3d0; border-top: 3px solid #059669; border-radius: 6px; padding: 8px; text-align: center;">
              <span style="font-size: 9px; text-transform: uppercase; color: #065f46; font-weight: bold;">মোট পরিশোধ</span>
              <div class="font-mono" style="font-size: 13px; font-weight: 800; color: #047857; margin-top: 2px;">৳${selectedCustomer.totalPaid.toLocaleString()}</div>
            </div>
            <div style="background-color: rgba(255, 251, 235, 0.9); border: 1px solid #fde68a; border-top: 3px solid #d97706; border-radius: 6px; padding: 8px; text-align: center;">
              <span style="font-size: 9px; text-transform: uppercase; color: #92400e; font-weight: bold;">মোট ছাড়</span>
              <div class="font-mono" style="font-size: 13px; font-weight: 800; color: #b45309; margin-top: 2px;">৳${(selectedCustomer.totalDiscount || 0).toLocaleString()}</div>
            </div>
            <div style="background-color: rgba(255, 241, 242, 0.9); border: 1px solid #fda4af; border-top: 3px solid #e11d48; border-radius: 6px; padding: 8px; text-align: center;">
              <span style="font-size: 9px; text-transform: uppercase; color: #9f1239; font-weight: 800;">বর্তমান অবশিষ্ট বাকি</span>
              <div class="font-mono" style="font-size: 14px; font-weight: 900; color: #e11d48; margin-top: 2px;">৳${selectedCustomer.totalDue.toLocaleString()}</div>
            </div>
          </div>

          <!-- Transaction Table -->
          <div style="font-size: 11px; font-weight: 800; color: #0f172a; text-transform: uppercase; border-left: 4px solid #0284c7; padding-left: 8px; margin-bottom: 6px;">
            লেনদেনের বিস্তারিত বিবরণী (${unifiedLedgerEntries.length} টি এন্ট্রি)
          </div>
          <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
            <thead>
              <tr>
                <th style="text-align: left;">তারিখ</th>
                <th style="text-align: left;">ভাউচার / রিসিট</th>
                <th style="text-align: left;">বিবরণ</th>
                <th style="text-align: right;">ডেবিট (+বাকি/বিল)</th>
                <th style="text-align: right;">ক্রেডিট (-জমা)</th>
                <th style="text-align: right;">অবশিষ্ট বকেয়া</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml || `<tr><td colspan="6" style="padding: 16px; text-align: center; color: #94a3b8;">কোন লেনদেনের রেকর্ড পাওয়া যায়নি</td></tr>`}
            </tbody>
          </table>

          <!-- Signatures -->
          <div class="pdf-keep-together" style="display: flex; justify-content: space-between; margin-top: 34px; padding: 0 16px; font-size: 10px;">
            <div style="text-align: center;">
              <div style="border-top: 1px dashed #64748b; width: 150px; margin-bottom: 4px;"></div>
              <span style="font-weight: 700; color: #475569;">গ্রাহকের স্বাক্ষর</span>
            </div>
            <div style="text-align: center;">
              <div style="border-top: 1px dashed #64748b; width: 150px; margin-bottom: 4px;"></div>
              <span style="font-weight: 700; color: #475569;">ম্যানেজার / হিসাব রক্ষক</span>
            </div>
          </div>
        </div>
      `;

      await exportHtmlToPdf(html, `Statement_${selectedCustomer.name.replace(/\s+/g, "_")}`, {
        company: fullCompanyInfo,
        padHeader: {
          docType: "CUSTOMER STATEMENT",
          title: "গ্রাহকের পূর্ণাঙ্গ হিসাব খাতা ও স্টেটমেন্ট",
          subtitle: `গ্রাহক: ${selectedCustomer.name}`,
          accentColor: "#0284c7",
          metaRight: [
            { label: "Statement Date", value: format(new Date(), "yyyy-MM-dd") },
            { label: "Purchases", value: `${salesCount} বার` },
            { label: "Payments", value: `${paymentsCount} বার` },
          ],
        },
        partyDetails: {
          heading: "CUSTOMER DETAILS / গ্রাহকের তথ্য",
          name: selectedCustomer.name,
          badge: selectedCustomer.phone || undefined,
          accentColor: "#0284c7",
          fields: [
            { label: "মোবাইল", value: selectedCustomer.phone || "দেওয়া হয়নি", mono: true },
            { label: "ঠিকানা", value: selectedCustomer.address || "দেওয়া হয়নি" },
            { label: "মোট কেনাকাটা", value: `৳${selectedCustomer.totalPurchases.toLocaleString()}`, mono: true },
            { label: "বর্তমান বাকি", value: `৳${selectedCustomer.totalDue.toLocaleString()}`, highlight: selectedCustomer.totalDue > 0 ? "red" : "green", mono: true },
          ],
        },
      });
    } catch (err) {
      console.error("PDF export error:", err);
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Header Bento & Overall KPI Summary */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 bg-white p-5 sm:p-6 rounded-3xl border border-gray-200 shadow-sm">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-gray-900 text-white flex items-center justify-center shadow-xs">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-black text-gray-900 tracking-tight">
                কাস্টমার লেজার ও খাতা (Customer Ledger)
              </h2>
              <p className="text-xs text-gray-500 font-medium">
                গ্রাহকভিত্তিক পূর্ণাঙ্গ বাকি হিসাব, ট্রানজাকশন ইতিহাস ও বকেয়া পরিশোধ মডিউল
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
          <YearMonthFilter
            compact
            selectedYear={selectedYear}
            selectedMonth={selectedMonth}
            onYearChange={setSelectedYear}
            onMonthChange={setSelectedMonth}
          />
          <button
            type="button"
            onClick={() => setIsAddCustomerModalOpen(true)}
            className="px-4 py-2.5 bg-gray-900 hover:bg-black text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            <span>+ নতুন কাস্টমার প্রোফাইল</span>
          </button>

          {onNavigateToCounterSale && (
            <button
              type="button"
              onClick={onNavigateToCounterSale}
              className="px-4 py-2.5 bg-white hover:bg-gray-50 text-gray-800 text-xs font-bold rounded-xl border border-gray-300 shadow-2xs transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <ShoppingBag className="w-4 h-4 text-gray-600" />
              <span>কাউন্টার সেল ডেস্কে যান</span>
            </button>
          )}
        </div>
      </div>

      {/* Quick KPI Strip */}
      <div className="grid grid-cols-1 min-[440px]:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white p-4 rounded-2xl border border-gray-200 shadow-2xs space-y-1 kpi-card">
          <span className="text-[10px] font-black uppercase text-gray-400 tracking-wider block">মোট নথিভুক্ত গ্রাহক</span>
          <div className="kpi-value font-black font-mono text-gray-900">
            {overallKpi.totalCustomersCount} জন
          </div>
          <span className="text-[11px] text-gray-500 font-medium block">সিস্টেমের মোট ক্রেতা</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-gray-200 shadow-2xs space-y-1 kpi-card">
          <span className="text-[10px] font-black uppercase text-amber-700 tracking-wider block">বাকিদার গ্রাহক</span>
          <div className="kpi-value font-black font-mono text-amber-900">
            {overallKpi.customersWithDueCount} জন
          </div>
          <span className="text-[11px] text-amber-700 font-medium block">যাদের বকেয়া রয়েছে</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-amber-200 bg-amber-50/40 shadow-2xs space-y-1 kpi-card">
          <span className="text-[10px] font-black uppercase text-amber-800 tracking-wider block">সর্বমোট বকেয়া বাকি</span>
          <div className="kpi-value font-black font-mono text-amber-900">
            ৳ {overallKpi.totalOutstandingDue.toLocaleString()}
          </div>
          <span className="text-[11px] text-amber-800 font-semibold block">গ্রাহকদের কাছে মোট পাওনা</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-emerald-200 bg-emerald-50/40 shadow-2xs space-y-1 kpi-card">
          <span className="text-[10px] font-black uppercase text-emerald-800 tracking-wider block">মোট আদায় ও জমা</span>
          <div className="kpi-value font-black font-mono text-emerald-800">
            ৳ {overallKpi.totalCollections.toLocaleString()}
          </div>
          <span className="text-[11px] text-emerald-700 font-semibold block">বাকি থেকে সংগৃহীত ক্যাশ</span>
        </div>
      </div>

      {/* 2. Main Two-Column Layout: Customer List (Left) + Detail Ledger (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        
        {/* Left Panel: Customer Directory (4 cols) */}
        <div className="lg:col-span-4 bg-white rounded-3xl p-4 sm:p-5 border border-gray-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-gray-100">
            <h3 className="font-extrabold text-sm text-gray-900 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-gray-700" />
              <span>কাস্টমার তালিকা ({filteredCustomers.length})</span>
            </h3>
            
            <button
              type="button"
              onClick={() => setIsAddCustomerModalOpen(true)}
              className="text-xs font-bold text-gray-900 hover:text-black flex items-center gap-1 cursor-pointer bg-gray-100 hover:bg-gray-200 px-2 py-1 rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>যোগ</span>
            </button>
          </div>

          {/* Search Bar */}
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="নাম, মোবাইল বা ঠিকানা দিয়ে খুঁজুন..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-gray-50 rounded-xl border border-gray-200 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-gray-900 focus:bg-white transition-all font-medium"
            />
          </div>

          {/* Filter Pills */}
          <div className="flex p-0.5 bg-gray-100 rounded-xl border border-gray-200 text-xs font-bold">
            <button
              type="button"
              onClick={() => setStatusFilter("all")}
              className={cn(
                "flex-1 py-1.5 rounded-lg transition-all text-center cursor-pointer",
                statusFilter === "all" ? "bg-white text-gray-900 shadow-2xs font-black" : "text-gray-500 hover:text-gray-900"
              )}
            >
              সব ({customers.length})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("due")}
              className={cn(
                "flex-1 py-1.5 rounded-lg transition-all text-center cursor-pointer",
                statusFilter === "due" ? "bg-white text-amber-900 shadow-2xs font-black" : "text-gray-500 hover:text-gray-900"
              )}
            >
              বাকি ({customers.filter(c => (c.totalDue || 0) > 0.01).length})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("clear")}
              className={cn(
                "flex-1 py-1.5 rounded-lg transition-all text-center cursor-pointer",
                statusFilter === "clear" ? "bg-white text-emerald-800 shadow-2xs font-black" : "text-gray-500 hover:text-gray-900"
              )}
            >
              পরিশোধিত
            </button>
          </div>

          {/* Customer List Container */}
          <div className="space-y-1.5 max-h-[620px] overflow-y-auto pr-1">
            {loading ? (
              <div className="py-12 text-center text-xs text-gray-400 font-bold">লোড হচ্ছে...</div>
            ) : filteredCustomers.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <Users className="w-8 h-8 text-gray-300 mx-auto" />
                <p className="text-xs text-gray-500 font-bold">কোন কাস্টমার পাওয়া যায়নি</p>
                <button
                  type="button"
                  onClick={() => setIsAddCustomerModalOpen(true)}
                  className="text-xs font-bold text-gray-900 underline cursor-pointer"
                >
                  নতুন কাস্টমার যোগ করুন
                </button>
              </div>
            ) : (
              filteredCustomers.map((cust) => {
                const isSelected = cust.id === selectedCustomerId;
                const hasDue = (cust.totalDue || 0) > 0.01;

                return (
                  <button
                    key={cust.id}
                    type="button"
                    onClick={() => setSelectedCustomerId(cust.id || "")}
                    className={cn(
                      "w-full text-left p-3 rounded-2xl border transition-all cursor-pointer flex flex-col gap-1.5",
                      isSelected
                        ? "bg-gray-900 text-white border-gray-900 shadow-md scale-[1.01]"
                        : "bg-white hover:bg-gray-50 text-gray-900 border-gray-200"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-black text-xs truncate">
                        {cust.name}
                      </div>
                      <span className={cn(
                        "text-[10px] font-mono font-black px-2 py-0.5 rounded-full shrink-0",
                        isSelected
                          ? hasDue ? "bg-amber-400 text-black" : "bg-emerald-400 text-black"
                          : hasDue ? "bg-amber-100 text-amber-900 border border-amber-200" : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                      )}>
                        {hasDue ? `বাকি: ৳${(cust.totalDue || 0).toLocaleString()}` : "পরিশোধিত ✓"}
                      </span>
                    </div>

                    <div className={cn(
                      "flex items-center justify-between text-[11px]",
                      isSelected ? "text-gray-300" : "text-gray-500"
                    )}>
                      <span className="font-mono">
                        {cust.phone ? `📞 ${cust.phone}` : (cust.address || "ঠিকানা নেই")}
                      </span>
                      <span className="text-[10px]">
                        মোট: ৳{(cust.totalPurchases || 0).toLocaleString()}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Panel: Selected Customer Detailed Ledger & History (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          {!selectedCustomer ? (
            <div className="bg-white rounded-3xl p-12 border border-gray-200 text-center space-y-3 shadow-sm">
              <Users className="w-12 h-12 text-gray-300 mx-auto" />
              <h3 className="font-black text-base text-gray-800">কোন কাস্টমার সিলেক্ট করা নেই</h3>
              <p className="text-xs text-gray-500 max-w-sm mx-auto">
                বাম পাশের তালিকা থেকে যেকোনো কাস্টমার বেছে নিন অথবা নতুন কাস্টমার প্রোফাইল যোগ করে তাদের বকেয়া ও লেনদেন হিসাব দেখুন।
              </p>
            </div>
          ) : (
            <>
              {/* Customer Profile Card & Primary Actions */}
              <div className="bg-white rounded-3xl p-5 sm:p-6 border border-gray-200 shadow-sm space-y-5">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-gray-100">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <h3 className="text-lg sm:text-xl font-black text-gray-900">
                        {selectedCustomer.name}
                      </h3>
                      {(selectedCustomer.totalDue || 0) > 0.01 ? (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-50 text-amber-900 border border-amber-300">
                          বাকি: ৳{(selectedCustomer.totalDue || 0).toLocaleString()}
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-emerald-50 text-emerald-800 border border-emerald-300">
                          পরিশোধিত ✓
                        </span>
                      )}
                    </div>
                    
                    <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500 font-medium">
                      {selectedCustomer.phone && (
                        <span className="flex items-center gap-1 font-mono">
                          <Phone className="w-3.5 h-3.5 text-gray-400" />
                          {selectedCustomer.phone}
                        </span>
                      )}
                      {selectedCustomer.address && (
                        <span className="flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-gray-400" />
                          {selectedCustomer.address}
                        </span>
                      )}
                      {selectedCustomer.lastTransactionDate && (
                        <span className="flex items-center gap-1 text-[11px] text-gray-400">
                          <Clock className="w-3 h-3" />
                          শেষ লেনদেন: {selectedCustomer.lastTransactionDate}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Primary Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    {/* New Purchase Button */}
                    <button
                      type="button"
                      onClick={handleOpenNewPurchase}
                      className="flex-1 sm:flex-initial px-3.5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer"
                      title="এই কাস্টমারের নামে নতুন ক্রয় এন্ট্রি করুন"
                    >
                      <ShoppingBag className="w-3.5 h-3.5" />
                      <span>+ নতুন ক্রয়</span>
                    </button>

                    {/* Record Payment Button */}
                    <button
                      type="button"
                      onClick={handleOpenRecordPayment}
                      className="flex-1 sm:flex-initial px-3.5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer"
                      title="বাকি আদায় / পেমেন্ট জমা করুন"
                    >
                      <DollarSign className="w-3.5 h-3.5" />
                      <span>বাকি আদায়</span>
                    </button>

                    {/* Print Statement */}
                    <button
                      type="button"
                      onClick={handlePrintLedger}
                      className="px-3.5 py-2.5 bg-white hover:bg-gray-100 text-gray-800 border border-gray-300 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-2xs transition-all cursor-pointer"
                      title="স্টেটমেন্ট প্রিন্ট করুন"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>প্রিন্ট</span>
                    </button>

                    {/* Statement PDF Download */}
                    <button
                      type="button"
                      onClick={handleDownloadLedgerPdf}
                      disabled={isExportingPdf}
                      className="px-3.5 py-2.5 bg-gray-900 hover:bg-black text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-2xs transition-all cursor-pointer disabled:opacity-50"
                      title="লেজার স্টেটমেন্ট PDF ডাউনলোড করুন"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{isExportingPdf ? "প্রস্তুত..." : "PDF ডাউনলোড"}</span>
                    </button>

                    {/* Delete Customer Profile Button */}
                    {isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() => setCustomerToDelete(selectedCustomer)}
                        className="p-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-xl transition-all cursor-pointer border border-rose-200"
                        title="এই কাস্টমার প্রোফাইলটি মুছে ফেলুন (Delete Customer Profile)"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* 4-Bento Financial Overview */}
                <div className="grid grid-cols-1 min-[440px]:grid-cols-2 xl:grid-cols-4 gap-3">
                  <div className="p-3.5 bg-amber-50 rounded-2xl border border-amber-200 space-y-0.5 kpi-card">
                    <span className="text-[10px] font-black uppercase text-amber-800 block">বর্তমান অবশিষ্ট বাকি</span>
                    <p className="kpi-value-dense font-black font-mono text-amber-950">
                      ৳ {(selectedCustomer.totalDue || 0).toLocaleString()}
                    </p>
                    <span className="text-[10px] text-amber-900 font-bold block">
                      {(selectedCustomer.totalDue || 0) > 0.01 ? "⚠️ বকেয়া অনাদায়ী" : "সব হিসাব ক্লিয়ার ✓"}
                    </span>
                  </div>

                  <div className="p-3.5 bg-gray-50 rounded-2xl border border-gray-200 space-y-0.5 kpi-card">
                    <span className="text-[10px] font-black uppercase text-gray-500 block">মোট কেনাকাটা</span>
                    <p className="kpi-value-dense font-black font-mono text-gray-900">
                      ৳ {(selectedCustomer.totalPurchases || 0).toLocaleString()}
                    </p>
                    <span className="text-[10px] text-gray-500 font-bold block">
                      🛒 {customerSpecificSales.length} বার ইনভয়েস
                    </span>
                  </div>

                  <div className="p-3.5 bg-emerald-50 rounded-2xl border border-emerald-200 space-y-0.5 kpi-card">
                    <span className="text-[10px] font-black uppercase text-emerald-800 block">মোট পরিশোধ</span>
                    <p className="kpi-value-dense font-black font-mono text-emerald-800">
                      ৳ {(selectedCustomer.totalPaid || 0).toLocaleString()}
                    </p>
                    <span className="text-[10px] text-emerald-800 font-bold block">
                      ✅ {customerSpecificPayments.length} বার জমা
                    </span>
                  </div>

                  <div className="p-3.5 bg-gray-50 rounded-2xl border border-gray-200 space-y-0.5 kpi-card">
                    <span className="text-[10px] font-black uppercase text-gray-500 block">মোট ছাড় / ডিসকাউন্ট</span>
                    <p className="kpi-value-dense font-black font-mono text-rose-600">
                      ৳ {(selectedCustomer.totalDiscount || 0).toLocaleString()}
                    </p>
                    <span className="text-[10px] text-gray-400 font-bold block">
                      বিশেষ ছাড়
                    </span>
                  </div>
                </div>
              </div>

              {/* Specific Transaction History Tabs */}
              <div className="bg-white rounded-3xl border border-gray-200 shadow-sm overflow-hidden space-y-0">
                {/* Tab Header Controls */}
                <div className="p-4 border-b border-gray-200 flex flex-wrap items-center justify-between gap-3 bg-gray-50/50">
                  <div className="flex p-1 bg-white rounded-2xl border border-gray-200 text-xs font-bold shadow-2xs">
                    <button
                      type="button"
                      onClick={() => setActiveLedgerTab("statement")}
                      className={cn(
                        "px-4 py-2 rounded-xl transition-all cursor-pointer flex items-center gap-1.5",
                        activeLedgerTab === "statement"
                          ? "bg-gray-900 text-white shadow-xs font-black"
                          : "text-gray-600 hover:text-gray-900"
                      )}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>পূর্ণাঙ্গ হিসাব স্টেটমেন্ট ({unifiedLedgerEntries.length})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveLedgerTab("sales")}
                      className={cn(
                        "px-4 py-2 rounded-xl transition-all cursor-pointer flex items-center gap-1.5",
                        activeLedgerTab === "sales"
                          ? "bg-gray-900 text-white shadow-xs font-black"
                          : "text-gray-600 hover:text-gray-900"
                      )}
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>বিক্রয় ও স্লিপ তালিকা ({customerSpecificSales.length})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveLedgerTab("payments")}
                      className={cn(
                        "px-4 py-2 rounded-xl transition-all cursor-pointer flex items-center gap-1.5",
                        activeLedgerTab === "payments"
                          ? "bg-gray-900 text-white shadow-xs font-black"
                          : "text-gray-600 hover:text-gray-900"
                      )}
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>বাকি আদায় ও পেমেন্ট রিসিট ({customerSpecificPayments.length})</span>
                    </button>
                  </div>

                  <span className="text-xs text-gray-500 font-mono">
                    সর্বশেষ হিসাব: <strong className="text-gray-900 font-bold">{selectedCustomer.lastTransactionDate || "আজ"}</strong>
                  </span>
                </div>

                {/* TAB 1: Unified Statement Ledger */}
                {activeLedgerTab === "statement" && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-gray-50 border-b border-gray-200 text-[11px] font-black uppercase text-gray-500 tracking-wider">
                          <th className="px-5 py-3.5">তারিখ ও সময়</th>
                          <th className="px-5 py-3.5">ভাউচার / রিসিট নং</th>
                          <th className="px-5 py-3.5">লেনদেনের বিবরণ</th>
                          <th className="px-5 py-3.5 text-right">ডেবিট (+বিল)</th>
                          <th className="px-5 py-3.5 text-right">ক্রেডিট (-জমা)</th>
                          <th className="px-5 py-3.5 text-right">অবশিষ্ট বকেয়া</th>
                          <th className="px-5 py-3.5 text-center">রশিদ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 font-medium">
                        {unifiedLedgerEntries.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="px-5 py-12 text-center text-gray-400 italic">
                              এই কাস্টমারের কোনো লেনদেনের ইতিহাস নেই
                            </td>
                          </tr>
                        ) : (
                          (() => {
                            let runningDue = 0;
                            return unifiedLedgerEntries.map((entry) => {
                              runningDue += entry.dueImpact;
                              const isSale = entry.type === "sale";

                              return (
                                <tr key={entry.id} className="hover:bg-gray-50/70 transition-colors">
                                  <td className="px-5 py-3.5">
                                    <span className="font-bold text-gray-900 block">{entry.date}</span>
                                    {entry.time && (
                                      <span className="text-[10px] text-gray-400 font-mono">{entry.time}</span>
                                    )}
                                  </td>

                                  <td className="px-5 py-3.5">
                                    <span className={cn(
                                      "font-mono font-bold text-xs px-2 py-0.5 rounded",
                                      isSale ? "bg-gray-100 text-gray-900" : "bg-emerald-50 text-emerald-800"
                                    )}>
                                      {entry.refNo}
                                    </span>
                                  </td>

                                  <td className="px-5 py-3.5">
                                    <span className="font-bold text-gray-900 block">{entry.particulars}</span>
                                    <div className="flex items-center gap-2 text-[10px] text-gray-500 font-medium mt-0.5">
                                      <span>পেমেন্ট: {entry.method || "Cash"}</span>
                                      {entry.notes && <span>• নোট: {entry.notes}</span>}
                                    </div>
                                  </td>

                                  <td className="px-5 py-3.5 text-right font-mono font-black text-gray-900">
                                    {entry.debit > 0 ? `৳${entry.debit.toLocaleString()}` : "—"}
                                  </td>

                                  <td className="px-5 py-3.5 text-right font-mono font-bold text-emerald-700">
                                    {entry.credit > 0 ? `৳${entry.credit.toLocaleString()}` : "—"}
                                  </td>

                                  <td className="px-5 py-3.5 text-right font-mono font-black">
                                    <span className={runningDue > 0 ? "text-amber-800" : "text-emerald-700"}>
                                      ৳{runningDue.toLocaleString()}
                                    </span>
                                  </td>

                                  <td className="px-5 py-3.5 text-center">
                                    <div className="flex items-center justify-center gap-1">
                                      {entry.type === "payment" ? (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => handlePrintCollectionReceipt(entry.rawItem as CustomerPayment)}
                                            className="p-1.5 text-gray-600 hover:text-gray-900 rounded-lg hover:bg-gray-100 cursor-pointer"
                                            title="মানি রিসিট প্রিন্ট করুন"
                                          >
                                            <Printer className="w-3.5 h-3.5" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleDownloadCollectionReceiptPdf(entry.rawItem as CustomerPayment)}
                                            disabled={isExportingPdf}
                                            className="p-1.5 text-gray-600 hover:text-gray-900 rounded-lg hover:bg-gray-100 cursor-pointer"
                                            title="মানি রিসিট PDF ডাউনলোড করুন"
                                          >
                                            <Download className="w-3.5 h-3.5" />
                                          </button>
                                          {isSuperAdmin && (
                                            <button
                                              type="button"
                                              onClick={() => setPaymentToDelete(entry.rawItem as CustomerPayment)}
                                              className="p-1.5 text-rose-500 hover:text-rose-700 rounded-lg hover:bg-rose-50 cursor-pointer"
                                              title="এই পেমেন্ট জমা বাতিল/মুছুন"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          )}
                                        </>
                                      ) : (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => handlePrintSlip(entry.rawItem as CounterSale)}
                                            className="p-1.5 text-gray-600 hover:text-gray-900 rounded-lg hover:bg-gray-100 cursor-pointer"
                                            title="স্লিপ ভাউচার প্রিন্ট করুন"
                                          >
                                            <Printer className="w-3.5 h-3.5" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleDownloadSlipPdf(entry.rawItem as CounterSale)}
                                            disabled={isExportingPdf}
                                            className="p-1.5 text-gray-600 hover:text-gray-900 rounded-lg hover:bg-gray-100 cursor-pointer"
                                            title="স্লিপ ভাউচার PDF ডাউনলোড করুন"
                                          >
                                            <Download className="w-3.5 h-3.5" />
                                          </button>
                                          {isSuperAdmin && (
                                            <button
                                              type="button"
                                              onClick={() => setSaleToDelete(entry.rawItem as CounterSale)}
                                              className="p-1.5 text-rose-500 hover:text-rose-700 rounded-lg hover:bg-rose-50 cursor-pointer"
                                              title="এই সেল বিলটি ডিলিট করুন (Delete Sale)"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          )}
                                        </>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            });
                          })()
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 2: Counter Sales Bills & Slips */}
                {activeLedgerTab === "sales" && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-gray-50 border-b border-gray-200 text-[11px] font-black uppercase text-gray-500 tracking-wider">
                          <th className="px-5 py-3.5">তারিখ ও বিল নং</th>
                          <th className="px-5 py-3.5">স্লিপের হিসাব</th>
                          <th className="px-5 py-3.5 text-right">মোট স্লিপ</th>
                          <th className="px-5 py-3.5 text-right">ছাড়</th>
                          <th className="px-5 py-3.5 text-right">প্রদেয় বিল</th>
                          <th className="px-5 py-3.5 text-right">কাউন্টারে প্রাপ্ত</th>
                          <th className="px-5 py-3.5 text-right">বাকি</th>
                          <th className="px-5 py-3.5 text-center">অ্যাকশন</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 font-medium">
                        {customerSpecificSales.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="px-5 py-12 text-center text-gray-400 italic">
                              কোন বিক্রয় স্লিপ রেকর্ড পাওয়া যায়নি
                            </td>
                          </tr>
                        ) : (
                          customerSpecificSales.map((sale) => (
                            <tr key={sale.id} className="hover:bg-gray-50/70 transition-colors">
                              <td className="px-5 py-3.5">
                                <span className="font-mono font-black text-gray-900 block">{sale.saleId}</span>
                                <span className="text-[10px] text-gray-400 font-medium">{sale.date} • {sale.time}</span>
                              </td>

                              <td className="px-5 py-3.5">
                                <div className="flex flex-wrap gap-1 max-w-xs">
                                  {sale.slips?.map((sl, i) => (
                                    <span key={i} className="text-[10px] bg-white border border-gray-200 px-1.5 py-0.5 rounded font-mono">
                                      #{sl.slipNo || i + 1}: ৳{sl.amount}
                                    </span>
                                  ))}
                                </div>
                              </td>

                              <td className="px-5 py-3.5 text-right font-mono font-bold text-gray-700">
                                ৳{(sale.totalSlipsAmount || 0).toLocaleString()}
                              </td>

                              <td className="px-5 py-3.5 text-right font-mono text-rose-600">
                                {(sale.discountAmount && sale.discountAmount > 0) ? `-৳${sale.discountAmount}` : "—"}
                              </td>

                              <td className="px-5 py-3.5 text-right font-mono font-black text-gray-900">
                                ৳{(sale.netPayable ?? (sale.totalSlipsAmount - (sale.discountAmount || 0))).toLocaleString()}
                              </td>

                              <td className="px-5 py-3.5 text-right font-mono font-bold text-emerald-700">
                                ৳{(sale.receivedAmount || 0).toLocaleString()}
                              </td>

                              <td className="px-5 py-3.5 text-right font-mono font-black">
                                {(sale.dueAmount && sale.dueAmount > 0) ? (
                                  <span className="text-amber-800">৳{sale.dueAmount.toLocaleString()}</span>
                                ) : (
                                  <span className="text-emerald-700">পরিশোধিত ✓</span>
                                )}
                              </td>

                              <td className="px-5 py-3.5 text-center">
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handlePrintSlip(sale)}
                                    className="p-1.5 text-gray-600 hover:text-gray-900 rounded-lg hover:bg-gray-100 cursor-pointer"
                                    title="স্লিপ ভাউচার প্রিন্ট করুন"
                                  >
                                    <Printer className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadSlipPdf(sale)}
                                    disabled={isExportingPdf}
                                    className="p-1.5 text-gray-600 hover:text-gray-900 rounded-lg hover:bg-gray-100 cursor-pointer"
                                    title="স্লিপ ভাউচার PDF ডাউনলোড করুন"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </button>
                                  {isSuperAdmin && (
                                    <button
                                      type="button"
                                      onClick={() => setSaleToDelete(sale)}
                                      className="p-1.5 text-rose-500 hover:text-rose-700 rounded-lg hover:bg-rose-50 cursor-pointer"
                                      title="এই সেল বিলটি ডিলিট করুন (Delete Sale)"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* TAB 3: Payment History */}
                {activeLedgerTab === "payments" && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-gray-50 border-b border-gray-200 text-[11px] font-black uppercase text-gray-500 tracking-wider">
                          <th className="px-5 py-3.5">রশিদ নং ও তারিখ</th>
                          <th className="px-5 py-3.5 text-right">পূর্বের বকেয়া</th>
                          <th className="px-5 py-3.5 text-right">আদায়কৃত টাকা</th>
                          <th className="px-5 py-3.5 text-right">অবশিষ্ট বকেয়া</th>
                          <th className="px-5 py-3.5">মাধ্যম</th>
                          <th className="px-5 py-3.5">মন্তব্য</th>
                          <th className="px-5 py-3.5 text-center">অ্যাকশন</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 font-medium">
                        {customerSpecificPayments.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="px-5 py-12 text-center text-gray-400 italic">
                              কোন বাকি আদায়ের রেকর্ড নেই
                            </td>
                          </tr>
                        ) : (
                          customerSpecificPayments.map((p) => (
                            <tr key={p.id} className="hover:bg-gray-50/70 transition-colors">
                              <td className="px-5 py-3.5">
                                <span className="font-mono font-bold text-gray-900 block">{p.receiptNo || "CR-Manual"}</span>
                                <span className="text-[10px] text-gray-500 font-mono">{p.date} {p.time ? `• ${p.time}` : ""}</span>
                              </td>

                              <td className="px-5 py-3.5 text-right font-mono text-gray-500">
                                {p.previousDue !== undefined ? `৳${p.previousDue.toLocaleString()}` : "—"}
                              </td>

                              <td className="px-5 py-3.5 text-right font-mono font-black text-emerald-700 text-sm">
                                ৳{(p.amount || 0).toLocaleString()}
                              </td>

                              <td className="px-5 py-3.5 text-right font-mono font-bold text-amber-900">
                                {p.remainingDue !== undefined ? `৳${p.remainingDue.toLocaleString()}` : "—"}
                              </td>

                              <td className="px-5 py-3.5">
                                <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-800 font-mono text-[10px]">
                                  {p.paymentMethod}
                                </span>
                              </td>

                              <td className="px-5 py-3.5 text-gray-500 max-w-xs truncate">
                                {p.notes || "—"}
                              </td>

                              <td className="px-5 py-3.5 text-center">
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handlePrintCollectionReceipt(p)}
                                    className="p-1.5 text-gray-600 hover:text-gray-900 rounded-lg hover:bg-gray-100 cursor-pointer"
                                    title="রশিদ প্রিন্ট"
                                  >
                                    <Printer className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadCollectionReceiptPdf(p)}
                                    disabled={isExportingPdf}
                                    className="p-1.5 text-gray-600 hover:text-gray-900 rounded-lg hover:bg-gray-100 cursor-pointer"
                                    title="রশিদ PDF ডাউনলোড"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </button>
                                  {isSuperAdmin && (
                                    <button
                                      type="button"
                                      onClick={() => setPaymentToDelete(p)}
                                      className="p-1.5 text-rose-500 hover:text-rose-700 rounded-lg hover:bg-rose-50 cursor-pointer"
                                      title="এই পেমেন্ট জমা বাতিল/মুছুন (Delete Payment)"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* ================= MODAL 1: RECORD PAYMENT (বাকি আদায় জমা) ================= */}
      {isPaymentModalOpen && selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-2xs animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 border border-gray-200 shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs">
                  <DollarSign className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-gray-900">
                    Record Payment (বাকি আদায় ও জমা)
                  </h3>
                  <p className="text-xs text-gray-500">
                    গ্রাহক: <strong className="text-gray-900">{selectedCustomer.name}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPaymentModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 text-sm font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Current Due Highlight Box with "Clear Full Balance" button */}
            <div className="p-3.5 bg-amber-50 rounded-2xl border border-amber-200 flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block">বর্তমান বকেয়া বাকি:</span>
                <span className="text-xl font-black font-mono text-amber-950">৳ {(selectedCustomer.totalDue || 0).toLocaleString()}</span>
              </div>

              {(selectedCustomer.totalDue || 0) > 0 && (
                <button
                  type="button"
                  onClick={handleClearFullBalance}
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shadow-2xs transition-all cursor-pointer"
                >
                  সম্পূর্ণ পরিশোধ
                </button>
              )}
            </div>

            <form onSubmit={handleSubmitPayment} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-gray-800 mb-1">
                  আদায়কৃত টাকার পরিমাণ (Payment Amount) <span className="text-rose-500">*</span>:
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-base">৳</span>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    placeholder="যেমন: ১০০০"
                    value={paymentAmount}
                    onChange={e => setPaymentAmount(e.target.value)}
                    className="w-full pl-8 pr-4 py-2.5 bg-white rounded-xl border border-gray-300 text-base font-black font-mono text-gray-900 focus:outline-none focus:border-gray-900"
                    autoFocus
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">পেমেন্ট মাধ্যম (জমা খাতা):</label>
                <select
                  value={paymentMethod}
                  onChange={e => setPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-bold text-gray-900 focus:outline-none focus:border-gray-900 cursor-pointer"
                >
                  <option value="Cash">ক্যাশ অ্যাকাউন্ট (Cash Drawer)</option>
                  {banks.map(b => (
                    <option key={b.id} value={b.name}>{b.name} (৳{b.balance.toLocaleString()})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">মন্তব্য / বিবরণ (ঐচ্ছিক):</label>
                <input
                  type="text"
                  placeholder="যেমন: চেক নং, কিস্তি পরিশোধ বা নোট..."
                  value={paymentNotes}
                  onChange={e => setPaymentNotes(e.target.value)}
                  className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs text-gray-900 focus:outline-none focus:border-gray-900"
                />
              </div>

              {/* Dynamic Live Balance Preview */}
              {parseFloat(paymentAmount) > 0 && (
                <div className="p-3 bg-slate-50 rounded-xl border border-gray-200 space-y-1 text-[11px]">
                  <div className="flex justify-between text-gray-600">
                    <span>পূর্বের বকেয়া:</span>
                    <span className="font-mono font-bold">৳ {(selectedCustomer.totalDue || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-emerald-800 font-bold">
                    <span>আদায়কৃত টাকা:</span>
                    <span className="font-mono">- ৳ {parseFloat(paymentAmount).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between font-black text-gray-900 border-t border-dashed border-gray-200 pt-1 text-xs">
                    <span>নতুন অবশিষ্ট বকেয়া:</span>
                    <span className="font-mono text-amber-900">
                      ৳ {Math.max(0, (selectedCustomer.totalDue || 0) - parseFloat(paymentAmount)).toLocaleString()}
                    </span>
                  </div>
                </div>
              )}

              <div className="pt-2 flex gap-2">
                <button
                  type="submit"
                  disabled={isSubmittingPayment || !paymentAmount}
                  className="flex-1 py-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50 transition-all"
                >
                  {isSubmittingPayment ? "জমা হচ্ছে..." : "আদায় নিশ্চিত করুন ✓"}
                </button>
                <button
                  type="button"
                  onClick={() => setIsPaymentModalOpen(false)}
                  className="px-4 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold cursor-pointer transition-all"
                >
                  বাতিল
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL 2: MONEY RECEIPT (আদায় ভাউচার) ================= */}
      {receiptToShow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-2xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 border border-gray-200 shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-gray-900">পেমেন্ট সফল হয়েছে</h3>
                  <p className="text-xs text-emerald-700 font-bold">মানি রিসিট প্রস্তুত</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReceiptToShow(null)}
                className="text-gray-400 hover:text-gray-600 text-sm font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Receipt Card */}
            <div className="p-4 bg-slate-50 rounded-2xl border border-gray-200 space-y-2.5 text-xs font-sans">
              <div className="flex justify-between items-center border-b border-gray-200 pb-2">
                <div>
                  <span className="text-[10px] font-black uppercase text-gray-400 block">রশিদ নম্বর</span>
                  <span className="font-mono font-bold text-gray-900 text-sm">{receiptToShow.receiptNo}</span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] font-black uppercase text-gray-400 block">তারিখ ও সময়</span>
                  <span className="text-xs font-bold text-gray-800">{receiptToShow.date} {receiptToShow.time || ""}</span>
                </div>
              </div>

              <div>
                <span className="text-[10px] font-black uppercase text-gray-400 block">কাস্টমার</span>
                <p className="font-bold text-sm text-gray-900">{receiptToShow.customerName}</p>
                {receiptToShow.customerPhone && (
                  <p className="text-xs text-gray-600 font-mono">মোবাইল: {receiptToShow.customerPhone}</p>
                )}
              </div>

              <div className="bg-white rounded-xl p-3 border border-gray-200 space-y-1">
                <div className="flex justify-between text-gray-600">
                  <span>পূর্বের বকেয়া:</span>
                  <span className="font-mono font-bold">৳ {(receiptToShow.previousDue || 0).toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-emerald-800 font-bold py-1 border-y border-dashed border-gray-200 text-sm">
                  <span>আদায়কৃত টাকা (জমা):</span>
                  <span className="font-mono font-black text-emerald-700">৳ {(receiptToShow.amount || 0).toLocaleString()}</span>
                </div>
                <div className="flex justify-between font-bold text-amber-900 pt-0.5">
                  <span>বর্তমান অবশিষ্ট বকেয়া:</span>
                  <span className="font-mono font-black">৳ {(receiptToShow.remainingDue || 0).toLocaleString()}</span>
                </div>
              </div>

              <div className="text-[11px] text-gray-600 flex justify-between">
                <span>মাধ্যম: <strong>{receiptToShow.paymentMethod}</strong></span>
                {receiptToShow.notes && <span>নোট: <strong>{receiptToShow.notes}</strong></span>}
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => handlePrintCollectionReceipt(receiptToShow)}
                className="flex-1 min-w-[120px] py-2.5 bg-gray-900 hover:bg-black text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>রশিদ প্রিন্ট</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadCollectionReceiptPdf(receiptToShow)}
                disabled={isExportingPdf}
                className="flex-1 min-w-[120px] py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExportingPdf ? "প্রস্তুত..." : "PDF ডাউনলোড"}</span>
              </button>
              <button
                type="button"
                onClick={() => setReceiptToShow(null)}
                className="w-full py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL 3: ADD NEW CUSTOMER ================= */}
      {isAddCustomerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-2xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 border border-gray-200 shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-gray-900 text-white flex items-center justify-center">
                  <UserPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-gray-900">নতুন কাস্টমার প্রোফাইল</h3>
                  <p className="text-xs text-gray-500">বাকি ও নগদ হিসাব খাতা খোলার জন্য</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddCustomerModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 text-sm font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateCustomer} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-gray-800 mb-1">
                  কাস্টমারের নাম <span className="text-rose-500">*</span>:
                </label>
                <input
                  type="text"
                  placeholder="যেমন: হাজী আব্দুল করিম"
                  value={newCustName}
                  onChange={e => setNewCustName(e.target.value)}
                  className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-medium text-gray-900 focus:outline-none focus:border-gray-900"
                  required
                  autoFocus
                />
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">মোবাইল নম্বর (ঐচ্ছিক):</label>
                <input
                  type="text"
                  placeholder="01XXXXXXXXX"
                  value={newCustPhone}
                  onChange={e => setNewCustPhone(e.target.value)}
                  className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-mono text-gray-900 focus:outline-none focus:border-gray-900"
                />
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">ঠিকানা / এলাকা (ঐচ্ছিক):</label>
                <input
                  type="text"
                  placeholder="যেমন: চকবাজার, দোকান নং ৫"
                  value={newCustAddress}
                  onChange={e => setNewCustAddress(e.target.value)}
                  className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs text-gray-900 focus:outline-none focus:border-gray-900"
                />
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">প্রারম্ভিক বকেয়া বাকি (যদি থাকে):</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-xs">৳</span>
                  <input
                    type="number"
                    step="any"
                    placeholder="0.00"
                    value={newCustOpeningDue}
                    onChange={e => setNewCustOpeningDue(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-mono font-bold text-gray-900 focus:outline-none focus:border-gray-900"
                  />
                </div>
              </div>

              <div className="pt-2 flex gap-2">
                <button
                  type="submit"
                  disabled={isSubmittingCustomer || !newCustName.trim()}
                  className="flex-1 py-3 bg-gray-900 hover:bg-black text-white rounded-xl text-xs font-bold cursor-pointer shadow-xs disabled:opacity-50"
                >
                  {isSubmittingCustomer ? "সংরক্ষণ হচ্ছে..." : "প্রোফাইল তৈরি করুন ✓"}
                </button>
                <button
                  type="button"
                  onClick={() => setIsAddCustomerModalOpen(false)}
                  className="px-4 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold cursor-pointer"
                >
                  বাতিল
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= IN-APP COUNTER SALE DELETE CONFIRMATION MODAL ================= */}
      {saleToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 border border-gray-100 shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600">
              <Trash2 className="w-6 h-6" />
            </div>

            <div className="space-y-1">
              <h3 className="text-lg font-black text-gray-900">
                কাউন্টার সেল মুছে ফেলবেন?
              </h3>
              <p className="text-xs text-gray-500 leading-relaxed">
                আপনি কি নিশ্চিত যে সেল আইডি <strong className="text-gray-900 font-mono">{saleToDelete.saleId}</strong> ({saleToDelete.date}, মোট: ৳{saleToDelete.totalSlipsAmount.toLocaleString()}) মুছে ফেলতে চান?
              </p>
            </div>

            <div className="p-3 bg-rose-50/60 rounded-2xl border border-rose-100 text-[11px] text-rose-800 space-y-1">
              <p className="font-bold">• এই সেল এবং এর সকল স্লিপ রেকর্ড স্থায়ীভাবে মুছে যাবে।</p>
              <p>• সংশ্লিষ্ট ক্যাশ লেনদেন এবং এই কাস্টমারের হিসাব খাতা থেকে বিলটি স্বয়ংক্রিয়ভাবে সমন্বয় (রিভার্স) হবে।</p>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                disabled={isDeletingSale}
                onClick={() => executeDeleteSale(saleToDelete)}
                className="flex-1 py-3 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black transition-all shadow-md active:scale-95 cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isDeletingSale ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>মুছে ফেলা হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>হ্যাঁ, ডিলিট করুন</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={isDeletingSale}
                onClick={() => setSaleToDelete(null)}
                className="px-5 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                বাতিল
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= IN-APP PAYMENT RECEIPT DELETE CONFIRMATION MODAL ================= */}
      {paymentToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 border border-gray-100 shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600">
              <Trash2 className="w-6 h-6" />
            </div>

            <div className="space-y-1">
              <h3 className="text-lg font-black text-gray-900">
                পেমেন্ট রিসিট জমা বাতিল করবেন?
              </h3>
              <p className="text-xs text-gray-500 leading-relaxed">
                রশিদ নং <strong className="text-gray-900 font-mono">{paymentToDelete.receiptNo}</strong> (টাকা: ৳{(paymentToDelete.amount || 0).toLocaleString()}, তারিখ: {paymentToDelete.date}) বাতিল করতে চান?
              </p>
            </div>

            <div className="p-3 bg-amber-50 rounded-2xl border border-amber-200 text-[11px] text-amber-900 space-y-1 font-medium">
              <p className="font-bold">• এই জমার পরিমাণটি (৳{paymentToDelete.amount.toLocaleString()}) পুনরায় কাস্টমারের বকেয়া বাকি হিসেবে যুক্ত হবে।</p>
              <p>• সাধারণ আয় হিসাব ও ব্যাংক খাতা থেকে জমাটি রোলব্যাক হবে।</p>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                disabled={isDeletingPayment}
                onClick={() => executeDeletePayment(paymentToDelete)}
                className="flex-1 py-3 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black transition-all shadow-md active:scale-95 cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isDeletingPayment ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>বাতিল হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>হ্যাঁ, পেমেন্ট বাতিল করুন</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={isDeletingPayment}
                onClick={() => setPaymentToDelete(null)}
                className="px-5 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                বাতিল
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= IN-APP CUSTOMER PROFILE DELETE CONFIRMATION MODAL ================= */}
      {customerToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 border border-gray-100 shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600">
              <Trash2 className="w-6 h-6" />
            </div>

            <div className="space-y-1">
              <h3 className="text-lg font-black text-gray-900">
                কাস্টমার প্রোফাইল মুছে ফেলবেন?
              </h3>
              <p className="text-xs text-gray-500 leading-relaxed">
                আপনি কি নিশ্চিত যে গ্রাহক <strong className="text-gray-900 font-bold">{customerToDelete.name}</strong> এর প্রোফাইল স্থায়ীভাবে মুছে ফেলতে চান?
              </p>
            </div>

            {customerToDelete.totalDue > 0 && (
              <div className="p-3 bg-amber-50 rounded-2xl border border-amber-200 text-[11px] text-amber-900 font-bold space-y-1">
                ⚠️ সতর্কতা: এই কাস্টমারের নিকট এখনো ৳{customerToDelete.totalDue.toLocaleString()} বকেয়া বাকি রয়েছে!
              </div>
            )}

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                disabled={isDeletingCustomer}
                onClick={() => executeDeleteCustomer(customerToDelete)}
                className="flex-1 py-3 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black transition-all shadow-md active:scale-95 cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isDeletingCustomer ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>মুছে ফেলা হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>হ্যাঁ, প্রোফাইল মুছুন</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={isDeletingCustomer}
                onClick={() => setCustomerToDelete(null)}
                className="px-5 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                বাতিল
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ================= MODAL 4: NEW PURCHASE FOR SELECTED DUE CUSTOMER (+ নতুন ক্রয়) ================= */}
      {isNewPurchaseModalOpen && selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-2xs overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 border border-gray-200 shadow-2xl space-y-4 my-auto max-h-[92vh] overflow-y-auto animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs">
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-gray-900">
                    নতুন ক্রয় এন্ট্রি (New Purchase)
                  </h3>
                  <p className="text-xs text-gray-500">
                    কাস্টমার: <strong className="text-gray-900">{selectedCustomer.name}</strong> • পূর্বের বাকি: <strong className="font-mono text-amber-800">৳{(selectedCustomer.totalDue || 0).toLocaleString()}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsNewPurchaseModalOpen(false)}
                className="text-gray-400 hover:text-gray-700 text-sm font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmitNewPurchase} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">তারিখ (Date):</label>
                  <input
                    type="date"
                    value={purchaseDate}
                    onChange={e => setPurchaseDate(e.target.value)}
                    className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-mono font-bold text-gray-900 focus:outline-none focus:border-gray-900"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">পেমেন্ট মাধ্যম:</label>
                  <select
                    value={purchasePaymentMethod}
                    onChange={e => setPurchasePaymentMethod(e.target.value)}
                    className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-bold text-gray-900 focus:outline-none focus:border-gray-900 cursor-pointer"
                  >
                    <option value="Cash">ক্যাশ (Cash Drawer)</option>
                    {banks.map(b => (
                      <option key={b.id} value={b.name}>{b.name} (৳{b.balance.toLocaleString()})</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Slip Rows */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-black text-gray-800 uppercase text-[11px] tracking-wider">
                    স্লিপ / পণ্যের হিসাব <span className="text-rose-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleAddPurchaseSlipRow}
                    className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>আরও স্লিপ যোগ</span>
                  </button>
                </div>

                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {purchaseSlips.map((slip, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-xl border border-gray-200">
                      <input
                        type="text"
                        placeholder={`#${idx + 1}`}
                        value={slip.slipNo}
                        onChange={e => setPurchaseSlips(prev => prev.map((row, i) => i === idx ? { ...row, slipNo: e.target.value } : row))}
                        className="col-span-2 px-2 py-1.5 bg-white rounded-lg border border-gray-300 text-xs font-mono font-bold text-center text-gray-900"
                      />
                      <input
                        type="number"
                        step="any"
                        min="0"
                        placeholder="টাকা ৳"
                        value={slip.amount}
                        onChange={e => setPurchaseSlips(prev => prev.map((row, i) => i === idx ? { ...row, amount: e.target.value } : row))}
                        className="col-span-4 px-2.5 py-1.5 bg-white rounded-lg border border-gray-300 text-xs font-mono font-black text-gray-900"
                        required={idx === 0}
                      />
                      <input
                        type="text"
                        placeholder="বিবরণ / কাপড়ের নাম..."
                        value={slip.notes}
                        onChange={e => setPurchaseSlips(prev => prev.map((row, i) => i === idx ? { ...row, notes: e.target.value } : row))}
                        className="col-span-5 px-2.5 py-1.5 bg-white rounded-lg border border-gray-300 text-xs text-gray-900"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemovePurchaseSlipRow(idx)}
                        disabled={purchaseSlips.length <= 1}
                        className="col-span-1 p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg disabled:opacity-30 cursor-pointer flex justify-center"
                        title="মুছুন"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Discount & Paid Amount */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">ছাড় / ডিসকাউন্ট (ঐচ্ছিক):</label>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPurchaseDiscountType(prev => prev === "amount" ? "percent" : "amount")}
                      className="px-2.5 py-2 bg-gray-100 hover:bg-gray-200 border border-gray-300 rounded-xl font-black text-gray-800 cursor-pointer flex items-center gap-1"
                      title="টাকা বা % পরিবর্তন করুন"
                    >
                      {purchaseDiscountType === "percent" ? <Percent className="w-3.5 h-3.5" /> : "৳"}
                    </button>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      placeholder={purchaseDiscountType === "percent" ? "যেমন: 5%" : "0"}
                      value={purchaseDiscountInput}
                      onChange={e => setPurchaseDiscountInput(e.target.value)}
                      className="flex-1 px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-mono font-bold text-gray-900 focus:outline-none focus:border-gray-900"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-gray-700">আজ পরিশোধ (Paid Now):</label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPurchaseReceivedInput("0")}
                        className="px-1.5 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded text-[10px] font-bold cursor-pointer"
                      >
                        ১০০% বাকি
                      </button>
                      <button
                        type="button"
                        onClick={() => setPurchaseReceivedInput(purchaseNetPayable.toString())}
                        className="px-1.5 py-0.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-900 rounded text-[10px] font-bold cursor-pointer"
                      >
                        ১০০% নগদ
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="0 (বাকি রাখলে 0 দিন)"
                    value={purchaseReceivedInput}
                    onChange={e => setPurchaseReceivedInput(e.target.value)}
                    className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-mono font-black text-gray-900 focus:outline-none focus:border-gray-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">নোট / মন্তব্য (ঐচ্ছিক):</label>
                <input
                  type="text"
                  placeholder="যেমন: চালান নং বা পরিশোধের তারিখ..."
                  value={purchaseNotes}
                  onChange={e => setPurchaseNotes(e.target.value)}
                  className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs text-gray-900 focus:outline-none focus:border-gray-900"
                />
              </div>

              {/* Live Summary Box */}
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-gray-200 space-y-1.5 text-xs">
                <div className="flex justify-between text-gray-600">
                  <span>পূর্বের বাকি:</span>
                  <span className="font-mono font-bold">৳{(selectedCustomer.totalDue || 0).toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-gray-900 font-bold">
                  <span>নতুন বিল (ছাড় বাদে):</span>
                  <span className="font-mono">৳{purchaseNetPayable.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-emerald-700 font-bold">
                  <span>আজ পরিশোধ:</span>
                  <span className="font-mono">- ৳{purchaseReceivedVal.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-amber-800 font-bold">
                  <span>এই বিলে বাকি:</span>
                  <span className="font-mono">৳{purchaseDueVal.toLocaleString()}</span>
                </div>
                <div className="flex justify-between font-black text-gray-900 border-t border-dashed border-gray-300 pt-1.5 text-sm">
                  <span>সর্বমোট নতুন বাকি:</span>
                  <span className="font-mono text-rose-600">
                    ৳{((selectedCustomer.totalDue || 0) + purchaseDueVal).toLocaleString()}
                  </span>
                </div>
              </div>

              <div className="pt-1 flex gap-2">
                <button
                  type="submit"
                  disabled={isSubmittingPurchase || purchaseTotalSlips <= 0}
                  className="flex-1 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                >
                  {isSubmittingPurchase ? "সংরক্ষণ হচ্ছে..." : "ক্রয় সংরক্ষণ ও ভাউচার তৈরি ✓"}
                </button>
                <button
                  type="button"
                  onClick={() => setIsNewPurchaseModalOpen(false)}
                  className="px-4 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold cursor-pointer"
                >
                  বাতিল
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL 5: PURCHASE VOUCHER CONFIRMATION (PRINT & PDF) ================= */}
      {purchaseVoucherToShow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-2xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 border border-gray-200 shadow-2xl space-y-4 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-gray-900">নতুন ক্রয় সংরক্ষিত হয়েছে</h3>
                  <p className="text-xs text-indigo-700 font-bold font-mono">{purchaseVoucherToShow.saleId}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPurchaseVoucherToShow(null)}
                className="text-gray-400 hover:text-gray-600 text-sm font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-4 bg-slate-50 rounded-2xl border border-gray-200 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-gray-500">গ্রাহক:</span>
                <strong className="text-gray-900">{purchaseVoucherToShow.customerName}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">তারিখ:</span>
                <span className="font-mono font-bold text-gray-800">{purchaseVoucherToShow.date}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">প্রদেয় বিল:</span>
                <span className="font-mono font-black text-gray-900">৳{(purchaseVoucherToShow.netPayable ?? purchaseVoucherToShow.totalSlipsAmount).toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-emerald-700 font-bold">পরিশোধিত:</span>
                <span className="font-mono font-bold text-emerald-700">৳{(purchaseVoucherToShow.receivedAmount || 0).toLocaleString()}</span>
              </div>
              <div className="flex justify-between border-t border-dashed border-gray-300 pt-1.5">
                <span className="text-amber-900 font-bold">বকেয়া বাকি:</span>
                <span className="font-mono font-black text-amber-900">৳{(purchaseVoucherToShow.dueAmount || 0).toLocaleString()}</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => handlePrintSlip(purchaseVoucherToShow)}
                className="flex-1 min-w-[120px] py-2.5 bg-gray-900 hover:bg-black text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>ভাউচার প্রিন্ট</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadSlipPdf(purchaseVoucherToShow)}
                disabled={isExportingPdf}
                className="flex-1 min-w-[120px] py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExportingPdf ? "প্রস্তুত..." : "PDF ডাউনলোড"}</span>
              </button>
              <button
                type="button"
                onClick={() => setPurchaseVoucherToShow(null)}
                className="w-full py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
