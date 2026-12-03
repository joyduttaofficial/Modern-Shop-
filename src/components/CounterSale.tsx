import React, { useState, useEffect, useRef, useMemo } from "react";
import { User } from "firebase/auth";
import { 
  collection, 
  onSnapshot, 
  query, 
  orderBy, 
  doc, 
  addDoc, 
  deleteDoc, 
  serverTimestamp,
  getDocs,
  where,
  getDoc,
  increment
} from "firebase/firestore";
import { db, OperationType, handleFirestoreError, cleanFirestoreData, updateDoc } from "@/src/lib/firebase";
import { CounterSale, SlipItem, Bank, UserRole, Transaction, CustomerProfile, CustomerPayment, Product, CounterSaleItem } from "@/src/types";
import { cn, formatCurrency, getDefaultFilterYear, MonthFilterValue, matchesYearMonth, getYearMonthFirestoreRange, getRecordYearMonth } from "@/src/lib/utils";
import { exportHtmlToPdf, escapePdfHtml, PdfCompanyInfo } from "@/src/lib/pdfExport";
import { printHtmlWithCompanyPad, buildPrintableCompanyBannerHtml } from "@/src/lib/customerPrintHelpers";
import { calculateClothLine, isClothUnit, getUnitLabelBn, round2 } from "@/src/lib/pricingAndMeasure";
import { isBankPaymentMethod, matchesBankName } from "@/src/lib/bankCalculations";
import BarcodeDisplay from "@/src/components/BarcodeDisplay";
import { useLanguage } from "../contexts/LanguageContext";
import YearMonthFilter from "@/src/components/YearMonthFilter";
import { 
  Receipt, 
  Plus, 
  Trash2, 
  Clock, 
  Calendar, 
  CheckCircle2, 
  AlertCircle, 
  Printer, 
  RefreshCw, 
  Save, 
  RotateCcw, 
  Scale, 
  DollarSign, 
  Eye, 
  Search, 
  Layers, 
  ArrowRight,
  Sparkles,
  ShoppingBag,
  Info,
  UserCircle,
  Tag,
  Download,
  UserCheck,
  CreditCard,
  Percent,
  FileText,
  ChevronRight,
  Check,
  UserPlus,
  Phone,
  MapPin,
  Users,
  X,
  FileSpreadsheet,
  ScanLine,
  Camera,
  TrendingUp,
  ShoppingCart,
  Package
} from "lucide-react";
import { format } from "date-fns";
import { motion, AnimatePresence } from "motion/react";
import { logUserActivity, isSuperAdminUser } from "@/src/lib/activityLogger";
import { saveCounterSaleToSupabase, deleteCounterSaleFromSupabase } from "@/src/lib/supabaseDb";

interface CounterSaleProps {
  user: User;
  role: UserRole;
  onNavigateToStaffSales?: () => void;
  onNavigateToSalesLedger?: () => void;
  onNavigateToCustomerLedger?: () => void;
  initialTab?: "entry" | "scanSale" | "register" | "customers";
}

export default function CounterSaleView({ 
  user, 
  role, 
  onNavigateToStaffSales, 
  onNavigateToSalesLedger,
  onNavigateToCustomerLedger,
  initialTab = "entry"
}: CounterSaleProps) {
  const { language, t, formatDate, formatNumber } = useLanguage();
  const isSuperAdmin = isSuperAdminUser(role, user?.email || undefined);

  // Branding parameters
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

  // Mode: "entry" | "scanSale" | "register" | "customers"
  const [activeTab, setActiveTab] = useState<"entry" | "scanSale" | "register" | "customers">(initialTab);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  // Discount states (টাকায় অথবা শতকরা % এ ছাড়)
  const [discountType, setDiscountType] = useState<"amount" | "percent">("amount");
  const [discountInput, setDiscountInput] = useState<string>("");

  // Customer Profiles & Due Ledger states
  const [customersList, setCustomersList] = useState<CustomerProfile[]>([]);
  const [customerPaymentsList, setCustomerPaymentsList] = useState<CustomerPayment[]>([]);
  const [selectedCustomerForView, setSelectedCustomerForView] = useState<CustomerProfile | null>(null);
  const [customerToDelete, setCustomerToDelete] = useState<CustomerProfile | null>(null);
  const [isDeletingCustomer, setIsDeletingCustomer] = useState<boolean>(false);
  const [isCollectingPayment, setIsCollectingPayment] = useState(false);
  const [paymentCustomer, setPaymentCustomer] = useState<CustomerProfile | null>(null);
  const [collectionAmount, setCollectionAmount] = useState<string>("");
  const [collectionMethod, setCollectionMethod] = useState<string>("Cash");
  const [collectionNotes, setCollectionNotes] = useState<string>("");
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [customerSearchTerm, setCustomerSearchTerm] = useState<string>("");
  const [customerFilterStatus, setCustomerFilterStatus] = useState<"all" | "due" | "paid">("all");

  // New Customer Profile Modal states
  const [isAddingCustomerModal, setIsAddingCustomerModal] = useState<boolean>(false);
  const [newCustName, setNewCustName] = useState<string>("");
  const [newCustPhone, setNewCustPhone] = useState<string>("");
  const [newCustAddress, setNewCustAddress] = useState<string>("");
  const [newCustOpeningDue, setNewCustOpeningDue] = useState<string>("");

  // Collection Receipt Voucher Modal states ("COLLECTION receipt")
  const [lastCollectionPayment, setLastCollectionPayment] = useState<CustomerPayment | null>(null);
  const [showCollectionReceiptModal, setShowCollectionReceiptModal] = useState<boolean>(false);

  // Customer link & autocomplete in Fast Slip Entry Desk
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>("");
  const [customerSearchQueryInEntry, setCustomerSearchQueryInEntry] = useState<string>("");
  const [showCustomerDropdownInEntry, setShowCustomerDropdownInEntry] = useState<boolean>(false);

  // Dynamic helper functions for customer counts ("কতবার বাকি নিচ্ছে কেনাকাটা করছে পেমেন্ট করছে")
  const getCustomerPurchasesCount = (cust: CustomerProfile) => {
    const listCount = counterSalesList.filter(s => 
      (s.customerId && s.customerId === cust.id) ||
      (cust.phone && s.customerPhone && s.customerPhone.trim() === cust.phone.trim()) ||
      (s.customerName && s.customerName.trim().toLowerCase() === cust.name.trim().toLowerCase())
    ).length;
    return Math.max(cust.totalPurchasesCount || 0, listCount);
  };

  const getCustomerDueCount = (cust: CustomerProfile) => {
    const listCount = counterSalesList.filter(s => 
      ((s.customerId && s.customerId === cust.id) ||
      (cust.phone && s.customerPhone && s.customerPhone.trim() === cust.phone.trim()) ||
      (s.customerName && s.customerName.trim().toLowerCase() === cust.name.trim().toLowerCase())) &&
      (s.dueAmount || 0) > 0
    ).length;
    return Math.max(cust.totalDueCount || 0, listCount);
  };

  const getCustomerPaymentsCount = (cust: CustomerProfile) => {
    const listCount = customerPaymentsList.filter(p => 
      p.customerId === cust.id ||
      (cust.phone && p.customerPhone && p.customerPhone.trim() === cust.phone.trim())
    ).length;
    return Math.max(cust.totalPaymentsCount || 0, listCount);
  };

  // State for in-app deletion confirmation modal (works reliably inside iframes without window.confirm)
  const [saleToDelete, setSaleToDelete] = useState<CounterSale | null>(null);
  const [isDeletingSale, setIsDeletingSale] = useState(false);

  // Helper to generate Day-wise Sequential Slip/Customer ID (দিন অনুযায়ী সিরিয়াল যেমন CS-260928-01, CS-260928-02)
  const getDayBasedId = (targetDateStr: string, salesList: CounterSale[]) => {
    let d: Date;
    try {
      d = new Date(targetDateStr.length === 10 ? `${targetDateStr}T12:00:00` : targetDateStr);
      if (isNaN(d.getTime())) d = new Date();
    } catch {
      d = new Date();
    }
    const yy = format(d, "yy");
    const mm = format(d, "MM");
    const dd = format(d, "dd");
    const dateCode = `${yy}${mm}${dd}`;
    const prefix = `CS-${dateCode}-`;

    // Filter sales on this specific target day
    const daySales = salesList.filter(s => s.date === targetDateStr);

    let maxSerial = 0;
    for (const sale of daySales) {
      if (typeof sale.dailySerial === "number" && sale.dailySerial > maxSerial) {
        maxSerial = sale.dailySerial;
      }
      if (sale.saleId) {
        const match = sale.saleId.match(/-(\d+)$/);
        if (match && match[1]) {
          const num = parseInt(match[1], 10);
          // Only numbers < 10000 are daily serials (avoiding legacy 6-digit HHMMSS timestamps)
          if (!isNaN(num) && num < 10000 && num > maxSerial) {
            maxSerial = num;
          }
        }
      }
    }

    const nextSerial = Math.max(daySales.length + 1, maxSerial + 1);
    const seqStr = String(nextSerial).padStart(2, "0");
    return {
      saleId: `${prefix}${seqStr}`,
      dailySerial: nextSerial
    };
  };

  const [saleId, setSaleId] = useState<string>(() => {
    const today = new Date();
    return `CS-${format(today, "yyMMdd")}-01`;
  });
  const [currentDailySerial, setCurrentDailySerial] = useState<number>(1);
  
  // Date and Time (Live auto-updating until edited)
  const [currentDateTime, setCurrentDateTime] = useState<Date>(new Date());
  const [isManualTime, setIsManualTime] = useState(false);
  const [customDate, setCustomDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [customTime, setCustomTime] = useState(format(new Date(), "HH:mm:ss"));

  // Keep live time ticking if in auto mode
  useEffect(() => {
    if (isManualTime) return;
    const timer = setInterval(() => {
      const now = new Date();
      setCurrentDateTime(now);
      setCustomDate(format(now, "yyyy-MM-dd"));
      setCustomTime(format(now, "HH:mm:ss"));
    }, 1000);
    return () => clearInterval(timer);
  }, [isManualTime]);

  // Slips: user can input multiple slips (default 3 rows as requested: "যেমন একজন কাস্টমার দুই থেকে তিনটা স্লিপ হতে পারে তো তিনটা অ্যামাউন্ট আমি হাতে ইনপুট দেব")
  const [slips, setSlips] = useState<{ id: string; amount: string; note: string }[]>([
    { id: "1", amount: "", note: "" },
    { id: "2", amount: "", note: "" },
    { id: "3", amount: "", note: "" }
  ]);

  // Payment & Customer states (Name, Phone, Address are non-mandatory as requested)
  const [receivedAmount, setReceivedAmount] = useState<string>("");
  const [isFullDueMode, setIsFullDueMode] = useState<boolean>(false); // 100% Full Due Sales toggle
  const [paymentMethod, setPaymentMethod] = useState<string>("Cash");
  const [customerName, setCustomerName] = useState<string>("");
  const [customerPhone, setCustomerPhone] = useState<string>("");
  const [customerAddress, setCustomerAddress] = useState<string>("");
  const [saleNotes, setSaleNotes] = useState<string>("");
  const [banks, setBanks] = useState<Bank[]>([]);

  // Feedback states
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [lastSavedSale, setLastSavedSale] = useState<CounterSale | null>(null);

  // Counter Sales Register states
  const [selectedYear, setSelectedYear] = useState<number>(() => getDefaultFilterYear());
  const [selectedMonth, setSelectedMonth] = useState<MonthFilterValue>("all");
  const [counterSalesList, setCounterSalesList] = useState<CounterSale[]>([]);
  const [loadingSalesList, setLoadingSalesList] = useState(true);
  const [filterDate, setFilterDate] = useState<string>(format(new Date(), "yyyy-MM-dd"));
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [salesFilterType, setSalesFilterType] = useState<"all" | "balanced" | "due" | "fullDue">("all");
  const [selectedSaleForView, setSelectedSaleForView] = useState<CounterSale | null>(null);

  // Barcode Scan & Cloth Measurement POS states ("scanSale" tab)
  const [productsList, setProductsList] = useState<Product[]>([]);
  const [scanCodeInput, setScanCodeInput] = useState<string>("");
  const [selectedScanProduct, setSelectedScanProduct] = useState<Product | null>(null);
  const [measureMode, setMeasureMode] = useState<"cloth" | "unit">("cloth");
  const [scanYards, setScanYards] = useState<string>("1");
  const [scanGira, setScanGira] = useState<string>("0");
  const [scanManualQty, setScanManualQty] = useState<string>("1");
  const [scanRateInput, setScanRateInput] = useState<string>("");
  const [scanCartItems, setScanCartItems] = useState<CounterSaleItem[]>([]);
  const [scanNotice, setScanNotice] = useState<{ type: "error" | "info"; text: string } | null>(null);
  const [showCameraScanner, setShowCameraScanner] = useState<boolean>(false);
  const [cameraStatusText, setCameraStatusText] = useState<string>("");
  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Active Date for Day-wise Sequence ID
  const activeDate = isManualTime ? customDate : format(currentDateTime, "yyyy-MM-dd");
  const activeEntryYear = getRecordYearMonth(activeDate)?.year ?? getDefaultFilterYear();
  const effectiveQueryYear = (activeTab === "entry" || activeTab === "scanSale") ? activeEntryYear : selectedYear;
  const effectiveQueryMonth: MonthFilterValue = activeTab === "register" ? selectedMonth : "all";

  // Load Banks
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "banks"), (snap) => {
      setBanks(snap.docs.map(d => ({ id: d.id, ...d.data() } as Bank)));
    });
    return () => unsub();
  }, []);

  // Load Inventory Products for Barcode Scan & Cloth Measurement POS
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "products"), (snap) => {
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() } as Product))
        .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      setProductsList(list);
    });
    return () => unsub();
  }, []);

  // Load Counter Sales from Firestore (scoped to selected Year / Month)
  useEffect(() => {
    setLoadingSalesList(true);
    const { startStr, endStr } = getYearMonthFirestoreRange(effectiveQueryYear, effectiveQueryMonth);
    const q = query(
      collection(db, "counterSales"),
      where("date", ">=", startStr),
      where("date", "<=", endStr),
      orderBy("date", "desc")
    );
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs
        .map(doc => ({ id: doc.id, ...doc.data() } as CounterSale))
        .filter(sale => matchesYearMonth(sale.date || sale.dateTime, effectiveQueryYear, effectiveQueryMonth))
        .sort((a, b) => (b.dateTime || b.date || "").localeCompare(a.dateTime || a.date || ""));
      setCounterSalesList(list);
      setLoadingSalesList(false);
    }, (err) => {
      handleFirestoreError(err, OperationType.LIST, "counterSales");
      setLoadingSalesList(false);
    });
    return () => unsub();
  }, [effectiveQueryYear, effectiveQueryMonth]);

  // Load Customers Profiles from Firestore
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "customers"), (snap) => {
      const list = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as CustomerProfile));
      setCustomersList(list);
    }, (err) => {
      handleFirestoreError(err, OperationType.LIST, "customers");
    });
    return () => unsub();
  }, []);

  // Load Customer Payments from Firestore
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "customerPayments"), (snap) => {
      const list = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as CustomerPayment));
      setCustomerPaymentsList(list);
    }, (err) => {
      handleFirestoreError(err, OperationType.LIST, "customerPayments");
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const nextInfo = getDayBasedId(activeDate, counterSalesList);
    setSaleId(nextInfo.saleId);
    setCurrentDailySerial(nextInfo.dailySerial);
  }, [activeDate, counterSalesList]);

  // Product selection & barcode lookup helpers
  const selectProductForScan = (prod: Product) => {
    setSelectedScanProduct(prod);
    const isCloth = isClothUnit(prod.unit);
    setMeasureMode(isCloth ? "cloth" : "unit");
    setScanYards("1");
    setScanGira("0");
    setScanManualQty("1");
    const defaultSell = prod.sellingPrice ?? prod.landedCostPrice ?? prod.lastPurchasePrice ?? 0;
    setScanRateInput(defaultSell > 0 ? String(defaultSell) : "");
    setScanNotice(null);
  };

  const handleBarcodeLookup = (overrideCode?: string) => {
    const q = (overrideCode !== undefined ? overrideCode : scanCodeInput).trim().toLowerCase();
    if (!q) {
      setScanNotice({ type: "error", text: "বারকোড নম্বর বা পণ্যের নাম লিখুন।" });
      return;
    }
    const exactBarcode = productsList.find(p => (p.barcode || "").trim().toLowerCase() === q);
    if (exactBarcode) {
      selectProductForScan(exactBarcode);
      setScanCodeInput("");
      return;
    }
    const exactName = productsList.find(p => (p.name || "").trim().toLowerCase() === q);
    if (exactName) {
      selectProductForScan(exactName);
      setScanCodeInput("");
      return;
    }
    const matches = productsList.filter(
      p =>
        (p.barcode || "").toLowerCase().includes(q) ||
        (p.name || "").toLowerCase().includes(q) ||
        (p.category || "").toLowerCase().includes(q)
    );
    if (matches.length === 1) {
      selectProductForScan(matches[0]);
      setScanCodeInput("");
      return;
    }
    if (matches.length === 0) {
      setScanNotice({ type: "error", text: `"${overrideCode ?? scanCodeInput}" বারকোডের কোনো পণ্য ইনভেন্টরিতে পাওয়া যায়নি।` });
    } else {
      setScanNotice({ type: "info", text: `${matches.length}টি পণ্য মিলেছে — নিচের তালিকা থেকে সিলেক্ট করুন।` });
    }
  };

  // Optional Browser Camera BarcodeDetector Loop
  useEffect(() => {
    if (!showCameraScanner) return;
    let stream: MediaStream | null = null;
    let timerId: number | null = null;
    let stopped = false;

    const startCamera = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStatusText("এই ব্রাউজারে ক্যামেরা অ্যাক্সেস সমর্থিত নয়। অনুগ্রহ করে USB/ব্লুটুথ স্ক্যানার বা ম্যানুয়াল সার্চ ব্যবহার করুন।");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (stopped) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const DetectorCtor = (window as unknown as { BarcodeDetector?: any }).BarcodeDetector;
        if (!DetectorCtor) {
          setCameraStatusText("এই ব্রাউজারে অটো ক্যামেরা বারকোড রিডার নেই; USB স্ক্যানার বা বারকোড লিখে সার্চ করুন।");
          return;
        }
        const detector = new DetectorCtor({
          formats: ["code_128", "ean_13", "ean_8", "code_39", "upc_a", "qr_code"],
        });
        setCameraStatusText("ক্যামেরার সামনে বারকোড ধরুন...");

        const scanTick = async () => {
          if (stopped || !videoRef.current) return;
          try {
            if (videoRef.current.readyState >= 2) {
              const detected = await detector.detect(videoRef.current);
              if (detected && detected.length > 0 && detected[0].rawValue) {
                const code = String(detected[0].rawValue).trim();
                handleBarcodeLookup(code);
                setShowCameraScanner(false);
                return;
              }
            }
          } catch {
            // ignore transient frame read error
          }
          timerId = window.setTimeout(scanTick, 250);
        };
        timerId = window.setTimeout(scanTick, 350);
      } catch {
        setCameraStatusText("ক্যামেরা চালু করা যায়নি। পারমিশন চেক করুন অথবা বারকোড টাইপ/স্ক্যান করুন।");
      }
    };

    startCamera();

    return () => {
      stopped = true;
      if (timerId !== null) window.clearTimeout(timerId);
      if (stream) {
        stream.getTracks().forEach(t => t.stop());
      }
    };
  }, [showCameraScanner, productsList]);

  // Live Line Preview for Selected Scanned Product
  const selectedUnitCost = selectedScanProduct
    ? (selectedScanProduct.landedCostPrice ?? selectedScanProduct.lastPurchasePrice ?? 0)
    : 0;
  const currentScanCalc = useMemo(() => {
    if (!selectedScanProduct) return null;
    const calc = calculateClothLine({
      measureMode,
      yards: parseFloat(scanYards) || 0,
      gira: parseFloat(scanGira) || 0,
      manualQty: parseFloat(scanManualQty) || 0,
      ratePerUnit: parseFloat(scanRateInput) || 0,
      unitCost: selectedUnitCost,
    });
    if (measureMode === "unit") {
      calc.formattedMeasure = `${calc.effectiveQty} ${getUnitLabelBn(selectedScanProduct.unit)}`;
    }
    return calc;
  }, [selectedScanProduct, measureMode, scanYards, scanGira, scanManualQty, scanRateInput, selectedUnitCost]);

  const handleAddScanItemToCart = () => {
    if (!selectedScanProduct || !selectedScanProduct.id || !currentScanCalc) return;
    if (currentScanCalc.effectiveQty <= 0) {
      setScanNotice({ type: "error", text: "সঠিক পরিমাণ (গজ/গিরা বা পিস) দিন।" });
      return;
    }
    const sellingRateNum = parseFloat(scanRateInput) || 0;
    if (sellingRateNum <= 0) {
      setScanNotice({ type: "error", text: "১ গজ / ইউনিটের বিক্রয় মূল্য (৳) দিন।" });
      return;
    }

    const alreadyInCartQty = scanCartItems
      .filter(i => i.productId === selectedScanProduct.id)
      .reduce((s, i) => s + i.effectiveQty, 0);
    const remainingAvailable = round2((selectedScanProduct.stock || 0) - alreadyInCartQty);
    if (currentScanCalc.effectiveQty > remainingAvailable + 0.001) {
      setScanNotice({
        type: "error",
        text: `স্টক পর্যাপ্ত নয়! অবশিষ্ট স্টক: ${Math.max(0, remainingAvailable)} ${getUnitLabelBn(selectedScanProduct.unit)}।`,
      });
      return;
    }

    const newItem: CounterSaleItem = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      productId: selectedScanProduct.id,
      productName: selectedScanProduct.name,
      barcode: selectedScanProduct.barcode || "",
      category: selectedScanProduct.category || "",
      subCategory: selectedScanProduct.subCategory || "",
      unit: selectedScanProduct.unit || "Yard",
      measureMode,
      yards: measureMode === "cloth" ? currentScanCalc.normalizedYards : 0,
      gira: measureMode === "cloth" ? currentScanCalc.normalizedGira : 0,
      effectiveQty: currentScanCalc.effectiveQty,
      basePurchaseCost: selectedScanProduct.lastPurchasePrice || 0,
      unitCost: selectedUnitCost,
      defaultSellingRate: selectedScanProduct.sellingPrice ?? selectedUnitCost,
      sellingRate: sellingRateNum,
      lineTotal: currentScanCalc.lineTotal,
      lineCost: currentScanCalc.lineCost,
      lineProfit: currentScanCalc.lineProfit,
      formattedMeasure: currentScanCalc.formattedMeasure,
    };

    setScanCartItems(prev => [...prev, newItem]);
    setSelectedScanProduct(null);
    setScanCodeInput("");
    setScanNotice(null);
    setTimeout(() => scanInputRef.current?.focus(), 50);
  };

  // Calculations (Supports both Fast Slip Entry & Scan Cloth POS)
  const slipAmounts = slips.map(s => parseFloat(s.amount) || 0);
  const slipModeTotal = slipAmounts.reduce((acc, curr) => acc + curr, 0);
  const scanCartSubtotal = round2(scanCartItems.reduce((sum, item) => sum + item.lineTotal, 0));
  const scanCartCostTotal = round2(scanCartItems.reduce((sum, item) => sum + item.lineCost, 0));
  const totalSlipsAmount = activeTab === "scanSale" ? scanCartSubtotal : slipModeTotal;

  // Discount calculation
  const discountVal = parseFloat(discountInput) || 0;
  const computedDiscountAmount = discountType === "percent"
    ? Math.round(((totalSlipsAmount * discountVal) / 100) * 100) / 100
    : Math.min(totalSlipsAmount, discountVal);
  const computedDiscountPercent = discountType === "percent"
    ? discountVal
    : (totalSlipsAmount > 0 ? Math.round((discountVal / totalSlipsAmount) * 1000) / 10 : 0);

  const netPayable = Math.max(0, round2(totalSlipsAmount - computedDiscountAmount));
  const scanNetProfit = round2(netPayable - scanCartCostTotal);
  const effectiveReceivedNum = isFullDueMode ? 0 : (parseFloat(receivedAmount) || 0);

  // Balancing & Full Due logic ("সমান সমান ও সম্পূর্ণ বাকি নির্ধারণ")
  const diff = effectiveReceivedNum - netPayable;
  const isFullDue = isFullDueMode || (netPayable > 0 && receivedAmount === "0");
  const isBalanced = !isFullDue && netPayable > 0 && Math.abs(diff) < 0.01;
  const isShort = !isFullDue && netPayable > 0 && diff < -0.01;
  const isExcess = !isFullDue && netPayable > 0 && diff > 0.01;

  // Slip manipulation handlers
  const handleSlipChange = (index: number, val: string) => {
    const newSlips = [...slips];
    newSlips[index].amount = val;
    setSlips(newSlips);
  };

  const addSlipRow = () => {
    setSlips(prev => [
      ...prev,
      { id: Date.now().toString(), amount: "", note: "" }
    ]);
  };

  const removeSlipRow = (index: number) => {
    if (slips.length <= 1) {
      setSlips([{ id: Date.now().toString(), amount: "", note: "" }]);
      return;
    }
    setSlips(prev => prev.filter((_, i) => i !== index));
  };

  const resetForm = () => {
    setIsManualTime(false);
    const now = new Date();
    setCurrentDateTime(now);
    const todayStr = format(now, "yyyy-MM-dd");
    setCustomDate(todayStr);
    setCustomTime(format(now, "HH:mm:ss"));
    const nextInfo = getDayBasedId(todayStr, counterSalesList);
    setSaleId(nextInfo.saleId);
    setCurrentDailySerial(nextInfo.dailySerial);
    setSlips([
      { id: "1", amount: "", note: "" },
      { id: "2", amount: "", note: "" },
      { id: "3", amount: "", note: "" }
    ]);
    setDiscountInput("");
    setDiscountType("amount");
    setReceivedAmount("");
    setIsFullDueMode(false);
    setCustomerName("");
    setCustomerPhone("");
    setCustomerAddress("");
    setSaleNotes("");
    setPaymentMethod("Cash");
    setSelectedCustomerId("");
    setCustomerSearchQueryInEntry("");
    setShowCustomerDropdownInEntry(false);
    setScanCartItems([]);
    setSelectedScanProduct(null);
    setScanCodeInput("");
    setScanNotice(null);
  };

  // Quick Action: Match received to net payable ("সমান সমান করুন")
  const handleAutoEqual = () => {
    setIsFullDueMode(false);
    if (netPayable > 0) {
      setReceivedAmount(netPayable.toString());
    } else {
      setReceivedAmount("");
    }
  };

  // Quick Action: 100% Full Due Sale ("সম্পূর্ণ বাকিতে বিক্রি")
  const handleAutoFullDue = () => {
    setIsFullDueMode(true);
    setReceivedAmount("0");
  };

  // Save Counter Sale
  const handleSaveCounterSale = async () => {
    const validSlips: SlipItem[] = slips
      .map((s, idx) => {
        const item: SlipItem = {
          slipNo: idx + 1,
          amount: parseFloat(s.amount) || 0,
        };
        const trimmedNote = (s.note || "").trim();
        if (trimmedNote) {
          item.notes = trimmedNote;
        }
        return item;
      })
      .filter(s => s.amount > 0);

    if (validSlips.length === 0) {
      alert("অনুগ্রহ করে অন্তত একটি স্লিপের টাকার পরিমাণ ইনপুট দিন। (Please enter at least one slip amount)");
      return;
    }

    const isFullDueSale = isFullDueMode || receivedAmount === "0";

    if (isFullDueSale && !customerName.trim() && !selectedCustomerId && !customerPhone.trim()) {
      const dayCalc = getDayBasedId(isManualTime ? customDate : format(currentDateTime, "yyyy-MM-dd"), counterSalesList);
      const tempSerial = currentDailySerial || dayCalc.dailySerial;
      const wantToProceed = confirm(`⚠️ আপনি এই বিক্রয়টি ১০০% সম্পূর্ণ বাকিতে (৳${netPayable.toLocaleString()} বাকি) সম্পন্ন করতে যাচ্ছেন।\n\nকাস্টমারের নাম ইনপুট দেওয়া হয়নি। ভবিষ্যতে বাকি আদায়ের সুবিধার জন্য কাস্টমার নাম লিখবেন কি?\n\n- 'Cancel' চেপে কাস্টমারের নাম/মোবাইল লিখুন\n- অথবা নাম ছাড়া অটো সিরিয়াল 'কাস্টমার #${tempSerial}' হিসেবে সংরক্ষণ করতে 'OK' চাপুন`);
      if (!wantToProceed) {
        return;
      }
    }

    if (!isFullDueSale && receivedAmount === "") {
      // If user hasn't explicitly entered received amount, ask whether to assume full paid
      const proceed = confirm(`প্রাপ্ত টাকার পরিমাণ ইনপুট দেওয়া হয়নি। সর্বমোট প্রদেয় ৳${netPayable.toLocaleString()} সমান সমান (সম্পূর্ণ পরিশোধ) ধরে সংরক্ষণ করবেন?\n\n(যদি সম্পূর্ণ বাকিতে বিক্রি করতে চান, তবে Cancel চাপুন এবং 'সম্পূর্ণ বাকি (Full Due)' অপশনটি নির্বাচন করুন)`);
      if (proceed) {
        setReceivedAmount(netPayable.toString());
      } else {
        return;
      }
    }

    const finalReceived = isFullDueSale 
      ? 0 
      : receivedAmount !== "" 
      ? (parseFloat(receivedAmount) || 0) 
      : netPayable;
    const finalDiff = finalReceived - netPayable;
    const finalIsBalanced = !isFullDueSale && Math.abs(finalDiff) < 0.01;
    const dueAmount = isFullDueSale 
      ? netPayable 
      : finalDiff < -0.01 
      ? Math.round(Math.abs(finalDiff) * 100) / 100 
      : 0;
    const changeAmount = !isFullDueSale && finalDiff > 0.01 ? Math.round(finalDiff * 100) / 100 : 0;
    const balanceStatus: "equal" | "short" | "excess" = 
      finalIsBalanced ? "equal" : finalDiff < 0 ? "short" : "excess";

    setIsSubmitting(true);

    try {
      const isoDateTime = isManualTime 
        ? new Date(`${customDate}T${customTime}`).toISOString()
        : currentDateTime.toISOString();
      const datePart = isManualTime ? customDate : format(currentDateTime, "yyyy-MM-dd");
      const timePart = isManualTime ? customTime : format(currentDateTime, "HH:mm:ss");

      // Generate day-based sequence ID and serial
      const dayCalc = getDayBasedId(datePart, counterSalesList);
      const finalSaleId = saleId || dayCalc.saleId;
      const finalDailySerial = currentDailySerial || dayCalc.dailySerial;

      const trimmedCustomer = customerName.trim();
      const trimmedPhone = customerPhone.trim();
      const trimmedAddress = customerAddress.trim();
      const trimmedNotes = saleNotes.trim();

      // Customer Profile Creation/Update for Due or named sales
      let assignedCustomerId: string | undefined = selectedCustomerId || undefined;
      const effectiveCustomerName = trimmedCustomer || (dueAmount > 0 ? `কাস্টমার #${finalDailySerial} (${finalSaleId})` : "");

      if (effectiveCustomerName || trimmedPhone || assignedCustomerId) {
        // Find existing customer by selectedCustomerId, or phone, or name
        let existingCust = assignedCustomerId 
          ? customersList.find(c => c.id === assignedCustomerId) 
          : customersList.find(c => 
              (trimmedPhone && c.phone && c.phone.trim() === trimmedPhone) ||
              (effectiveCustomerName && c.name.trim().toLowerCase() === effectiveCustomerName.toLowerCase())
            );

        if (existingCust && existingCust.id) {
          assignedCustomerId = existingCust.id;
          const updatedPurchases = (existingCust.totalPurchases || 0) + netPayable;
          const updatedPaid = (existingCust.totalPaid || 0) + finalReceived;
          const updatedDue = Math.max(0, (existingCust.totalDue || 0) + dueAmount);
          const updatedDiscount = (existingCust.totalDiscount || 0) + computedDiscountAmount;
          const updatedPurchasesCount = (existingCust.totalPurchasesCount || 0) + 1;
          const updatedDueCount = dueAmount > 0 ? ((existingCust.totalDueCount || 0) + 1) : (existingCust.totalDueCount || 0);

          const updatePayload: Record<string, any> = {
            totalPurchases: updatedPurchases,
            totalPaid: updatedPaid,
            totalDue: updatedDue,
            totalDiscount: updatedDiscount,
            totalPurchasesCount: updatedPurchasesCount,
            totalDueCount: updatedDueCount,
            lastTransactionDate: datePart,
            updatedAt: new Date().toISOString()
          };
          if (trimmedCustomer && (!existingCust.name || existingCust.name.startsWith("কাস্টমার #"))) updatePayload.name = trimmedCustomer;
          if (trimmedPhone && !existingCust.phone) updatePayload.phone = trimmedPhone;
          if (trimmedAddress && !existingCust.address) updatePayload.address = trimmedAddress;

          await updateDoc(doc(db, "customers", existingCust.id), cleanFirestoreData(updatePayload));
        } else {
          // Create new CustomerProfile in customers collection
          const newCustProfile: Record<string, any> = {
            name: effectiveCustomerName || `কাস্টমার #${finalDailySerial}`,
            totalPurchases: netPayable,
            totalPaid: finalReceived,
            totalDue: dueAmount,
            totalDiscount: computedDiscountAmount,
            totalPurchasesCount: 1,
            totalDueCount: dueAmount > 0 ? 1 : 0,
            totalPaymentsCount: 0,
            lastTransactionDate: datePart,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          if (trimmedPhone) newCustProfile.phone = trimmedPhone;
          if (trimmedAddress) newCustProfile.address = trimmedAddress;

          const newCustRef = await addDoc(collection(db, "customers"), cleanFirestoreData(newCustProfile));
          assignedCustomerId = newCustRef.id;
        }
      }

      // 1. Create CounterSale document in Firestore
      const newCounterSale: Record<string, any> = {
        saleId: finalSaleId,
        dailySerial: finalDailySerial,
        dateTime: isoDateTime,
        date: datePart,
        time: timePart,
        slips: validSlips,
        totalSlipsAmount: totalSlipsAmount,
        discountType: discountType,
        discountPercent: computedDiscountPercent,
        discountAmount: computedDiscountAmount,
        netPayable: netPayable,
        receivedAmount: finalReceived,
        changeAmount: changeAmount,
        dueAmount: dueAmount,
        isBalanced: finalIsBalanced,
        balanceStatus: balanceStatus,
        isFullDue: isFullDueSale,
        paymentMethod: paymentMethod,
        createdBy: user.uid,
        createdAt: new Date().toISOString()
      };

      if (assignedCustomerId) {
        newCounterSale.customerId = assignedCustomerId;
      }
      if (effectiveCustomerName) {
        newCounterSale.customerName = effectiveCustomerName;
      }
      if (trimmedPhone) {
        newCounterSale.customerPhone = trimmedPhone;
      }
      if (trimmedAddress) {
        newCounterSale.customerAddress = trimmedAddress;
      }
      if (trimmedNotes) {
        newCounterSale.notes = trimmedNotes;
      }

      const docRef = await addDoc(collection(db, "counterSales"), cleanFirestoreData(newCounterSale));

      // 2. Also register actual received cash as income in general transactions
      if (finalReceived > 0) {
        try {
          const slipsSummary = validSlips.map(s => `স্লিপ #${s.slipNo}: ৳${s.amount}`).join(", ");
          const discountDesc = computedDiscountAmount > 0 
            ? ` | ছাড়: ৳${computedDiscountAmount} (${computedDiscountPercent}%)` 
            : "";
          const statusDesc = finalIsBalanced 
            ? 'সমান সমান ✓' 
            : dueAmount > 0 
            ? `বাকি: ৳${dueAmount}` 
            : `ফেরত: ৳${changeAmount}`;

          const newTx: Record<string, any> = {
            date: isoDateTime,
            type: "income",
            category: "Counter Sale",
            subCategory: newCounterSale.saleId,
            amount: finalReceived,
            paymentMethod: paymentMethod,
            notes: `Counter Sale [${newCounterSale.saleId}] - ${validSlips.length} Slips (${slipsSummary}) | প্রদেয়: ৳${netPayable}${discountDesc} | প্রাপ্ত: ৳${finalReceived} | ${statusDesc}`,
            createdBy: user.uid
          };
          const txDoc = await addDoc(collection(db, "transactions"), cleanFirestoreData(newTx));
          newCounterSale.transactionId = txDoc.id;
          if (isBankPaymentMethod(paymentMethod)) {
            const matchedBank = banks.find(b => matchesBankName(paymentMethod, b.name));
            if (matchedBank?.id) {
              await updateDoc(doc(db, "banks", matchedBank.id), {
                balance: increment(finalReceived),
                lastUpdated: isoDateTime
              });
            }
          }
          try {
            await updateDoc(doc(db, "counterSales", docRef.id), { transactionId: txDoc.id });
          } catch {
            // ignore background update error if any
          }
        } catch (txErr) {
          console.warn("Could not log matching transaction record:", txErr);
        }
      }

      // Also persist directly into Supabase PostgreSQL database if available
      try {
        saveCounterSaleToSupabase(newCounterSale as unknown as CounterSale).catch(sbErr => {
          console.warn("Could not save sale to Supabase (non-fatal):", sbErr);
        });
      } catch (sbErr) {
        console.warn("Supabase background save bypassed:", sbErr);
      }

      setLastSavedSale({ id: docRef.id, ...newCounterSale } as CounterSale);
      setSaveSuccess(true);
      resetForm();

      // Log notification for Super Admin
      logUserActivity({
        userId: user.uid,
        userName: user.displayName || user.email?.split("@")[0] || "User",
        userEmail: user.email || "",
        userRole: role,
        menuId: "counterSale",
        menuLabel: "কাউন্টার সেল (স্লিপ বিক্রয়)",
        action: "create",
        title: isFullDueSale 
          ? `নতুন কাউন্টার সেল সম্পূর্ণ বাকিতে সম্পন্ন (${newCounterSale.saleId})`
          : `নতুন কাউন্টার সেল স্লিপ বিক্রয় সম্পন্ন (${newCounterSale.saleId})`,
        note: `রসিদ #${newCounterSale.saleId} | মোট স্লিপ: ${validSlips.length}টি (৳${totalSlipsAmount}) | নেট প্রদেয়: ৳${netPayable} | ${isFullDueSale ? "১০০% সম্পূর্ণ বাকি (Full Due)" : `ক্যাশ গ্রহণ: ৳${finalReceived}`} | বকেয়া: ৳${dueAmount} | ক্রেতা: ${effectiveCustomerName || "সাধারণ ক্রেতা"}`
      });

      setTimeout(() => {
        setSaveSuccess(false);
      }, 3500);

    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, "counterSales");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Save Barcode Scan & Cloth Measure Counter Sale
  const handleSaveScanSale = async () => {
    if (scanCartItems.length === 0) {
      alert("অনুগ্রহ করে অন্তত একটি স্ক্যানকৃত পণ্য ও মাপ বিলে যোগ করুন।");
      return;
    }

    const isFullDueSale = isFullDueMode || receivedAmount === "0";

    if (isFullDueSale && !customerName.trim() && !selectedCustomerId && !customerPhone.trim()) {
      const dayCalc = getDayBasedId(isManualTime ? customDate : format(currentDateTime, "yyyy-MM-dd"), counterSalesList);
      const tempSerial = currentDailySerial || dayCalc.dailySerial;
      const wantToProceed = confirm(`⚠️ আপনি এই বিক্রয়টি ১০০% সম্পূর্ণ বাকিতে (৳${netPayable.toLocaleString()} বাকি) সম্পন্ন করতে যাচ্ছেন।\n\nকাস্টমারের নাম ইনপুট দেওয়া হয়নি। নাম ছাড়া অটো সিরিয়াল 'কাস্টমার #${tempSerial}' হিসেবে সংরক্ষণ করতে 'OK' চাপুন।`);
      if (!wantToProceed) return;
    }

    if (!isFullDueSale && receivedAmount === "") {
      const proceed = confirm(`প্রাপ্ত টাকার পরিমাণ ইনপুট দেওয়া হয়নি। সর্বমোট প্রদেয় ৳${netPayable.toLocaleString()} সমান সমান (সম্পূর্ণ পরিশোধ) ধরে সংরক্ষণ করবেন?`);
      if (proceed) {
        setReceivedAmount(netPayable.toString());
      } else {
        return;
      }
    }

    const finalReceived = isFullDueSale
      ? 0
      : receivedAmount !== ""
      ? (parseFloat(receivedAmount) || 0)
      : netPayable;
    const finalDiff = finalReceived - netPayable;
    const finalIsBalanced = !isFullDueSale && Math.abs(finalDiff) < 0.01;
    const dueAmount = isFullDueSale
      ? netPayable
      : finalDiff < -0.01
      ? round2(Math.abs(finalDiff))
      : 0;
    const changeAmount = !isFullDueSale && finalDiff > 0.01 ? round2(finalDiff) : 0;
    const balanceStatus: "equal" | "short" | "excess" =
      finalIsBalanced ? "equal" : finalDiff < 0 ? "short" : "excess";

    setIsSubmitting(true);
    try {
      const isoDateTime = isManualTime
        ? new Date(`${customDate}T${customTime}`).toISOString()
        : currentDateTime.toISOString();
      const datePart = isManualTime ? customDate : format(currentDateTime, "yyyy-MM-dd");
      const timePart = isManualTime ? customTime : format(currentDateTime, "HH:mm:ss");

      const dayCalc = getDayBasedId(datePart, counterSalesList);
      const finalSaleId = saleId || dayCalc.saleId;
      const finalDailySerial = currentDailySerial || dayCalc.dailySerial;

      const trimmedCustomer = customerName.trim();
      const trimmedPhone = customerPhone.trim();
      const trimmedAddress = customerAddress.trim();
      const trimmedNotes = saleNotes.trim();

      // Update/create customer profile if applicable
      let assignedCustomerId: string | undefined = selectedCustomerId || undefined;
      const effectiveCustomerName = trimmedCustomer || (dueAmount > 0 ? `কাস্টমার #${finalDailySerial} (${finalSaleId})` : "");

      if (effectiveCustomerName || trimmedPhone || assignedCustomerId) {
        const existingCust = assignedCustomerId
          ? customersList.find(c => c.id === assignedCustomerId)
          : customersList.find(c =>
              (trimmedPhone && c.phone && c.phone.trim() === trimmedPhone) ||
              (effectiveCustomerName && c.name.trim().toLowerCase() === effectiveCustomerName.toLowerCase())
            );

        if (existingCust && existingCust.id) {
          assignedCustomerId = existingCust.id;
          const updatePayload: Record<string, any> = {
            totalPurchases: (existingCust.totalPurchases || 0) + netPayable,
            totalPaid: (existingCust.totalPaid || 0) + finalReceived,
            totalDue: Math.max(0, (existingCust.totalDue || 0) + dueAmount),
            totalDiscount: (existingCust.totalDiscount || 0) + computedDiscountAmount,
            totalPurchasesCount: (existingCust.totalPurchasesCount || 0) + 1,
            totalDueCount: dueAmount > 0 ? ((existingCust.totalDueCount || 0) + 1) : (existingCust.totalDueCount || 0),
            lastTransactionDate: datePart,
            updatedAt: new Date().toISOString()
          };
          if (trimmedCustomer && (!existingCust.name || existingCust.name.startsWith("কাস্টমার #"))) updatePayload.name = trimmedCustomer;
          if (trimmedPhone && !existingCust.phone) updatePayload.phone = trimmedPhone;
          if (trimmedAddress && !existingCust.address) updatePayload.address = trimmedAddress;
          await updateDoc(doc(db, "customers", existingCust.id), cleanFirestoreData(updatePayload));
        } else {
          const newCustProfile: Record<string, any> = {
            name: effectiveCustomerName || `কাস্টমার #${finalDailySerial}`,
            totalPurchases: netPayable,
            totalPaid: finalReceived,
            totalDue: dueAmount,
            totalDiscount: computedDiscountAmount,
            totalPurchasesCount: 1,
            totalDueCount: dueAmount > 0 ? 1 : 0,
            totalPaymentsCount: 0,
            lastTransactionDate: datePart,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          if (trimmedPhone) newCustProfile.phone = trimmedPhone;
          if (trimmedAddress) newCustProfile.address = trimmedAddress;
          const newCustRef = await addDoc(collection(db, "customers"), cleanFirestoreData(newCustProfile));
          assignedCustomerId = newCustRef.id;
        }
      }

      // Map scanned items into SlipItem[] so all legacy reports/ledgers remain 100% compatible
      const mappedSlips: SlipItem[] = scanCartItems.map((item, idx) => ({
        slipNo: idx + 1,
        amount: item.lineTotal,
        notes: `${item.productName} — ${item.formattedMeasure} @ ৳${item.sellingRate}`,
      }));

      const totalCost = round2(scanCartItems.reduce((sum, i) => sum + i.lineCost, 0));
      const totalProfit = round2(netPayable - totalCost);

      const newCounterSale: Record<string, any> = {
        saleId: finalSaleId,
        dailySerial: finalDailySerial,
        dateTime: isoDateTime,
        date: datePart,
        time: timePart,
        saleMode: "barcode_cloth",
        slips: mappedSlips,
        soldItems: scanCartItems,
        totalSlipsAmount: scanCartSubtotal,
        discountType,
        discountPercent: computedDiscountPercent,
        discountAmount: computedDiscountAmount,
        netPayable,
        totalCost,
        totalProfit,
        receivedAmount: finalReceived,
        changeAmount,
        dueAmount,
        isBalanced: finalIsBalanced,
        balanceStatus,
        isFullDue: isFullDueSale,
        paymentMethod,
        createdBy: user.uid,
        createdAt: new Date().toISOString(),
      };

      if (assignedCustomerId) newCounterSale.customerId = assignedCustomerId;
      if (effectiveCustomerName) newCounterSale.customerName = effectiveCustomerName;
      if (trimmedPhone) newCounterSale.customerPhone = trimmedPhone;
      if (trimmedAddress) newCounterSale.customerAddress = trimmedAddress;
      if (trimmedNotes) newCounterSale.notes = trimmedNotes;

      const docRef = await addDoc(collection(db, "counterSales"), cleanFirestoreData(newCounterSale));

      // Deduct inventory stock & write StockLedger entries per sold item
      for (const sold of scanCartItems) {
        if (!sold.productId) continue;
        try {
          const prodRef = doc(db, "products", sold.productId);
          const prodSnap = await getDoc(prodRef);
          if (prodSnap.exists()) {
            const pData = prodSnap.data() as Product;
            const currentStock = Number(pData.stock || 0);
            const newStock = Math.max(0, round2(currentStock - sold.effectiveQty));
            const costUnit = pData.landedCostPrice ?? pData.lastPurchasePrice ?? sold.unitCost ?? 0;
            await updateDoc(prodRef, cleanFirestoreData({
              stock: newStock,
              totalPurchaseValue: round2(newStock * costUnit),
              updatedAt: new Date().toISOString(),
            }));
          }

          await addDoc(collection(db, "stockLedger"), cleanFirestoreData({
            productId: sold.productId,
            productName: sold.productName,
            date: datePart,
            type: "sale",
            refNo: finalSaleId,
            quantity: sold.effectiveQty,
            unit: sold.unit,
            unitPrice: sold.sellingRate,
            totalAmount: sold.lineTotal,
            notes: `POS Scan Sale [${finalSaleId}] (${sold.formattedMeasure}) | খরচ: ৳${sold.lineCost} | লাভ: ৳${sold.lineProfit}`,
            createdAt: new Date().toISOString(),
          }));
        } catch (stockErr) {
          console.warn("Could not deduct stock for sold item:", sold.productName, stockErr);
        }
      }

      // Register received income in general transactions
      if (finalReceived > 0) {
        try {
          const itemsSummary = scanCartItems
            .map(i => `${i.productName} (${i.formattedMeasure} @ ৳${i.sellingRate})`)
            .join(", ");
          const newTx: Record<string, any> = {
            date: isoDateTime,
            type: "income",
            category: "Counter Sale",
            subCategory: finalSaleId,
            amount: finalReceived,
            paymentMethod,
            notes: `POS Barcode Sale [${finalSaleId}] - ${itemsSummary} | প্রদেয়: ৳${netPayable} | লাভ: ৳${totalProfit} | প্রাপ্ত: ৳${finalReceived}`,
            createdBy: user.uid,
          };
          const txDoc = await addDoc(collection(db, "transactions"), cleanFirestoreData(newTx));
          newCounterSale.transactionId = txDoc.id;
          if (isBankPaymentMethod(paymentMethod)) {
            const matchedBank = banks.find(b => matchesBankName(paymentMethod, b.name));
            if (matchedBank?.id) {
              await updateDoc(doc(db, "banks", matchedBank.id), {
                balance: increment(finalReceived),
                lastUpdated: isoDateTime
              });
            }
          }
          try {
            await updateDoc(doc(db, "counterSales", docRef.id), { transactionId: txDoc.id });
          } catch {
            // ignore
          }
        } catch (txErr) {
          console.warn("Could not log matching transaction record:", txErr);
        }
      }

      try {
        saveCounterSaleToSupabase(newCounterSale as unknown as CounterSale).catch(sbErr => {
          console.warn("Could not save sale to Supabase (non-fatal):", sbErr);
        });
      } catch {
        // ignore
      }

      setLastSavedSale({ id: docRef.id, ...newCounterSale } as CounterSale);
      setSaveSuccess(true);
      resetForm();

      logUserActivity({
        userId: user.uid,
        userName: user.displayName || user.email?.split("@")[0] || "User",
        userEmail: user.email || "",
        userRole: role,
        menuId: "counterSale",
        menuLabel: "কাউন্টার সেল (বারকোড ও গজ/গিরা)",
        action: "create",
        title: `বারকোড/গজ সেল সম্পন্ন (${finalSaleId})`,
        note: `রসিদ #${finalSaleId} | আইটেম: ${scanCartItems.length}টি | প্রদেয়: ৳${netPayable} | লাভ: ৳${totalProfit} | প্রাপ্ত: ৳${finalReceived} | বাকি: ৳${dueAmount}`,
      });

      setTimeout(() => {
        setSaveSuccess(false);
      }, 4000);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, "counterSales");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Thermal Slip Printing Handler (Company Pad Branded + iframe fallback)
  const handlePrintSlip = async (sale: CounterSale) => {
    const { headerHtml, footerHtml } = await buildPrintableCompanyBannerHtml(fullCompanyInfo, {
      compact: true,
      docBadge: `কাউন্টার সেল ভাউচার (${sale.saleId})`,
      accentColor: "#0f172a"
    });

    const hasSoldItems = Array.isArray(sale.soldItems) && sale.soldItems.length > 0;
    const slipsRows = hasSoldItems
      ? sale.soldItems!.map((item, idx) => `
        <div style="padding: 5px 0; border-bottom: 1px dashed #e2e8f0; font-size: 12px;">
          <div style="display:flex; justify-content:space-between; font-weight:700;">
            <span>${idx + 1}. ${escapePdfHtml(item.productName)}</span>
            <span style="font-family: 'JetBrains Mono', monospace;">৳ ${item.lineTotal.toLocaleString()}</span>
          </div>
          <div style="font-size:10.5px; color:#475569; margin-top:2px;">
            ${escapePdfHtml(item.formattedMeasure)} × ৳${item.sellingRate.toLocaleString()}/${escapePdfHtml(getUnitLabelBn(item.unit))}${item.barcode ? ` • [${escapePdfHtml(item.barcode)}]` : ""}
          </div>
        </div>
      `).join("")
      : sale.slips.map((s, idx) => `
      <div style="display: flex; justify-content: space-between; padding: 4px 0; border-bottom: 1px dashed #e2e8f0; font-size: 13px;">
        <span>স্লিপ #${escapePdfHtml(s.slipNo || idx + 1)}${s.notes ? ` (${escapePdfHtml(s.notes)})` : ""}</span>
        <span style="font-weight: bold; font-family: 'JetBrains Mono', monospace;">৳ ${s.amount.toLocaleString()}</span>
      </div>
    `).join("");

    const isFullDueSlip = sale.isFullDue || (sale.receivedAmount === 0 && sale.dueAmount > 0);
    const statusBadge = isFullDueSlip
      ? `<div style="text-align: center; margin-top: 10px; padding: 8px 6px; background-color: #fffbeb; color: #b45309; font-weight: 900; border-radius: 6px; border: 2px solid #f59e0b; font-size: 13px;">
          ⚠️ সম্পূর্ণ বাকিতে বিক্রয় (100% FULL DUE SALE)<br/>
          <span style="font-size: 11px; font-weight: bold;">বকেয়া প্রদেয়: ৳ ${sale.dueAmount.toLocaleString()}</span>
         </div>`
      : sale.isBalanced 
      ? `<div style="text-align: center; margin-top: 10px; padding: 6px; background-color: #ecfdf5; color: #047857; font-weight: bold; border-radius: 6px; border: 1px solid #a7f3d0; font-size: 13px;">
          ✓ হিসাব সমান সমান (PAID IN FULL)
         </div>`
      : sale.dueAmount > 0 
      ? `<div style="text-align: center; margin-top: 10px; padding: 6px; background-color: #fffbeb; color: #b45309; font-weight: bold; border-radius: 6px; border: 1px solid #fde68a; font-size: 13px;">
          বাকি / শর্ট: ৳ ${sale.dueAmount.toLocaleString()}
         </div>`
      : `<div style="text-align: center; margin-top: 10px; padding: 6px; background-color: #eff6ff; color: #1d4ed8; font-weight: bold; border-radius: 6px; border: 1px solid #bfdbfe; font-size: 13px;">
          ফেরত প্রদান: ৳ ${sale.changeAmount.toLocaleString()}
         </div>`;

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Receipt - ${escapePdfHtml(sale.saleId)}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;600;700;800&family=JetBrains+Mono:wght@400;700&display=swap');
            @page { margin: 8mm; }
            body { 
              font-family: 'Hind Siliguri', sans-serif; 
              max-width: 400px; 
              margin: 0 auto; 
              padding: 14px; 
              color: #0f172a;
              background: #ffffff;
            }
            .bold { font-weight: bold; }
            .info-block { font-size: 11px; margin-bottom: 10px; padding: 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; }
            .info-row { display: flex; justify-content: space-between; gap: 8px; margin: 2px 0; }
            .total-row { display: flex; justify-content: space-between; font-size: 15px; font-weight: 800; padding: 6px 0; border-top: 1px solid #000; border-bottom: 1px solid #000; margin-top: 6px; }
          </style>
        </head>
        <body>
          ${headerHtml}

          <div class="info-block">
            <div class="info-row">
              <span>স্লিপ কাস্টমার আইডি:</span>
              <span class="bold" style="font-family: 'JetBrains Mono', monospace;">${escapePdfHtml(sale.saleId)} ${sale.dailySerial ? `(নং #${sale.dailySerial})` : ''}</span>
            </div>
            <div class="info-row">
              <span>তারিখ ও সময়:</span>
              <span>${escapePdfHtml(sale.date)} ${escapePdfHtml(sale.time || '')}</span>
            </div>
            ${sale.customerName ? `
            <div class="info-row">
              <span>কাস্টমার নাম:</span>
              <span class="bold">${escapePdfHtml(sale.customerName)}</span>
            </div>` : ''}
            ${sale.customerPhone ? `
            <div class="info-row">
              <span>মোবাইল নং:</span>
              <span class="bold" style="font-family: 'JetBrains Mono', monospace;">${escapePdfHtml(sale.customerPhone)}</span>
            </div>` : ''}
            ${sale.customerAddress ? `
            <div class="info-row">
              <span>ঠিকানা:</span>
              <span>${escapePdfHtml(sale.customerAddress)}</span>
            </div>` : ''}
            <div class="info-row">
              <span>পেমেন্ট মোড:</span>
              <span class="bold">${escapePdfHtml(sale.paymentMethod)}</span>
            </div>
          </div>

          <div style="margin-bottom: 6px;">
            <div style="font-size: 11px; font-weight: bold; color: #475569; text-transform: uppercase; margin-bottom: 4px;">স্লিপের হিসাব বিবরণী:</div>
            ${slipsRows}
          </div>

          <div class="total-row">
            <span>সর্বমোট স্লিপ:</span>
            <span>৳ ${sale.totalSlipsAmount.toLocaleString()}</span>
          </div>

          ${(sale.discountAmount && sale.discountAmount > 0) ? `
          <div style="display: flex; justify-content: space-between; font-size: 12px; margin-top: 4px; color: #b91c1c;">
            <span>ডিসকাউন্ট / ছাড় ${sale.discountPercent ? `(${sale.discountPercent}%)` : ''}:</span>
            <span style="font-family: 'JetBrains Mono', monospace; font-weight: bold;">- ৳ ${sale.discountAmount.toLocaleString()}</span>
          </div>
          <div style="display: flex; justify-content: space-between; font-size: 13px; font-weight: bold; margin-top: 4px; border-top: 1px dashed #cbd5e1; padding-top: 4px;">
            <span>মোট প্রদেয় বিল:</span>
            <span style="font-family: 'JetBrains Mono', monospace;">৳ ${(sale.netPayable ?? (sale.totalSlipsAmount - sale.discountAmount)).toLocaleString()}</span>
          </div>` : ''}

          <div style="display: flex; justify-content: space-between; font-size: 12px; margin-top: 6px;">
            <span>প্রাপ্ত টাকা:</span>
            <span style="font-family: 'JetBrains Mono', monospace; font-weight: bold;">৳ ${sale.receivedAmount.toLocaleString()}</span>
          </div>

          ${statusBadge}

          <div style="display:flex;justify-content:space-between;margin-top:26px;font-size:10px;text-align:center;">
            <div><div style="border-top:1px dashed #94a3b8;width:110px;margin-bottom:3px;"></div><span>ক্রেতার স্বাক্ষর</span></div>
            <div><div style="border-top:1px dashed #94a3b8;width:110px;margin-bottom:3px;"></div><span>বিক্রেতার স্বাক্ষর</span></div>
          </div>

          ${footerHtml}

          <script>
            window.onload = function() {
              window.print();
            };
          </script>
        </body>
      </html>
    `;
    await printHtmlWithCompanyPad(html, `Receipt - ${sale.saleId}`);
  };

  // Collect Payment for Customer Due ("কাস্টমার অনুযায়ী বাকি আদায় ও জমা")
  const handleCollectCustomerPayment = async () => {
    if (!paymentCustomer || !paymentCustomer.id) return;
    const amountNum = parseFloat(collectionAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      alert("অনুগ্রহ করে সঠিক টাকার পরিমাণ লিখুন।");
      return;
    }

    setIsSubmitting(true);
    try {
      const now = new Date();
      const isoDate = now.toISOString();
      const dateStr = format(now, "yyyy-MM-dd");
      const timeStr = format(now, "hh:mm:ss a");

      // Generate sequential collection receipt number e.g. CR-261003-01
      const yy = format(now, "yy");
      const mm = format(now, "MM");
      const dd = format(now, "dd");
      const dateCode = `${yy}${mm}${dd}`;
      const dayPayments = customerPaymentsList.filter(p => p.date === dateStr);
      const receiptSeq = String(dayPayments.length + 1).padStart(2, "0");
      const receiptNo = `CR-${dateCode}-${receiptSeq}`;

      const previousDue = paymentCustomer.totalDue || 0;
      const newTotalPaid = (paymentCustomer.totalPaid || 0) + amountNum;
      const newTotalDue = Math.max(0, previousDue - amountNum);
      const newPaymentsCount = (paymentCustomer.totalPaymentsCount || 0) + 1;

      // 1. Create customerPayments record
      const paymentRecord: Record<string, any> = {
        receiptNo: receiptNo,
        customerId: paymentCustomer.id,
        customerName: paymentCustomer.name,
        customerPhone: paymentCustomer.phone || "",
        customerAddress: paymentCustomer.address || "",
        date: dateStr,
        time: timeStr,
        amount: amountNum,
        previousDue: previousDue,
        remainingDue: newTotalDue,
        paymentMethod: collectionMethod,
        receivedBy: user.uid,
        createdAt: isoDate
      };
      if (collectionNotes.trim()) paymentRecord.notes = collectionNotes.trim();

      const payDocRef = await addDoc(collection(db, "customerPayments"), cleanFirestoreData(paymentRecord));

      // 2. Update customer profile
      await updateDoc(doc(db, "customers", paymentCustomer.id), cleanFirestoreData({
        totalPaid: newTotalPaid,
        totalDue: newTotalDue,
        totalPaymentsCount: newPaymentsCount,
        lastTransactionDate: dateStr,
        updatedAt: isoDate
      }));

      // 3. Log transaction as income
      try {
        const txDoc = await addDoc(collection(db, "transactions"), cleanFirestoreData({
          date: isoDate,
          type: "income",
          category: "Due Collection",
          subCategory: paymentCustomer.name,
          amount: amountNum,
          paymentMethod: collectionMethod,
          notes: `Customer Due Collection [${receiptNo}]: ${paymentCustomer.name} (${paymentCustomer.phone || 'No phone'}) - আদায়: ৳${amountNum} | অবশিষ্ট বাকি: ৳${newTotalDue}`,
          createdBy: user.uid
        }));
        await updateDoc(doc(db, "customerPayments", payDocRef.id), { transactionId: txDoc.id });
        if (isBankPaymentMethod(collectionMethod)) {
          const matchedBank = banks.find(b => matchesBankName(collectionMethod, b.name));
          if (matchedBank?.id) {
            await updateDoc(doc(db, "banks", matchedBank.id), {
              balance: increment(amountNum),
              lastUpdated: isoDate
            });
          }
        }
      } catch (txErr) {
        console.warn("Failed to create transaction for payment collection:", txErr);
      }

      const fullPayment = { id: payDocRef.id, ...paymentRecord } as CustomerPayment;

      if (selectedCustomerForView && selectedCustomerForView.id === paymentCustomer.id) {
        setSelectedCustomerForView({
          ...selectedCustomerForView,
          totalPaid: newTotalPaid,
          totalDue: newTotalDue,
          totalPaymentsCount: newPaymentsCount,
          lastTransactionDate: dateStr,
          updatedAt: isoDate
        });
      }

      setIsCollectingPayment(false);
      setPaymentCustomer(null);
      setCollectionAmount("");
      setCollectionNotes("");

      // Log notification for Super Admin
      logUserActivity({
        userId: user.uid,
        userName: user.displayName || user.email?.split("@")[0] || "User",
        userEmail: user.email || "",
        userRole: role,
        menuId: "customerLedger",
        menuLabel: "কাস্টমার লেজার (বকেয়া আদায়)",
        action: "create",
        title: `কাস্টমার বকেয়া টাকা আদায় (${paymentCustomer.name} - ৳${amountNum})`,
        note: `রসিদ #${receiptNo} | ক্রেতা: ${paymentCustomer.name} | আদায়কৃত টাকা: ৳${amountNum} | মাধ্যম: ${collectionMethod} | পূর্বের বাকি: ৳${previousDue} | অবশিষ্ট বাকি: ৳${newTotalDue}`
      });

      // Open the Collection Receipt Voucher Modal immediately
      setLastCollectionPayment(fullPayment);
      setShowCollectionReceiptModal(true);

    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, "customerPayments");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Print Single Collection Money Receipt ("কালেকশন রিসিট প্রিন্ট")
  const handlePrintCollectionReceipt = async (payment: CustomerPayment) => {
    const dateFormatted = payment.date;
    const timeFormatted = payment.time || "";
    const { headerHtml, footerHtml } = await buildPrintableCompanyBannerHtml(fullCompanyInfo, {
      compact: true,
      docBadge: "কালেকশন / মানি রিসিট (COLLECTION RECEIPT)",
      accentColor: "#059669"
    });

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Collection Receipt - ${escapePdfHtml(payment.receiptNo || 'CR')}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;600;700;800&family=JetBrains+Mono:wght@400;700&display=swap');
            @page { margin: 8mm; }
            body { 
              font-family: 'Hind Siliguri', sans-serif; 
              max-width: 400px; 
              margin: 0 auto; 
              padding: 14px; 
              color: #0f172a;
              background: #ffffff;
            }
            .bold { font-weight: bold; }
            .font-mono { font-family: 'JetBrains Mono', monospace; }
            .info-block { font-size: 11px; margin-bottom: 10px; padding: 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; }
            .info-row { display: flex; justify-content: space-between; gap: 8px; margin: 3px 0; }
            .amount-box { margin: 8px 0; padding: 10px; border: 2px solid #047857; background: #ecfdf5; border-radius: 6px; text-align: center; }
            .amount-val { font-size: 19px; font-weight: 900; font-family: 'JetBrains Mono', monospace; color: #047857; }
            .sign-row { display: flex; justify-content: space-between; margin-top: 28px; font-size: 9.5px; }
            .sign-line { border-top: 1px dashed #64748b; width: 120px; text-align: center; padding-top: 3px; }
          </style>
        </head>
        <body>
          ${headerHtml}

          <div class="info-block">
            <div class="info-row">
              <span>রিসিট নং:</span>
              <span class="bold font-mono">${escapePdfHtml(payment.receiptNo || 'CR-' + payment.date.replace(/-/g, ''))}</span>
            </div>
            <div class="info-row">
              <span>তারিখ ও সময়:</span>
              <span>${escapePdfHtml(dateFormatted)} ${escapePdfHtml(timeFormatted)}</span>
            </div>
            <div class="info-row">
              <span>কাস্টমার নাম:</span>
              <span class="bold">${escapePdfHtml(payment.customerName)}</span>
            </div>
            ${payment.customerPhone ? `
            <div class="info-row">
              <span>মোবাইল নং:</span>
              <span class="bold font-mono">${escapePdfHtml(payment.customerPhone)}</span>
            </div>` : ''}
            ${payment.customerAddress ? `
            <div class="info-row">
              <span>ঠিকানা:</span>
              <span>${escapePdfHtml(payment.customerAddress)}</span>
            </div>` : ''}
            <div class="info-row">
              <span>পেমেন্ট মাধ্যম:</span>
              <span class="bold">${escapePdfHtml(payment.paymentMethod)}</span>
            </div>
            ${payment.notes ? `
            <div class="info-row">
              <span>মন্তব্য:</span>
              <span>${escapePdfHtml(payment.notes)}</span>
            </div>` : ''}
          </div>

          <div class="amount-box">
            <div style="font-size: 10px; color: #065f46; font-weight: bold; text-transform: uppercase;">আদায়কৃত মোট টাকা (Received Amount)</div>
            <div class="amount-val">৳ ${payment.amount.toLocaleString()}</div>
          </div>

          <div style="font-size: 11px; margin-top: 6px;">
            ${payment.previousDue !== undefined ? `
            <div class="info-row">
              <span style="color: #64748b;">পূর্বের মোট বাকি:</span>
              <span class="bold font-mono">৳ ${payment.previousDue.toLocaleString()}</span>
            </div>` : ''}
            <div class="info-row" style="color: #047857; font-weight: bold;">
              <span>জমা/পরিশোধ:</span>
              <span class="font-mono">- ৳ ${payment.amount.toLocaleString()}</span>
            </div>
            ${payment.remainingDue !== undefined ? `
            <div class="info-row" style="border-top: 1px dashed #cbd5e1; padding-top: 3px; font-weight: 800; color: ${payment.remainingDue > 0 ? '#b45309' : '#047857'};">
              <span>বর্তমান অবশিষ্ট বাকি:</span>
              <span class="font-mono">৳ ${payment.remainingDue.toLocaleString()}</span>
            </div>` : ''}
          </div>

          <div class="sign-row">
            <div class="sign-line">গ্রাহকের স্বাক্ষর</div>
            <div class="sign-line">আদায়কারীর স্বাক্ষর</div>
          </div>

          ${footerHtml}

          <script>
            window.onload = function() {
              window.print();
            };
          </script>
        </body>
      </html>
    `;
    await printHtmlWithCompanyPad(html, `Collection Receipt - ${payment.receiptNo || 'CR'}`);
  };

  // Download Single Collection Money Receipt PDF
  const handleDownloadCollectionReceiptPdf = async (payment: CustomerPayment) => {
    setIsExportingPdf(true);
    try {
      const receiptNo = payment.receiptNo || "CR-" + payment.date.replace(/-/g, "");
      const html = `
        <div style="max-width: 560px; margin: 0 auto;">
          <div class="pdf-keep-together" style="background-color: rgba(236, 253, 245, 0.92); border: 2px solid #059669; border-radius: 10px; padding: 14px; text-align: center; margin-bottom: 14px;">
            <div style="font-size: 10px; font-weight: 800; color: #065f46; text-transform: uppercase;">আদায়কৃত মোট টাকা (Collected Amount)</div>
            <div class="font-mono" style="font-size: 26px; font-weight: 900; color: #047857; margin-top: 3px;">
              ৳ ${payment.amount.toLocaleString()}
            </div>
            ${payment.notes ? `<div style="margin-top: 6px; font-size: 10.5px; color: #334155;"><strong>মন্তব্য:</strong> ${escapePdfHtml(payment.notes)}</div>` : ""}
          </div>

          <div class="pdf-keep-together" style="font-size: 11.5px; padding: 12px 14px; background: rgba(248, 250, 252, 0.92); border: 1px solid #cbd5e1; border-radius: 8px; margin-bottom: 24px;">
            ${payment.previousDue !== undefined ? `
            <div style="display: flex; justify-content: space-between; margin-bottom: 5px;">
              <span style="color: #64748b; font-weight: 600;">পূর্বের মোট বাকি:</span>
              <span class="font-mono" style="font-weight: 700;">৳ ${payment.previousDue.toLocaleString()}</span>
            </div>` : ""}
            <div style="display: flex; justify-content: space-between; margin-bottom: 5px; color: #047857; font-weight: 700;">
              <span>জমা প্রদান:</span>
              <span class="font-mono">- ৳ ${payment.amount.toLocaleString()}</span>
            </div>
            ${payment.remainingDue !== undefined ? `
            <div style="display: flex; justify-content: space-between; border-top: 1px dashed #cbd5e1; padding-top: 6px; margin-top: 4px; font-weight: 900; color: ${payment.remainingDue > 0 ? "#b45309" : "#047857"}; font-size: 13px;">
              <span>বর্তমান অবশিষ্ট বাকি:</span>
              <span class="font-mono">৳ ${payment.remainingDue.toLocaleString()}</span>
            </div>` : ""}
          </div>

          <div class="pdf-keep-together" style="display: flex; justify-content: space-between; margin-top: 36px; padding: 0 12px; font-size: 10px;">
            <div style="text-align: center;">
              <div style="border-top: 1px dashed #64748b; width: 135px; margin-bottom: 4px;"></div>
              <span style="font-weight: 700; color: #475569;">গ্রাহকের স্বাক্ষর</span>
            </div>
            <div style="text-align: center;">
              <div style="border-top: 1px dashed #64748b; width: 135px; margin-bottom: 4px;"></div>
              <span style="font-weight: 700; color: #475569;">আদায়কারীর স্বাক্ষর</span>
            </div>
          </div>
        </div>
      `;
      await exportHtmlToPdf(html, `Collection_Receipt_${payment.receiptNo || payment.customerName}`, {
        company: fullCompanyInfo,
        padHeader: {
          docType: "COLLECTION RECEIPT",
          title: "বাকি আদায়ের মানি রিসিট",
          subtitle: `রিসিট নং: ${receiptNo}`,
          accentColor: "#059669",
          metaRight: [
            { label: "রিসিট নং", value: receiptNo },
            { label: "তারিখ ও সময়", value: `${payment.date} ${payment.time || ""}`.trim() },
            { label: "মাধ্যম", value: payment.paymentMethod || "Cash" },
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
            { label: "আদায়কৃত টাকা", value: `৳${payment.amount.toLocaleString()}`, highlight: "green", mono: true },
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
      console.error("Failed to export collection receipt PDF:", err);
      alert("রিসিট পিডিএফ তৈরি করতে সমস্যা হয়েছে।");
    } finally {
      setIsExportingPdf(false);
    }
  };

  // Delete Customer Payment Record
  const handleDeleteCustomerPayment = async (payment: CustomerPayment) => {
    if (!isSuperAdmin || !payment || !payment.id) return;
    const confirmDelete = window.confirm(`আপনি কি নিশ্চিত যে ৳${payment.amount.toLocaleString()} এর বাকি আদায় হিসাবটি মুছে ফেলতে চান? এটি মুছে দিলে কাস্টমারের বকেয়া পুনরায় বৃদ্ধি পাবে।`);
    if (!confirmDelete) return;

    try {
      await deleteDoc(doc(db, "customerPayments", payment.id));
      if (payment.transactionId) {
        try {
          await deleteDoc(doc(db, "transactions", payment.transactionId));
        } catch (e) {
          console.warn("Could not delete matching transaction:", e);
        }
      }

      // Revert customer totals
      if (payment.customerId) {
        const custRef = doc(db, "customers", payment.customerId);
        const custSnap = await getDoc(custRef);
        if (custSnap.exists()) {
          const cData = custSnap.data();
          const newTotalPaid = Math.max(0, (cData.totalPaid || 0) - payment.amount);
          const newTotalDue = (cData.totalDue || 0) + payment.amount;
          const newPaymentsCount = Math.max(0, (cData.totalPaymentsCount || 1) - 1);
          await updateDoc(custRef, cleanFirestoreData({
            totalPaid: newTotalPaid,
            totalDue: newTotalDue,
            totalPaymentsCount: newPaymentsCount,
            updatedAt: new Date().toISOString()
          }));
        }
      }
      alert("বাকি আদায় রেকর্ড মুছে ফেলা হয়েছে এবং কাস্টমার বকেয়া পুনর্বহাল করা হয়েছে।");
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `customerPayments/${payment.id}`);
    }
  };

  // Add New Customer Profile Manually ("+ নতুন কাস্টমার প্রোফাইল যোগ করুন")
  const handleCreateNewCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustName.trim()) {
      alert("অনুগ্রহ করে কাস্টমার নাম লিখুন।");
      return;
    }
    const openingDueNum = parseFloat(newCustOpeningDue) || 0;
    try {
      const now = new Date();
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

      await addDoc(collection(db, "customers"), cleanFirestoreData(newCust));
      setIsAddingCustomerModal(false);
      setNewCustName("");
      setNewCustPhone("");
      setNewCustAddress("");
      setNewCustOpeningDue("");
      alert("নতুন কাস্টমার প্রোফাইল সফলভাবে তৈরি হয়েছে!");
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, "customers");
    }
  };

  // Quick Start New Purchase for Due Customer ("+ নতুন ক্রয়")
  const handleStartNewPurchaseForCustomer = (cust: CustomerProfile) => {
    setCustomerName(cust.name);
    setCustomerPhone(cust.phone || "");
    setCustomerAddress(cust.address || "");
    setSelectedCustomerId(cust.id || "");
    setSelectedCustomerForView(null);
    setActiveTab("entry");
  };

  // Print Complete Customer Due Ledger / Statement (Company Pad Branded)
  const handlePrintCustomerLedger = async (cust: CustomerProfile) => {
    const custSales = counterSalesList.filter(s => 
      (s.customerId && s.customerId === cust.id) ||
      (cust.phone && s.customerPhone && s.customerPhone.trim() === cust.phone.trim()) ||
      (s.customerName && s.customerName.trim().toLowerCase() === cust.name.trim().toLowerCase())
    );

    const custPayments = customerPaymentsList.filter(p => 
      p.customerId === cust.id ||
      (cust.phone && p.customerPhone && p.customerPhone.trim() === cust.phone.trim())
    );

    const { headerHtml, footerHtml } = await buildPrintableCompanyBannerHtml(fullCompanyInfo, {
      docBadge: "CUSTOMER LEDGER",
      subtitle: `গ্রাহক: ${cust.name} • তারিখ: ${format(new Date(), "yyyy-MM-dd")}`,
      accentColor: "#0284c7"
    });

    const salesRowsHtml = custSales.length === 0
      ? `<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:12px;">কোন কেনাবেচার রেকর্ড পাওয়া যায়নি</td></tr>`
      : custSales.map((s, idx) => {
          const payable = s.netPayable ?? (s.totalSlipsAmount - (s.discountAmount || 0));
          return `
            <tr style="border-bottom:1px solid #e2e8f0;font-size:11px;">
              <td style="padding:6px;text-align:center;">${idx + 1}</td>
              <td style="padding:6px;">${escapePdfHtml(s.date)}</td>
              <td style="padding:6px;font-family:'JetBrains Mono',monospace;font-weight:bold;">${escapePdfHtml(s.saleId)}</td>
              <td style="padding:6px;text-align:right;font-family:'JetBrains Mono',monospace;">৳${s.totalSlipsAmount.toLocaleString()}</td>
              <td style="padding:6px;text-align:right;font-family:'JetBrains Mono',monospace;font-weight:bold;">৳${payable.toLocaleString()}</td>
              <td style="padding:6px;text-align:right;font-family:'JetBrains Mono',monospace;color:#047857;">৳${s.receivedAmount.toLocaleString()}</td>
              <td style="padding:6px;text-align:right;font-family:'JetBrains Mono',monospace;font-weight:bold;color:${s.dueAmount > 0 ? '#b45309' : '#047857'};">${s.dueAmount > 0 ? `৳${s.dueAmount.toLocaleString()}` : 'পরিশোধিত ✓'}</td>
            </tr>
          `;
        }).join("");

    const paymentsRowsHtml = custPayments.length === 0
      ? `<tr><td colspan="4" style="text-align:center;color:#94a3b8;padding:12px;">কোন বাকি আদায় রেকর্ড পাওয়া যায়নি</td></tr>`
      : custPayments.map((p, idx) => `
          <tr style="border-bottom:1px solid #e2e8f0;font-size:11px;">
            <td style="padding:6px;text-align:center;">${idx + 1}</td>
            <td style="padding:6px;">${escapePdfHtml(p.date)}</td>
            <td style="padding:6px;text-align:right;font-family:'JetBrains Mono',monospace;font-weight:bold;color:#047857;">৳${p.amount.toLocaleString()}</td>
            <td style="padding:6px;">${escapePdfHtml(p.paymentMethod || 'Cash')} ${p.notes ? `• ${escapePdfHtml(p.notes)}` : ''}</td>
          </tr>
        `).join("");

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Customer Ledger - ${escapePdfHtml(cust.name)}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;600;700;800&family=JetBrains+Mono:wght@400;700&display=swap');
            @page { margin: 12mm; }
            body { font-family: 'Hind Siliguri', sans-serif; margin: 0 auto; max-width: 820px; padding: 16px; color: #0f172a; background: #ffffff; font-size: 12px; }
            table { width: 100%; border-collapse: collapse; margin-top: 6px; margin-bottom: 16px; }
            th { background: #0f172a; color: #ffffff; padding: 7px 6px; font-size: 10.5px; text-align: left; }
          </style>
        </head>
        <body>
          ${headerHtml}
          <div style="border:1px solid #bae6fd;background:#f0f9ff;border-radius:8px;padding:10px 14px;margin-bottom:12px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:11.5px;">
            <div><strong>গ্রাহকের নাম:</strong> ${escapePdfHtml(cust.name)}</div>
            <div><strong>মোবাইল:</strong> ${escapePdfHtml(cust.phone || "দেওয়া হয়নি")}</div>
            <div><strong>ঠিকানা:</strong> ${escapePdfHtml(cust.address || "দেওয়া হয়নি")}</div>
          </div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:14px;">
            <div style="border:1px solid #cbd5e1;border-radius:8px;padding:8px;text-align:center;background:#f8fafc;"><div style="font-size:10px;color:#64748b;font-weight:700;">মোট কেনাকাটা</div><div style="font-size:14px;font-weight:900;font-family:'JetBrains Mono',monospace;">৳${cust.totalPurchases.toLocaleString()}</div></div>
            <div style="border:1px solid #fecdd3;border-radius:8px;padding:8px;text-align:center;background:#fff1f2;"><div style="font-size:10px;color:#9f1239;font-weight:700;">মোট ছাড়</div><div style="font-size:14px;font-weight:900;color:#b91c1c;font-family:'JetBrains Mono',monospace;">৳${(cust.totalDiscount || 0).toLocaleString()}</div></div>
            <div style="border:1px solid #a7f3d0;border-radius:8px;padding:8px;text-align:center;background:#ecfdf5;"><div style="font-size:10px;color:#065f46;font-weight:700;">মোট পরিশোধ</div><div style="font-size:14px;font-weight:900;color:#047857;font-family:'JetBrains Mono',monospace;">৳${cust.totalPaid.toLocaleString()}</div></div>
            <div style="border:1px solid #fde68a;border-radius:8px;padding:8px;text-align:center;background:#fffbeb;"><div style="font-size:10px;color:#92400e;font-weight:800;">অবশিষ্ট বাকি</div><div style="font-size:15px;font-weight:900;color:#b45309;font-family:'JetBrains Mono',monospace;">৳${cust.totalDue.toLocaleString()}</div></div>
          </div>
          <h4 style="margin:0 0 4px;font-size:12px;">১. কেনাবেচার বিবরণ (${custSales.length} টি)</h4>
          <table>
            <thead><tr><th style="text-align:center;">#</th><th>তারিখ</th><th>সেল আইডি</th><th style="text-align:right;">মোট স্লিপ</th><th style="text-align:right;">প্রদেয়</th><th style="text-align:right;">পরিশোধ</th><th style="text-align:right;">বাকি</th></tr></thead>
            <tbody>${salesRowsHtml}</tbody>
          </table>
          <h4 style="margin:0 0 4px;font-size:12px;">২. বাকি আদায়ের ইতিহাস (${custPayments.length} টি)</h4>
          <table>
            <thead><tr><th style="text-align:center;">#</th><th>তারিখ</th><th style="text-align:right;">আদায়কৃত টাকা</th><th>মাধ্যম ও মন্তব্য</th></tr></thead>
            <tbody>${paymentsRowsHtml}</tbody>
          </table>
          <div style="display:flex;justify-content:space-between;margin-top:36px;padding:0 16px;font-size:10.5px;">
            <div style="text-align:center;"><div style="border-top:1px dashed #64748b;width:150px;margin-bottom:4px;"></div><strong>গ্রাহকের স্বাক্ষর</strong></div>
            <div style="text-align:center;"><div style="border-top:1px dashed #64748b;width:150px;margin-bottom:4px;"></div><strong>ম্যানেজার / ক্যাশিয়ার</strong></div>
          </div>
          ${footerHtml}
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>
    `;
    await printHtmlWithCompanyPad(html, `Customer Ledger - ${cust.name}`);
  };

  // Download Complete Customer Due Ledger / Statement PDF
  const handleDownloadCustomerLedgerPdf = async (cust: CustomerProfile) => {
    setIsExportingPdf(true);
    try {
      const custSales = counterSalesList.filter(s => 
        (s.customerId && s.customerId === cust.id) ||
        (cust.phone && s.customerPhone && s.customerPhone.trim() === cust.phone.trim()) ||
        (s.customerName && s.customerName.trim().toLowerCase() === cust.name.trim().toLowerCase())
      );

      const custPayments = customerPaymentsList.filter(p => 
        p.customerId === cust.id ||
        (cust.phone && p.customerPhone && p.customerPhone.trim() === cust.phone.trim())
      );

      const salesRowsHtml = custSales.length === 0 
        ? `<tr><td colspan="9" style="text-align: center; color: #64748b; padding: 12px;">কোন কেনাবেচার রেকর্ড পাওয়া যায়নি</td></tr>`
        : custSales.map((s, idx) => {
            const slipsDesc = s.slips.map(sl => `#${sl.slipNo}: ৳${sl.amount}`).join(", ");
            const discText = (s.discountAmount && s.discountAmount > 0) 
              ? `৳${s.discountAmount} ${s.discountPercent ? `(${s.discountPercent}%)` : ''}` 
              : "-";
            const payable = s.netPayable ?? (s.totalSlipsAmount - (s.discountAmount || 0));
            return `
              <tr>
                <td class="font-mono" style="text-align: center;">${idx + 1}</td>
                <td>${escapePdfHtml(s.date)} ${escapePdfHtml(s.time || '')}</td>
                <td class="font-mono" style="font-weight: bold;">${escapePdfHtml(s.saleId)}</td>
                <td style="font-size: 9.5px;">${escapePdfHtml(slipsDesc)}</td>
                <td class="font-mono" style="text-align: right;">৳${s.totalSlipsAmount.toLocaleString()}</td>
                <td class="font-mono" style="text-align: right; color: #b91c1c;">${escapePdfHtml(discText)}</td>
                <td class="font-mono" style="text-align: right; font-weight: bold;">৳${payable.toLocaleString()}</td>
                <td class="font-mono" style="text-align: right; color: #047857;">৳${s.receivedAmount.toLocaleString()}</td>
                <td class="font-mono" style="text-align: right; font-weight: bold; color: ${s.dueAmount > 0 ? '#b45309' : '#047857'};">
                  ${s.dueAmount > 0 ? `৳${s.dueAmount.toLocaleString()}` : 'পরিশোধিত ✓'}
                </td>
              </tr>
            `;
          }).join("");

      const paymentsRowsHtml = custPayments.length === 0
        ? `<tr><td colspan="5" style="text-align: center; color: #64748b; padding: 12px;">কোন বাকি আদায় রেকর্ড পাওয়া যায়নি</td></tr>`
        : custPayments.map((p, idx) => `
            <tr>
              <td class="font-mono" style="text-align: center;">${idx + 1}</td>
              <td>${escapePdfHtml(p.date)}</td>
              <td class="font-mono" style="text-align: right; font-weight: bold; color: #047857;">৳${p.amount.toLocaleString()}</td>
              <td>${escapePdfHtml(p.paymentMethod || 'Cash')}</td>
              <td>${escapePdfHtml(p.notes || '-')}</td>
            </tr>
          `).join("");

      const html = `
        <div>
          <!-- KPI Strip -->
          <div class="pdf-keep-together" style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 16px;">
            <div style="border: 1px solid #cbd5e1; border-top: 3px solid #0f172a; border-radius: 8px; padding: 8px; background: rgba(248, 250, 252, 0.9); text-align: center;">
              <div style="font-size: 9.5px; color: #64748b; font-weight: bold;">মোট কেনাকাটা</div>
              <div class="font-mono" style="font-size: 14px; font-weight: 800; color: #0f172a;">৳${cust.totalPurchases.toLocaleString()}</div>
            </div>
            <div style="border: 1px solid #fecdd3; border-top: 3px solid #e11d48; border-radius: 8px; padding: 8px; background: rgba(255, 241, 242, 0.9); text-align: center;">
              <div style="font-size: 9.5px; color: #9f1239; font-weight: bold;">মোট ডিসকাউন্ট</div>
              <div class="font-mono" style="font-size: 14px; font-weight: 800; color: #b91c1c;">৳${(cust.totalDiscount || 0).toLocaleString()}</div>
            </div>
            <div style="border: 1px solid #a7f3d0; border-top: 3px solid #059669; border-radius: 8px; padding: 8px; background: rgba(236, 253, 245, 0.9); text-align: center;">
              <div style="font-size: 9.5px; color: #065f46; font-weight: bold;">মোট পরিশোধ</div>
              <div class="font-mono" style="font-size: 14px; font-weight: 800; color: #047857;">৳${cust.totalPaid.toLocaleString()}</div>
            </div>
            <div style="border: 1px solid ${cust.totalDue > 0 ? '#fde68a' : '#a7f3d0'}; border-top: 3px solid ${cust.totalDue > 0 ? '#d97706' : '#059669'}; border-radius: 8px; padding: 8px; background: ${cust.totalDue > 0 ? 'rgba(255, 251, 235, 0.92)' : 'rgba(236, 253, 245, 0.92)'}; text-align: center;">
              <div style="font-size: 9.5px; color: ${cust.totalDue > 0 ? '#92400e' : '#065f46'}; font-weight: 900;">বর্তমান অবশিষ্ট বাকি</div>
              <div class="font-mono" style="font-size: 15px; font-weight: 900; color: ${cust.totalDue > 0 ? '#b45309' : '#047857'};">৳${cust.totalDue.toLocaleString()}</div>
            </div>
          </div>

          <!-- Table 1: Sales / Purchases -->
          <div style="margin-bottom: 18px;">
            <h3 style="font-size: 11.5px; font-weight: 800; margin: 0 0 6px 0; text-transform: uppercase; color: #0f172a; border-left: 4px solid #0f172a; padding-left: 8px;">
              ১. কেনাবেচা ও স্লিপের বিস্তারিত হিসাব (${custSales.length} টি ভাউচার)
            </h3>
            <table style="width: 100%; border-collapse: collapse; font-size: 10px;">
              <thead>
                <tr>
                  <th style="text-align: center;">#</th>
                  <th style="text-align: left;">তারিখ</th>
                  <th style="text-align: left;">সেল আইডি</th>
                  <th style="text-align: left;">স্লিপসমূহ</th>
                  <th style="text-align: right;">মোট স্লিপ</th>
                  <th style="text-align: right;">ছাড়</th>
                  <th style="text-align: right;">প্রদেয়</th>
                  <th style="text-align: right;">পরিশোধ</th>
                  <th style="text-align: right;">বাকি</th>
                </tr>
              </thead>
              <tbody>
                ${salesRowsHtml}
              </tbody>
            </table>
          </div>

          <!-- Table 2: Due Payments Collected -->
          <div style="margin-bottom: 20px;">
            <h3 style="font-size: 11.5px; font-weight: 800; margin: 0 0 6px 0; text-transform: uppercase; color: #0f172a; border-left: 4px solid #047857; padding-left: 8px;">
              ২. পরবর্তীতে বাকি আদায় ও পরিশোধের ইতিহাস (${custPayments.length} টি কিস্তি/পেমেন্ট)
            </h3>
            <table style="width: 100%; border-collapse: collapse; font-size: 10px;">
              <thead>
                <tr>
                  <th style="text-align: center;">#</th>
                  <th style="text-align: left;">আদায়ের তারিখ</th>
                  <th style="text-align: right;">আদায়কৃত টাকা</th>
                  <th style="text-align: left;">পেমেন্ট মাধ্যম</th>
                  <th style="text-align: left;">মন্তব্য</th>
                </tr>
              </thead>
              <tbody>
                ${paymentsRowsHtml}
              </tbody>
            </table>
          </div>

          <!-- Signatures -->
          <div class="pdf-keep-together" style="margin-top: 34px; display: flex; justify-content: space-between; padding: 0 20px;">
            <div style="text-align: center;">
              <div style="border-top: 1px dashed #64748b; width: 160px; margin-bottom: 4px;"></div>
              <span style="font-size: 10px; font-weight: 700; color: #475569;">গ্রাহকের স্বাক্ষর</span>
            </div>
            <div style="text-align: center;">
              <div style="border-top: 1px dashed #64748b; width: 160px; margin-bottom: 4px;"></div>
              <span style="font-size: 10px; font-weight: 700; color: #475569;">ম্যানেজার / ক্যাশিয়ারের স্বাক্ষর</span>
            </div>
          </div>
        </div>
      `;

      await exportHtmlToPdf(html, `${cust.name.replace(/[^a-zA-Z0-9\u0980-\u09FF]/g, '_')}_Khata_Ledger`, {
        company: fullCompanyInfo,
        padHeader: {
          docType: "CUSTOMER LEDGER",
          title: "গ্রাহক হিসাব খাতা ও পূর্ণাঙ্গ লেজার স্টেটমেন্ট",
          subtitle: `গ্রাহক: ${cust.name}`,
          accentColor: "#0284c7",
          metaRight: [
            { label: "তারিখ", value: format(new Date(), "dd MMM yyyy") },
            { label: "ভাউচার", value: `${custSales.length} টি` },
            { label: "কিস্তি", value: `${custPayments.length} টি` },
          ],
        },
        partyDetails: {
          heading: "CUSTOMER DETAILS / গ্রাহকের বিবরণী",
          name: cust.name,
          badge: cust.phone || "Regular Customer",
          accentColor: "#0284c7",
          fields: [
            { label: "মোবাইল", value: cust.phone || "দেওয়া হয়নি", mono: true },
            { label: "ঠিকানা", value: cust.address || "দেওয়া হয়নি" },
            { label: "মোট কেনাকাটা", value: `৳${cust.totalPurchases.toLocaleString()}`, mono: true },
            { label: "অবশিষ্ট বাকি", value: `৳${cust.totalDue.toLocaleString()}`, highlight: cust.totalDue > 0 ? "red" : "green", mono: true },
          ],
        },
      });
    } catch (err) {
      console.error("Failed to export customer ledger PDF:", err);
      alert("পিডিএফ তৈরি করতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।");
    } finally {
      setIsExportingPdf(false);
    }
  };

  // Download Single Slip Voucher PDF
  const handleDownloadSlipPdf = async (sale: CounterSale) => {
    setIsExportingPdf(true);
    try {
      const hasSoldItems = Array.isArray(sale.soldItems) && sale.soldItems.length > 0;
      const tableHead = hasSoldItems
        ? `<tr><th>পণ্য ও বারকোড</th><th>পরিমাণ (গজ/গিরা)</th><th style="text-align:right;">দর</th><th style="text-align: right;">মোট টাকা</th></tr>`
        : `<tr><th>স্লিপ নং</th><th>মন্তব্য</th><th style="text-align: right;">টাকা</th></tr>`;
      const slipsRows = hasSoldItems
        ? sale.soldItems!.map((item, idx) => `
          <tr>
            <td><strong>${idx + 1}. ${escapePdfHtml(item.productName)}</strong>${item.barcode ? `<br/><span style="font-size:9px;color:#64748b;font-family:monospace;">[${escapePdfHtml(item.barcode)}]</span>` : ""}</td>
            <td>${escapePdfHtml(item.formattedMeasure)}</td>
            <td class="font-mono" style="text-align:right;">৳${item.sellingRate.toLocaleString()}/${escapePdfHtml(getUnitLabelBn(item.unit))}</td>
            <td class="font-mono" style="text-align: right; font-weight: bold;">৳ ${item.lineTotal.toLocaleString()}</td>
          </tr>
        `).join("")
        : sale.slips.map((s, idx) => `
          <tr>
            <td>স্লিপ #${s.slipNo || idx + 1}</td>
            <td>${escapePdfHtml(s.notes || '-')}</td>
            <td class="font-mono" style="text-align: right; font-weight: bold;">৳ ${s.amount.toLocaleString()}</td>
          </tr>
        `).join("");

      const payable = sale.netPayable ?? (sale.totalSlipsAmount - (sale.discountAmount || 0));

      const html = `
        <div style="max-width: 580px; margin: 0 auto;">
          <table style="width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 14px;">
            <thead>
              ${tableHead}
            </thead>
            <tbody>
              ${slipsRows}
            </tbody>
          </table>

          <div class="pdf-keep-together" style="background: rgba(248, 250, 252, 0.92); border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 14px; font-size: 12px;">
            <div style="display: flex; justify-content: space-between; font-weight: bold; margin-bottom: 4px;">
              <span>সর্বমোট স্লিপ:</span>
              <span class="font-mono">৳ ${sale.totalSlipsAmount.toLocaleString()}</span>
            </div>
            ${(sale.discountAmount && sale.discountAmount > 0) ? `
            <div style="display: flex; justify-content: space-between; color: #b91c1c; margin-bottom: 4px;">
              <span>ছাড় / ডিসকাউন্ট ${sale.discountPercent ? `(${sale.discountPercent}%)` : ''}:</span>
              <span class="font-mono">- ৳ ${sale.discountAmount.toLocaleString()}</span>
            </div>
            <div style="display: flex; justify-content: space-between; font-weight: 800; font-size: 13px; border-top: 1px dashed #cbd5e1; padding-top: 4px; margin-bottom: 4px;">
              <span>মোট প্রদেয়:</span>
              <span class="font-mono">৳ ${payable.toLocaleString()}</span>
            </div>` : ''}
            <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
              <span>প্রাপ্ত টাকা:</span>
              <span class="font-mono">৳ ${sale.receivedAmount.toLocaleString()}</span>
            </div>
            <div style="display: flex; justify-content: space-between; font-weight: 800; border-top: 1px solid #cbd5e1; padding-top: 6px; margin-top: 4px; color: ${sale.isBalanced ? '#047857' : sale.dueAmount > 0 ? '#b45309' : '#1d4ed8'};">
              <span>স্ট্যাটাস:</span>
              <span>${sale.isBalanced ? '✓ সম্পূর্ণ সমান সমান (পরিশোধিত)' : sale.dueAmount > 0 ? `বাকি: ৳${sale.dueAmount.toLocaleString()}` : `ফেরত: ৳${sale.changeAmount.toLocaleString()}`}</span>
            </div>
          </div>

          <div class="pdf-keep-together" style="display: flex; justify-content: space-between; margin-top: 34px; padding: 0 12px; font-size: 10px;">
            <div style="text-align: center;">
              <div style="border-top: 1px dashed #64748b; width: 130px; margin-bottom: 4px;"></div>
              <span style="font-weight: 700; color: #475569;">ক্রেতার স্বাক্ষর</span>
            </div>
            <div style="text-align: center;">
              <div style="border-top: 1px dashed #64748b; width: 130px; margin-bottom: 4px;"></div>
              <span style="font-weight: 700; color: #475569;">ক্যাশিয়ার / বিক্রেতা</span>
            </div>
          </div>

          <div style="text-align: center; margin-top: 18px; font-size: 10px; color: #64748b;">
            আমাদের সাথে কেনাকাটা করার জন্য ধন্যবাদ!
          </div>
        </div>
      `;

      await exportHtmlToPdf(html, `Voucher_${sale.saleId}`, {
        company: fullCompanyInfo,
        padHeader: {
          docType: "COUNTER SALE VOUCHER",
          title: "কাউন্টার সেল ভাউচার",
          subtitle: `সেল আইডি: ${sale.saleId}${sale.dailySerial ? ` (নং #${sale.dailySerial})` : ""}`,
          accentColor: "#0f172a",
          metaRight: [
            { label: "সেল আইডি", value: sale.saleId },
            { label: "তারিখ ও সময়", value: `${sale.date} ${sale.time || ""}`.trim() },
            { label: "পেমেন্ট", value: sale.paymentMethod || "Cash" },
          ],
        },
        partyDetails: {
          heading: "CUSTOMER DETAILS / ক্রেতার তথ্য",
          name: sale.customerName || "ওয়াক-ইন কাস্টমার (Counter Customer)",
          badge: sale.dailySerial ? `#${sale.dailySerial}` : sale.saleId,
          accentColor: "#0f172a",
          fields: [
            { label: "মোবাইল", value: sale.customerPhone || "দেওয়া হয়নি", mono: true },
            { label: "পেমেন্ট মাধ্যম", value: sale.paymentMethod || "Cash" },
            { label: "মোট বিল", value: `৳${payable.toLocaleString()}`, mono: true },
            {
              label: "বাকি / স্ট্যাটাস",
              value: sale.dueAmount > 0 ? `বাকি ৳${sale.dueAmount.toLocaleString()}` : "পরিশোধিত",
              highlight: sale.dueAmount > 0 ? "amber" : "green",
              mono: true,
            },
          ],
        },
      });
    } catch (e) {
      console.error(e);
      alert("ভাউচার পিডিএফ তৈরিতে সমস্যা হয়েছে।");
    } finally {
      setIsExportingPdf(false);
    }
  };

  // Delete counter sale handler (prompt with in-app modal to avoid iframe confirm blocking)
  const promptDeleteSale = (sale: CounterSale) => {
    if (!isSuperAdmin) return;
    setSaleToDelete(sale);
  };

  const executeDeleteSale = async (sale: CounterSale) => {
    if (!isSuperAdmin || !sale || !sale.id) return;
    setIsDeletingSale(true);

    try {
      // 1. Delete counterSales document from Firestore and Supabase
      if (sale.saleId) {
        deleteCounterSaleFromSupabase(sale.saleId).catch(sbErr => {
          console.warn("Could not delete sale from Supabase:", sbErr);
        });
      }
      await deleteDoc(doc(db, "counterSales", sale.id));
      setCounterSalesList(prev => prev.filter(c => c.id !== sale.id));

      // 1b. If this sale sold inventory items (barcode/cloth POS), restore stock & clean stockLedger entries
      if (Array.isArray(sale.soldItems) && sale.soldItems.length > 0) {
        for (const item of sale.soldItems) {
          if (!item.productId || !item.effectiveQty) continue;
          try {
            const prodRef = doc(db, "products", item.productId);
            const prodSnap = await getDoc(prodRef);
            if (prodSnap.exists()) {
              const pData = prodSnap.data() as Product;
              const restoredStock = round2((Number(pData.stock) || 0) + Number(item.effectiveQty));
              const unitCost = pData.landedCostPrice ?? pData.lastPurchasePrice ?? item.unitCost ?? 0;
              await updateDoc(prodRef, cleanFirestoreData({
                stock: restoredStock,
                totalPurchaseValue: round2(restoredStock * unitCost),
                updatedAt: new Date().toISOString(),
              }));
            }
          } catch (restErr) {
            console.warn("Could not restore stock for deleted sale item:", item.productName, restErr);
          }
        }
        try {
          if (sale.saleId) {
            const slSnap = await getDocs(query(collection(db, "stockLedger"), where("refNo", "==", sale.saleId)));
            for (const slDoc of slSnap.docs) {
              if (slDoc.data()?.type === "sale") {
                await deleteDoc(doc(db, "stockLedger", slDoc.id));
              }
            }
          }
        } catch (slErr) {
          console.warn("Could not clean stockLedger entries for deleted sale:", slErr);
        }
      }

      // 2. Delete linked income transaction from general transactions collection
      if (sale.transactionId) {
        try {
          await deleteDoc(doc(db, "transactions", sale.transactionId));
        } catch (e) {
          console.warn("Could not delete matching transaction by ID:", e);
        }
      }

      // Also clean up any transactions that reference this saleId to ensure 100% clean sync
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
        console.warn("Could not sweep matching transactions for saleId:", qErr);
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

        // Keep modal view in sync immediately if open
        if (selectedCustomerForView && selectedCustomerForView.id === sale.customerId) {
          setSelectedCustomerForView(prev => {
            if (!prev) return null;
            const payable = sale.netPayable ?? (sale.totalSlipsAmount - (sale.discountAmount || 0));
            return {
              ...prev,
              totalPurchases: Math.max(0, (prev.totalPurchases || 0) - payable),
              totalPaid: Math.max(0, (prev.totalPaid || 0) - (sale.receivedAmount || 0)),
              totalDue: Math.max(0, (prev.totalDue || 0) - (sale.dueAmount || 0)),
              totalDiscount: Math.max(0, (prev.totalDiscount || 0) - (sale.discountAmount || 0)),
              totalPurchasesCount: Math.max(0, (prev.totalPurchasesCount || 1) - 1),
              totalDueCount: (sale.dueAmount || 0) > 0 ? Math.max(0, (prev.totalDueCount || 1) - 1) : (prev.totalDueCount || 0)
            };
          });
        }
      }

      // 4. Close modals and clear selected state
      setSaleToDelete(null);
      if (selectedSaleForView?.id === sale.id) {
        setSelectedSaleForView(null);
      }

      // Log notification for Super Admin
      logUserActivity({
        userId: user.uid,
        userName: user.displayName || user.email?.split("@")[0] || "User",
        userEmail: user.email || "",
        userRole: role,
        menuId: "counterSale",
        menuLabel: "কাউন্টার সেল (স্লিপ বিক্রয়)",
        action: "delete",
        title: `কাউন্টার সেল রেকর্ড ডিলিট করা হয়েছে (${sale.saleId})`,
        note: `রসিদ #${sale.saleId} | মোট স্লিপ: ৳${sale.totalSlipsAmount} | নগদ গ্রহণ ছিল: ৳${sale.receivedAmount} | ক্রেতা: ${sale.customerName || "সাধারণ ক্রেতা"}`
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `counterSales/${sale.id}`);
    } finally {
      setIsDeletingSale(false);
    }
  };

  // Delete customer profile handler
  const promptDeleteCustomer = (cust: CustomerProfile) => {
    if (!isSuperAdmin) return;
    setCustomerToDelete(cust);
  };

  const executeDeleteCustomer = async (cust: CustomerProfile) => {
    if (!isSuperAdmin || !cust || !cust.id) return;
    setIsDeletingCustomer(true);
    try {
      await deleteDoc(doc(db, "customers", cust.id));
      if (selectedCustomerForView?.id === cust.id) {
        setSelectedCustomerForView(null);
      }
      setCustomerToDelete(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `customers/${cust.id}`);
    } finally {
      setIsDeletingCustomer(false);
    }
  };

  // Filtering for Register tab
  const filteredSales = counterSalesList.filter(sale => {
    if (!matchesYearMonth(sale.date || sale.dateTime, selectedYear, selectedMonth)) return false;
    const matchesDate = filterDate ? sale.date === filterDate : true;
    const matchesSearch = searchTerm 
      ? sale.saleId.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (sale.customerName && sale.customerName.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (sale.customerPhone && sale.customerPhone.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (sale.customerAddress && sale.customerAddress.toLowerCase().includes(searchTerm.toLowerCase())) ||
        sale.totalSlipsAmount.toString().includes(searchTerm)
      : true;
    const isFullDueSale = sale.isFullDue || (sale.receivedAmount === 0 && (sale.dueAmount || 0) > 0);
    const matchesType = salesFilterType === "balanced"
      ? sale.isBalanced
      : salesFilterType === "due"
      ? ((sale.dueAmount || 0) > 0)
      : salesFilterType === "fullDue"
      ? isFullDueSale
      : true;
    return matchesDate && matchesSearch && matchesType;
  });

  // Daily Tally Calculations for filtered list
  const dailyTotalSales = filteredSales.reduce((acc, s) => acc + s.totalSlipsAmount, 0);
  const dailyTotalReceived = filteredSales.reduce((acc, s) => acc + s.receivedAmount, 0);
  const dailyTotalSlipsCount = filteredSales.reduce((acc, s) => acc + s.slips.length, 0);
  const dailyBalancedSalesCount = filteredSales.filter(s => s.isBalanced).length;
  const dailyFullDueSales = filteredSales.filter(s => s.isFullDue || (s.receivedAmount === 0 && (s.dueAmount || 0) > 0));
  const dailyFullDueAmount = dailyFullDueSales.reduce((acc, s) => acc + (s.dueAmount || s.netPayable || s.totalSlipsAmount), 0);
  const dailyTotalDueAmount = filteredSales.reduce((acc, s) => acc + (s.dueAmount || 0), 0);
  const isDailyTallyBalanced = filteredSales.length > 0 && Math.abs(dailyTotalReceived - dailyTotalSales) < 0.01;

  // Customer Due Profiles calculations
  const customersWithDue = customersList.filter(c => (c.totalDue || 0) > 0);
  const totalOutstandingDue = customersList.reduce((acc, c) => acc + (c.totalDue || 0), 0);
  const totalCustomerPurchases = customersList.reduce((acc, c) => acc + (c.totalPurchases || 0), 0);
  const totalCustomerPaid = customersList.reduce((acc, c) => acc + (c.totalPaid || 0), 0);
  const totalCustomerDiscount = customersList.reduce((acc, c) => acc + (c.totalDiscount || 0), 0);

  const filteredCustomers = customersList.filter(c => {
    const matchesSearch = customerSearchTerm
      ? c.name.toLowerCase().includes(customerSearchTerm.toLowerCase()) ||
        (c.phone && c.phone.includes(customerSearchTerm)) ||
        (c.address && c.address.toLowerCase().includes(customerSearchTerm.toLowerCase()))
      : true;
    const matchesStatus = customerFilterStatus === "due"
      ? (c.totalDue || 0) > 0
      : customerFilterStatus === "paid"
      ? (c.totalDue || 0) <= 0
      : true;
    return matchesSearch && matchesStatus;
  });

  return (
    <div className="space-y-6">
      {/* Top Banner Navigation & Context Switcher */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-gray-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <span className="p-2.5 rounded-2xl bg-white border border-gray-200 text-gray-900 shadow-2xs">
              <Receipt className="w-5 h-5 text-gray-800" />
            </span>
            <div>
              <h2 className="text-xl sm:text-2xl font-black text-gray-900 tracking-tight">
                কাউন্টার সেল (স্লিপ ভিত্তিক বিক্রয়)
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                স্লিপ অনুযায়ী দ্রুত এন্ট্রি, অটো টাইম-আইডি, ডিসকাউন্ট ও কাস্টমার বাকি খাতা
              </p>
            </div>
          </div>
        </div>

        {/* Tab & View Controls */}
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <div className="flex p-1 bg-white rounded-2xl border border-gray-200 w-full sm:w-auto shadow-2xs">
            <button
              onClick={() => setActiveTab("entry")}
              className={cn(
                "flex-1 sm:flex-initial px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer",
                activeTab === "entry"
                  ? "bg-gray-900 text-white shadow-xs"
                  : "text-gray-600 hover:text-gray-900 hover:bg-gray-50"
              )}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>নতুন স্লিপ এন্ট্রি</span>
            </button>
            <button
              onClick={() => {
                setActiveTab("scanSale");
                setTimeout(() => scanInputRef.current?.focus(), 60);
              }}
              className={cn(
                "flex-1 sm:flex-initial px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer",
                activeTab === "scanSale"
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-indigo-700 hover:text-indigo-950 hover:bg-indigo-50"
              )}
            >
              <ScanLine className="w-3.5 h-3.5" />
              <span>স্ক্যান ও গজ/গিরা সেল</span>
            </button>
            <button
              onClick={() => setActiveTab("register")}
              className={cn(
                "flex-1 sm:flex-initial px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer",
                activeTab === "register"
                  ? "bg-gray-900 text-white shadow-xs"
                  : "text-gray-600 hover:text-gray-900 hover:bg-gray-50"
              )}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>কাউন্টার রেজিস্টার ({filteredSales.length})</span>
            </button>
            <button
              onClick={() => setActiveTab("customers")}
              className={cn(
                "flex-1 sm:flex-initial px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer",
                activeTab === "customers"
                  ? "bg-gray-900 text-white shadow-xs"
                  : "text-gray-600 hover:text-gray-900 hover:bg-gray-50"
              )}
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>বাকি খাতা ও প্রোফাইল {customersWithDue.length > 0 ? `(${customersWithDue.length} বাকি)` : `(${customersList.length})`}</span>
            </button>
          </div>

          {onNavigateToCustomerLedger && (
            <button
              onClick={onNavigateToCustomerLedger}
              className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 rounded-xl text-xs font-bold border border-amber-200 shadow-2xs transition-all flex items-center gap-1.5 cursor-pointer"
              title="Open Full Customer Ledger Module"
            >
              <UserCheck className="w-3.5 h-3.5 text-amber-700" />
              <span>কাস্টমার লেজার মডিউল</span>
            </button>
          )}

          {onNavigateToStaffSales && (
            <button
              onClick={onNavigateToStaffSales}
              className="px-3.5 py-2 bg-white hover:bg-gray-50 text-gray-800 rounded-xl text-xs font-bold border border-gray-200 shadow-2xs transition-all flex items-center gap-1.5 cursor-pointer"
              title="Switch to Staff Sales Entry"
            >
              <span>স্টাফ দৈনিক সেল</span>
              <ArrowRight className="w-3 h-3 text-gray-400" />
            </button>
          )}
        </div>
      </div>

      {/* SUCCESS NOTIFICATION TOAST */}
      <AnimatePresence>
        {saveSuccess && lastSavedSale && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="p-4 bg-white border-2 border-emerald-500 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-lg"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <p className="font-extrabold text-sm text-gray-900">
                  কাউন্টার সেল সফলভাবে সংরক্ষিত হয়েছে!
                </p>
                <p className="text-xs text-gray-600 font-mono mt-0.5">
                  স্লিপ কাস্টমার আইডি: <strong className="text-gray-900">{lastSavedSale.saleId}</strong>
                  {lastSavedSale.customerName && ` • ${lastSavedSale.customerName}`}
                  {lastSavedSale.customerPhone && ` (${lastSavedSale.customerPhone})`}
                  {` • মোট: ৳${lastSavedSale.totalSlipsAmount.toLocaleString()}`} 
                  {lastSavedSale.isBalanced && " • সমান সমান ✓"}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => handlePrintSlip(lastSavedSale)}
                className="flex-1 sm:flex-initial px-4 py-2 bg-gray-900 hover:bg-black text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-all"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>স্লিপ প্রিন্ট করুন</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadSlipPdf(lastSavedSale)}
                disabled={isExportingPdf}
                className="flex-1 sm:flex-initial px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-all disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExportingPdf ? "প্রস্তুত..." : "PDF ডাউনলোড"}</span>
              </button>
              <button
                type="button"
                onClick={() => setSaveSuccess(false)}
                className="px-3.5 py-2 bg-white hover:bg-gray-50 text-gray-700 text-xs font-bold rounded-xl border border-gray-200 cursor-pointer"
              >
                ঠিক আছে
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================= TAB 1: FAST SLIP ENTRY DESK ================= */}
      {activeTab === "entry" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Main Slips Input Card */}
          <div className="lg:col-span-8 bg-white rounded-3xl p-5 sm:p-8 border border-gray-200 shadow-sm space-y-6">
            {/* Auto Time & Day-wise Customer ID Bar */}
            <div className="bg-white rounded-2xl p-4 border border-gray-200 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-2xs">
              {/* Day-based Customer/Slip ID */}
              <div className="space-y-1">
                <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-gray-700" />
                  স্লিপ কাস্টমার আইডি (দিন অনুযায়ী)
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-base sm:text-lg font-black font-mono text-gray-900 bg-white px-3.5 py-1 rounded-xl border border-gray-300 shadow-2xs">
                    {saleId}
                  </span>
                  <span className="text-xs font-bold text-gray-700 bg-gray-50 px-2.5 py-1 rounded-xl border border-gray-200">
                    আজকের ক্রমিক #{currentDailySerial}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextInfo = getDayBasedId(activeDate, counterSalesList);
                      setSaleId(nextInfo.saleId);
                      setCurrentDailySerial(nextInfo.dailySerial);
                    }}
                    className="p-1.5 text-gray-400 hover:text-gray-900 rounded-lg hover:bg-gray-100 transition-colors cursor-pointer border border-gray-200 bg-white"
                    title="দিন অনুযায়ী আইডি রিফ্রেশ করুন"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Auto Date & Live Time */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1">
                    <Clock className="w-3 h-3 text-gray-500" />
                    তারিখ ও লাইভ সময়
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsManualTime(!isManualTime)}
                    className="text-[10px] text-gray-600 hover:text-gray-900 font-bold underline cursor-pointer"
                  >
                    {isManualTime ? "লাইভ টাইম চালু করুন" : "সময় পরিবর্তন"}
                  </button>
                </div>

                {!isManualTime ? (
                  <div className="flex items-center gap-2 bg-white px-3.5 py-1.5 rounded-xl border border-gray-300 shadow-2xs">
                    <Calendar className="w-4 h-4 text-gray-400" />
                    <span className="text-xs font-bold text-gray-800">
                      {format(currentDateTime, "dd MMM yyyy")}
                    </span>
                    <span className="text-gray-300">•</span>
                    <span className="text-xs font-mono font-black text-gray-900">
                      {format(currentDateTime, "hh:mm:ss a")}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={customDate}
                      onChange={e => setCustomDate(e.target.value)}
                      className="px-2.5 py-1 text-xs font-bold bg-white rounded-xl border border-gray-300 text-gray-900 focus:outline-none focus:border-gray-900"
                    />
                    <input
                      type="time"
                      step="1"
                      value={customTime}
                      onChange={e => setCustomTime(e.target.value)}
                      className="px-2.5 py-1 text-xs font-bold font-mono bg-white rounded-xl border border-gray-300 text-gray-900 focus:outline-none focus:border-gray-900"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Slip Amount Entry Table / Rows */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-gray-900 flex items-center gap-2">
                    <span>স্লিপ অনুযায়ী এন্ট্রি (Slip Inputs)</span>
                    <span className="text-xs font-normal text-gray-500">
                      (কাপড়ের নাম প্রয়োজন নেই — শুধু টাকার পরিমাণ)
                    </span>
                  </h3>
                  <p className="text-xs text-gray-400 mt-0.5">
                    একজন কাস্টমারের ২ বা ৩টি বা ততোধিক স্লিপের টাকা ক্রমানুসারে ইনপুট দিন
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSlips([{ id: "1", amount: "", note: "" }]);
                      setReceivedAmount("");
                      setDiscountInput("");
                      setSelectedCustomerId("");
                      setCustomerSearchQueryInEntry("");
                    }}
                    className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border border-rose-200"
                    title="সকল স্লিপ ইনপুট পরিষ্কার করুন"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>সব মুছুন</span>
                  </button>

                  <button
                    type="button"
                    onClick={addSlipRow}
                    className="px-3.5 py-1.5 bg-white hover:bg-gray-50 text-gray-900 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border border-gray-300 shadow-2xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ আরও স্লিপ যোগ করুন</span>
                  </button>
                </div>
              </div>

              {/* Slips List */}
              <div className="space-y-2.5 pt-2">
                {slips.map((slip, idx) => {
                  const slipVal = parseFloat(slip.amount) || 0;
                  return (
                    <motion.div
                      key={slip.id}
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 10 }}
                      className={cn(
                        "flex items-center gap-3 p-3 bg-white rounded-2xl border transition-all shadow-2xs",
                        slipVal > 0 
                          ? "border-gray-400" 
                          : "border-gray-200"
                      )}
                    >
                      {/* Slip Index Badge */}
                      <div className="w-9 h-9 rounded-xl bg-white text-gray-800 border border-gray-200 flex items-center justify-center font-black text-xs shrink-0 shadow-2xs">
                        #{idx + 1}
                      </div>

                      {/* Slip Amount Input */}
                      <div className="flex-1 relative">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-sm">
                          ৳
                        </span>
                        <input
                          type="number"
                          step="any"
                          placeholder={`স্লিপ #${idx + 1} এর টাকা`}
                          value={slip.amount}
                          onChange={(e) => handleSlipChange(idx, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              if (idx === slips.length - 1) {
                                addSlipRow();
                              } else {
                                const nextInput = document.getElementById(`slip-input-${idx + 1}`);
                                if (nextInput) nextInput.focus();
                              }
                            }
                          }}
                          id={`slip-input-${idx}`}
                          autoFocus={idx === 0}
                          className="w-full pl-8 pr-4 py-2.5 bg-white rounded-xl border border-gray-300 text-base font-black font-mono text-gray-900 placeholder:text-gray-300 focus:outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
                        />
                      </div>

                      {/* Optional Slip Remark */}
                      <input
                        type="text"
                        placeholder="মন্তব্য (ঐচ্ছিক)"
                        value={slip.note}
                        onChange={(e) => {
                          const updated = [...slips];
                          updated[idx].note = e.target.value;
                          setSlips(updated);
                        }}
                        className="w-28 sm:w-40 px-3 py-2.5 text-xs bg-white rounded-xl border border-gray-300 text-gray-700 placeholder:text-gray-400 focus:outline-none focus:border-gray-900 hidden sm:block"
                      />

                      {/* Remove Row Button */}
                      <button
                        type="button"
                        onClick={() => removeSlipRow(idx)}
                        disabled={slips.length <= 1}
                        className="p-2 text-gray-400 hover:text-red-600 hover:bg-gray-50 rounded-xl transition-colors disabled:opacity-30 cursor-pointer"
                        title="Remove slip row"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </motion.div>
                  );
                })}
              </div>

              {/* Slips Summary Bar */}
              <div className="pt-2 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-gray-500">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-gray-700">
                    মোট স্লিপ সংখ্যা: {slips.filter(s => parseFloat(s.amount) > 0).length} টি
                  </span>
                  <span>•</span>
                  <span>(Enter চাপলে স্বয়ংক্রিয়ভাবে পরবর্তী স্লিপ যোগ হবে)</span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSlips([
                      { id: "1", amount: "", note: "" },
                      { id: "2", amount: "", note: "" },
                      { id: "3", amount: "", note: "" }
                    ]);
                    setReceivedAmount("");
                  }}
                  className="text-xs text-gray-400 hover:text-gray-700 font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>সব স্লিপ ক্লিয়ার করুন</span>
                </button>
              </div>
            </div>

            {/* Optional Customer Information & Payment Details (Non-mandatory as requested) */}
            <div className="pt-4 border-t border-gray-200 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase text-gray-500 tracking-wider flex items-center gap-1.5">
                  <UserCircle className="w-4 h-4 text-gray-700" />
                  <span>কাস্টমার তথ্য ও পেমেন্ট (ঐচ্ছিক — কোনো তথ্যই বাধ্যতামূলক নয়)</span>
                </span>
                
                {/* Fast Customer Autocomplete / Picker Button */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCustomerDropdownInEntry(!showCustomerDropdownInEntry)}
                    className="text-xs font-bold text-gray-800 bg-white hover:bg-gray-100 border border-gray-300 px-3 py-1.5 rounded-xl shadow-2xs flex items-center gap-1.5 cursor-pointer transition-all"
                  >
                    <Users className="w-3.5 h-3.5 text-gray-700" />
                    <span>বিদ্যমান কাস্টমার খুঁজুন ({customersList.length})</span>
                  </button>
                  <span className="text-[10px] font-bold text-gray-500 bg-white border border-gray-200 px-2 py-0.5 rounded-md shadow-2xs">
                    ঐচ্ছিক / Optional
                  </span>
                </div>
              </div>

              {/* Fast Customer Search & Selection Dropdown */}
              {showCustomerDropdownInEntry && (
                <div className="p-3 bg-white rounded-2xl border border-gray-300 shadow-md space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-gray-900 flex items-center gap-1.5">
                      <Search className="w-3.5 h-3.5 text-gray-700" />
                      <span>কাস্টমার সিলেক্ট করুন:</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowCustomerDropdownInEntry(false)}
                      className="text-xs text-gray-400 hover:text-gray-700 font-bold p-1 cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                  <input
                    type="text"
                    placeholder="নাম বা মোবাইল নম্বর দিয়ে খুঁজুন..."
                    value={customerSearchQueryInEntry}
                    onChange={e => setCustomerSearchQueryInEntry(e.target.value)}
                    className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-gray-900"
                    autoFocus
                  />
                  <div className="max-h-48 overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-xl bg-white">
                    {customersList
                      .filter(c => {
                        if (!customerSearchQueryInEntry.trim()) return true;
                        const q = customerSearchQueryInEntry.toLowerCase();
                        return c.name.toLowerCase().includes(q) || (c.phone && c.phone.includes(q));
                      })
                      .slice(0, 10)
                      .map(cust => (
                        <button
                          key={cust.id}
                          type="button"
                          onClick={() => {
                            setCustomerName(cust.name);
                            setCustomerPhone(cust.phone || "");
                            setCustomerAddress(cust.address || "");
                            setSelectedCustomerId(cust.id || "");
                            setShowCustomerDropdownInEntry(false);
                            setCustomerSearchQueryInEntry("");
                          }}
                          className="w-full p-2.5 text-left hover:bg-gray-50 flex items-center justify-between text-xs transition-colors cursor-pointer"
                        >
                          <div>
                            <span className="font-extrabold text-gray-900 block">{cust.name}</span>
                            <span className="text-[11px] text-gray-500 font-mono">{cust.phone || "ফোন নেই"}</span>
                          </div>
                          <div className="text-right">
                            <span className={cn(
                              "text-xs font-mono font-bold block",
                              cust.totalDue > 0 ? "text-amber-800" : "text-emerald-700"
                            )}>
                              {cust.totalDue > 0 ? `বাকি: ৳${cust.totalDue.toLocaleString()}` : "পরিশোধিত ✓"}
                            </span>
                            <span className="text-[10px] text-gray-400 font-medium">
                              {getCustomerPurchasesCount(cust)} বার কেনাকাটা
                            </span>
                          </div>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              {/* Linked Customer Profile Info Badge */}
              {selectedCustomerId && (
                <div className="p-3.5 bg-white border-2 border-gray-900 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-2xs">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-gray-900 text-white flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs">
                      <UserCheck className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-black text-gray-900 flex flex-wrap items-center gap-2">
                        <span>{customerName}</span>
                        <span className="text-[10px] bg-gray-100 text-gray-800 font-mono font-bold px-2 py-0.5 rounded-full border border-gray-200">
                          {getCustomerPurchasesCount(customersList.find(c => c.id === selectedCustomerId)!)} বার কেনাকাটা
                        </span>
                        <span className="text-[10px] bg-amber-50 text-amber-900 font-mono font-bold px-2 py-0.5 rounded-full border border-amber-200">
                          {getCustomerDueCount(customersList.find(c => c.id === selectedCustomerId)!)} বার বাকি
                        </span>
                      </div>
                      <div className="text-[11px] text-gray-600 font-medium mt-0.5">
                        পূর্বের মোট বকেয়া বাকি: <strong className="font-mono font-black text-amber-900 text-xs">৳{(customersList.find(c => c.id === selectedCustomerId)?.totalDue || 0).toLocaleString()}</strong>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCustomerId("");
                      setCustomerName("");
                      setCustomerPhone("");
                      setCustomerAddress("");
                    }}
                    className="text-xs text-rose-600 hover:text-rose-800 font-bold px-2.5 py-1 bg-white hover:bg-rose-50 rounded-xl border border-rose-200 cursor-pointer shadow-2xs transition-all self-end sm:self-auto"
                  >
                    লিঙ্ক বিচ্ছিন্ন করুন ✕
                  </button>
                </div>
              )}

              {isFullDue && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-amber-900 font-bold mb-3 shadow-2xs animate-in fade-in">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>⚠️ সম্পূর্ণ বাকি সেল সক্রিয়: কাস্টমারের নাম ও মোবাইল নিশ্চিত করুন</span>
                  </div>
                  {!selectedCustomerId && (
                    <button
                      type="button"
                      onClick={() => setShowCustomerDropdownInEntry(true)}
                      className="text-[11px] bg-white border border-amber-300 text-amber-900 px-2.5 py-1 rounded-xl hover:bg-amber-100 cursor-pointer shadow-2xs shrink-0 font-bold"
                    >
                      খাতা থেকে কাস্টমার নির্বাচন করুন 🔍
                    </button>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Customer Name */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    কাস্টমার নাম <span className="text-[10px] font-normal text-gray-400">(ঐচ্ছিক)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="যেমন: মো: রফিকুল ইসলাম"
                    value={customerName}
                    onChange={e => setCustomerName(e.target.value)}
                    className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-gray-900"
                  />
                </div>

                {/* Customer Phone / Mobile */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    মোবাইল নম্বর <span className="text-[10px] font-normal text-gray-400">(ঐচ্ছিক)</span>
                  </label>
                  <input
                    type="tel"
                    placeholder="যেমন: 017xxxxxxxx"
                    value={customerPhone}
                    onChange={e => setCustomerPhone(e.target.value)}
                    className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-mono font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-gray-900"
                  />
                </div>

                {/* Customer Address */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    কাস্টমার ঠিকানা <span className="text-[10px] font-normal text-gray-400">(ঐচ্ছিক)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="যেমন: মিরপুর-১০, ঢাকা"
                    value={customerAddress}
                    onChange={e => setCustomerAddress(e.target.value)}
                    className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-gray-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {/* Payment Method */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    পেমেন্ট মাধ্যম (Payment Method)
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={e => setPaymentMethod(e.target.value)}
                    className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-bold text-gray-900 focus:outline-none focus:border-gray-900 cursor-pointer"
                  >
                    <option value="Cash">ক্যাশ অ্যাকাউন্ট (Cash Drawer)</option>
                    {banks.map(b => (
                      <option key={b.id} value={b.name}>
                        {b.name} (৳{b.balance.toLocaleString()})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Sale Notes */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    সেল নোট / বিশেষ মন্তব্য <span className="text-[10px] font-normal text-gray-400">(ঐচ্ছিক)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="প্রয়োজনীয় কোনো নোট থাকলে লিখুন..."
                    value={saleNotes}
                    onChange={e => setSaleNotes(e.target.value)}
                    className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-gray-900"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Side Balancing & Verification Panel ("সমান সমান হচ্ছে কিনা") */}
          <div className="lg:col-span-4 space-y-6">
            <div className="bg-white rounded-3xl p-5 sm:p-6 border border-gray-200 shadow-sm space-y-5">
              <div className="flex items-center gap-2 border-b border-gray-200 pb-3">
                <Scale className="w-5 h-5 text-gray-900" />
                <h3 className="font-extrabold text-base text-gray-900">
                  হিসাব ও মিলকরণ (Balancing)
                </h3>
              </div>

              {/* Total Slips Big Display */}
              <div className="p-4 bg-white rounded-2xl border border-gray-200 space-y-1 shadow-2xs kpi-card">
                <span className="text-[11px] font-black uppercase text-gray-400 tracking-wider block">
                  সর্বমোট স্লিপের টাকা (Total Slips)
                </span>
                <div className="kpi-value-lg font-black font-mono text-gray-900">
                  ৳ {totalSlipsAmount.toLocaleString()}
                </div>
                <div className="text-[11px] text-gray-500 pt-1">
                  {slips.filter(s => parseFloat(s.amount) > 0).map((s, i) => (
                    <span key={i} className="inline-block mr-2 font-mono text-gray-700 bg-white border border-gray-200 px-1.5 py-0.5 rounded">
                      #{i + 1}: ৳{parseFloat(s.amount).toLocaleString()}
                    </span>
                  ))}
                </div>
              </div>

              {/* Discount Section (ফিক্সড টাকা অথবা শতকরা %) */}
              <div className="p-4 bg-white rounded-2xl border border-gray-200 space-y-3 shadow-2xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase text-gray-700 flex items-center gap-1.5">
                    <Tag className="w-4 h-4 text-gray-800" />
                    <span>ডিসকাউন্ট / মোট থেকে ছাড়</span>
                  </span>
                  
                  {/* Mode switcher: Amount vs Percent */}
                  <div className="flex items-center p-0.5 bg-gray-100 rounded-lg border border-gray-200 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setDiscountType("amount")}
                      className={cn(
                        "px-2.5 py-1 rounded-md transition-all cursor-pointer",
                        discountType === "amount" ? "bg-white text-gray-900 shadow-2xs font-black" : "text-gray-500 hover:text-gray-900"
                      )}
                    >
                      টাকায় (৳)
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiscountType("percent")}
                      className={cn(
                        "px-2.5 py-1 rounded-md transition-all cursor-pointer flex items-center gap-0.5",
                        discountType === "percent" ? "bg-white text-gray-900 shadow-2xs font-black" : "text-gray-500 hover:text-gray-900"
                      )}
                    >
                      <Percent className="w-3 h-3" />
                      <span>শতকরা (%)</span>
                    </button>
                  </div>
                </div>

                {/* Input field */}
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-xs font-mono">
                    {discountType === "amount" ? "৳" : "%"}
                  </span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder={discountType === "amount" ? "যেমন: ৫০ (টাকা)" : "যেমন: ৫ (৫% এর জন্য)"}
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value)}
                    className="w-full pl-8 pr-16 py-2.5 bg-white rounded-xl border border-gray-300 text-sm font-black font-mono text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-gray-900"
                  />
                  {discountInput && (
                    <button
                      type="button"
                      onClick={() => setDiscountInput("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-gray-400 hover:text-gray-800 font-bold px-1.5 py-0.5 rounded bg-gray-100 cursor-pointer"
                    >
                      মুছুন
                    </button>
                  )}
                </div>

                {/* Live Discount Calculation feedback - directly matches user's request! */}
                {totalSlipsAmount > 0 && computedDiscountAmount > 0 && (
                  <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-200 text-xs space-y-1">
                    <div className="flex items-center justify-between text-gray-800">
                      <span className="font-medium">
                        {discountType === "percent" 
                          ? `👉 ${discountVal}% ডিসকাউন্টে মোট থেকে মাইনাস হবে:` 
                          : `👉 নগদ ডিসকাউন্টে মোট থেকে মাইনাস:`}
                      </span>
                      <strong className="font-mono font-black text-rose-600">
                        - ৳ {computedDiscountAmount.toLocaleString()}
                      </strong>
                    </div>
                    {discountType === "amount" && (
                      <p className="text-[11px] text-gray-500">
                        (যা মোট স্লিপের {computedDiscountPercent.toFixed(1)}% ডিসকাউন্ট)
                      </p>
                    )}
                  </div>
                )}

                {/* Net Payable Breakdown */}
                {computedDiscountAmount > 0 && (
                  <div className="border-t border-dashed border-gray-200 pt-2 flex items-center justify-between text-xs">
                    <span className="text-gray-600 font-bold">ছাড়ের পর মোট প্রদেয় (Net Payable):</span>
                    <span className="font-mono font-black text-sm text-gray-900">
                      ৳ {netPayable.toLocaleString()}
                    </span>
                  </div>
                )}
              </div>

              {/* Payment Mode Selector: Cash / Balanced vs 100% Full Due */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-black uppercase text-gray-600 tracking-wider">
                    সেল এর ধরন ও পেমেন্ট মোড:
                  </label>
                  {isFullDue && (
                    <span className="text-[10px] bg-amber-100 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-full font-bold flex items-center gap-1 animate-pulse">
                      <AlertCircle className="w-3 h-3 text-amber-600" />
                      <span>১০০% বাকি সেল</span>
                    </span>
                  )}
                </div>

                {/* Two-tab prominent mode switcher */}
                <div className="grid grid-cols-2 p-1 bg-gray-100 rounded-2xl border border-gray-200 text-xs font-bold gap-1">
                  <button
                    type="button"
                    onClick={handleAutoEqual}
                    className={cn(
                      "py-2.5 px-3 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5 font-bold text-center",
                      !isFullDue
                        ? "bg-white text-gray-900 shadow-2xs font-black border border-gray-200"
                        : "text-gray-600 hover:text-gray-900 hover:bg-gray-50"
                    )}
                  >
                    <CheckCircle2 className={cn("w-4 h-4", !isFullDue ? "text-emerald-600" : "text-gray-400")} />
                    <span>নগদ / সমান সমান</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAutoFullDue}
                    className={cn(
                      "py-2.5 px-3 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5 font-bold text-center",
                      isFullDue
                        ? "bg-amber-600 text-white shadow-2xs font-black border border-amber-600"
                        : "text-amber-800 hover:text-amber-950 hover:bg-amber-50"
                    )}
                  >
                    <AlertCircle className={cn("w-4 h-4", isFullDue ? "text-amber-200" : "text-amber-600")} />
                    <span>১০০% সম্পূর্ণ বাকি (Full Due)</span>
                  </button>
                </div>
              </div>

              {/* Received Amount Input */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <label className="text-xs font-extrabold text-gray-700 flex items-center gap-1">
                    <span>কাস্টমার থেকে প্রাপ্ত টাকা:</span>
                    {isFullDue && (
                      <span className="text-[10px] text-amber-700 font-bold bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                        (নগদ গ্রহণ ৳০)
                      </span>
                    )}
                  </label>
                  <div className="flex items-center gap-1.5">
                    {/* Full Due Sale Quick Action Button */}
                    <button
                      type="button"
                      onClick={handleAutoFullDue}
                      className={cn(
                        "text-[11px] font-extrabold cursor-pointer px-2.5 py-1 rounded-xl border shadow-2xs flex items-center gap-1 transition-all",
                        isFullDue
                          ? "bg-amber-600 text-white border-amber-600 shadow-xs"
                          : "bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300"
                      )}
                      title="এই সেলটি সম্পূর্ণ বাকিতে সম্পন্ন করতে ক্লিক করুন (প্রাপ্ত টাকা ৳০ হবে)"
                    >
                      <AlertCircle className="w-3 h-3 text-amber-500" />
                      <span>সম্পূর্ণ বাকি (Full Due)</span>
                    </button>

                    {/* Auto Equal Quick Action Button */}
                    <button
                      type="button"
                      onClick={handleAutoEqual}
                      className={cn(
                        "text-[11px] font-extrabold cursor-pointer px-2.5 py-1 rounded-xl border shadow-2xs flex items-center gap-1 transition-all",
                        isBalanced
                          ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                          : "bg-white hover:bg-gray-100 text-gray-900 border-gray-300"
                      )}
                      title="প্রাপ্ত টাকা ও প্রদেয় টাকা সমান সমান করুন"
                    >
                      <span>সমান সমান</span>
                      <Check className="w-3 h-3 text-emerald-600" />
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-sm">
                    ৳
                  </span>
                  <input
                    type="number"
                    step="any"
                    placeholder={netPayable > 0 ? netPayable.toString() : "0"}
                    value={receivedAmount}
                    onChange={(e) => {
                      const val = e.target.value;
                      setReceivedAmount(val);
                      if (val === "0") {
                        setIsFullDueMode(true);
                      } else if (parseFloat(val) > 0) {
                        setIsFullDueMode(false);
                      }
                    }}
                    className={cn(
                      "w-full pl-8 pr-4 py-3 rounded-xl border-2 text-xl font-black font-mono transition-all outline-none",
                      isFullDue
                        ? "bg-amber-50/60 border-amber-500 text-amber-950 focus:border-amber-600"
                        : "bg-white border-gray-300 text-gray-900 focus:outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
                    )}
                  />
                </div>

                {/* Quick Helper Strip */}
                {netPayable > 0 && (
                  <div className="flex items-center gap-2 pt-0.5 text-xs">
                    <button
                      type="button"
                      onClick={handleAutoFullDue}
                      className={cn(
                        "px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer flex items-center gap-1",
                        isFullDue
                          ? "bg-amber-600 text-white border-amber-600"
                          : "bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100"
                      )}
                    >
                      <span>🏷️ সম্পূর্ণ বাকি সেল (Full Due)</span>
                    </button>
                    {receivedAmount !== "" && (
                      <button
                        type="button"
                        onClick={() => {
                          setReceivedAmount("");
                          setIsFullDueMode(false);
                        }}
                        className="text-[11px] text-gray-400 hover:text-gray-700 underline cursor-pointer ml-auto"
                      >
                        ক্লিয়ার
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* LIVE BALANCING STATUS BANNER ("সমান সমান হচ্ছে কিনা") */}
              <div className="pt-1">
                {totalSlipsAmount === 0 ? (
                  <div className="p-3.5 rounded-2xl bg-white text-gray-400 text-xs font-semibold text-center border border-dashed border-gray-200">
                    স্লিপের টাকার পরিমাণ ইনপুট দিলে সমান সমান বা বাকি স্ট্যাটাস দেখা যাবে
                  </div>
                ) : isFullDue ? (
                  <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-500 text-gray-900 space-y-1.5 shadow-2xs animate-in fade-in">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 font-black text-sm text-amber-900">
                        <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
                        <span>⚠️ সম্পূর্ণ বাকিতে বিক্রয় (100% Full Due Sale)</span>
                      </div>
                      <span className="text-[10px] font-black uppercase bg-amber-200 text-amber-900 px-2.5 py-0.5 rounded-full border border-amber-300">
                        বাকি: ৳{netPayable.toLocaleString()}
                      </span>
                    </div>
                    <p className="text-xs text-amber-950 font-medium leading-relaxed">
                      কাস্টমার থেকে নগদ কোনো টাকা গ্রহণ করা হচ্ছে না (নগদ জমা: ৳০)। সম্পূর্ণ <strong>৳{netPayable.toLocaleString()}</strong> কাস্টমারের বকেয়া বাকি হিসেবে সংরক্ষিত হবে।
                    </p>
                    {!customerName && (
                      <div className="text-[11px] text-amber-900 bg-amber-100/90 px-2.5 py-1.5 rounded-xl flex items-center gap-1.5 font-bold mt-1">
                        <Info className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>পরামর্শ: কাস্টমারের নাম বা মোবাইল নম্বর দিন যাতে কাস্টমার লেজার খাতায় সহজে হিসাব পাওয়া যায়।</span>
                      </div>
                    )}
                  </div>
                ) : isBalanced ? (
                  <div className="p-4 rounded-2xl bg-white border-2 border-emerald-500 text-gray-900 space-y-1 shadow-2xs animate-in fade-in">
                    <div className="flex items-center gap-2 font-black text-sm text-emerald-700">
                      <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                      <span>✓ সম্পূর্ণ সমান সমান (100% Balanced)</span>
                    </div>
                    <p className="text-xs text-gray-600 leading-relaxed">
                      প্রদেয় বিল (৳{netPayable.toLocaleString()}) এবং প্রাপ্ত টাকা (৳{effectiveReceivedNum.toLocaleString()}) হুবহু সমান সমান পরিশোধ হয়েছে!
                    </p>
                  </div>
                ) : isShort ? (
                  <div className="p-4 rounded-2xl bg-white border-2 border-amber-500 text-gray-900 space-y-1 shadow-2xs animate-in fade-in">
                    <div className="flex items-center gap-2 font-black text-sm text-amber-700">
                      <AlertCircle className="w-5 h-5 text-amber-600" />
                      <span>আংশিক বাকি / শর্ট: ৳ {Math.abs(diff).toLocaleString()}</span>
                    </div>
                    <p className="text-xs text-gray-600 leading-relaxed">
                      প্রাপ্ত নগদ ৳{effectiveReceivedNum.toLocaleString()}। অবশিষ্ট ৳{Math.abs(diff).toLocaleString()} কাস্টমারের বাকি হিসেবে সংরক্ষিত হবে।
                    </p>
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-white border-2 border-gray-400 text-gray-900 space-y-1 shadow-2xs animate-in fade-in">
                    <div className="flex items-center gap-2 font-black text-sm text-gray-900">
                      <Info className="w-5 h-5 text-gray-700" />
                      <span>ফেরত প্রদান: ৳ {diff.toLocaleString()}</span>
                    </div>
                    <p className="text-xs text-gray-600 leading-relaxed">
                      কাস্টমারকে অতিরিক্ত ৳{diff.toLocaleString()} ফেরত দিতে হবে।
                    </p>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  disabled={isSubmitting || totalSlipsAmount <= 0}
                  onClick={handleSaveCounterSale}
                  className={cn(
                    "w-full py-4 disabled:opacity-40 rounded-2xl font-black text-base transition-all shadow-sm active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer",
                    isFullDue
                      ? "bg-amber-600 hover:bg-amber-700 text-white shadow-amber-200"
                      : "bg-gray-900 hover:bg-black text-white"
                  )}
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw className="w-5 h-5 animate-spin" />
                      <span>সংরক্ষণ হচ্ছে...</span>
                    </>
                  ) : isFullDue ? (
                    <>
                      <AlertCircle className="w-5 h-5" />
                      <span>সম্পূর্ণ বাকিতে সংরক্ষণ করুন (৳{netPayable.toLocaleString()} বাকি)</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-5 h-5" />
                      <span>কাউন্টার সেল সংরক্ষণ করুন</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={resetForm}
                  className="w-full py-2.5 bg-white hover:bg-gray-50 text-gray-700 rounded-xl text-xs font-bold border border-gray-200 transition-all cursor-pointer text-center"
                >
                  ফর্ম রিসেট করুন (নতুন কাস্টমার)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 1B: BARCODE SCAN & CLOTH MEASUREMENT POS ("স্ক্যান ও গজ/গিরা সেল") ================= */}
      {activeTab === "scanSale" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Side: Barcode Scanner, Quick Catalog & গজ/গিরা Measurement Desk */}
          <div className="lg:col-span-7 space-y-5">
            <div className="bg-white rounded-3xl p-5 sm:p-6 border border-gray-200 shadow-sm space-y-5">
              {/* Top Sale ID & Live Date/Time Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-gray-100">
                <div className="flex items-center gap-2.5">
                  <span className="p-2 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-200">
                    <ScanLine className="w-4 h-4" />
                  </span>
                  <div>
                    <h3 className="text-sm sm:text-base font-black text-gray-900">
                      বারকোড স্ক্যান ও গজ/গিরা বিক্রয় কেন্দ্র
                    </h3>
                    <p className="text-[11px] text-gray-500">
                      বারকোড স্ক্যান করুন অথবা প্রোডাক্ট বেছে গজ ও গিরা (১ গজ = ১৬ গিরা) ও দর নির্ধারণ করুন
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-black font-mono bg-gray-100 text-gray-900 px-3 py-1.5 rounded-xl border border-gray-200">
                    {saleId}
                  </span>
                  {!isManualTime ? (
                    <button
                      type="button"
                      onClick={() => setIsManualTime(true)}
                      className="text-[11px] font-bold text-gray-600 bg-white border border-gray-200 px-2.5 py-1.5 rounded-xl hover:bg-gray-50 cursor-pointer"
                    >
                      {format(currentDateTime, "dd MMM • hh:mm a")}
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="date"
                        value={customDate}
                        onChange={e => setCustomDate(e.target.value)}
                        className="px-2 py-1 text-xs font-bold bg-white rounded-lg border border-gray-300"
                      />
                      <button
                        type="button"
                        onClick={() => setIsManualTime(false)}
                        className="text-[10px] font-bold text-indigo-600 underline cursor-pointer"
                      >
                        লাইভ
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Barcode Scan Input + Camera Button */}
              <div className="space-y-2.5">
                <label className="text-xs font-black text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5 text-indigo-600" />
                  <span>বারকোড স্ক্যান / পণ্যের নাম লিখে খুঁজুন</span>
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <ScanLine className="w-4 h-4 text-indigo-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      ref={scanInputRef}
                      type="text"
                      value={scanCodeInput}
                      onChange={e => {
                        const val = e.target.value;
                        setScanCodeInput(val);
                        setScanNotice(null);
                        const exactMatch = productsList.find(
                          p => p.barcode && p.barcode.trim().toLowerCase() === val.trim().toLowerCase()
                        );
                        if (exactMatch && val.trim().length >= 6) {
                          selectProductForScan(exactMatch);
                          setScanCodeInput("");
                        }
                      }}
                      onKeyDown={e => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleBarcodeLookup();
                        }
                      }}
                      placeholder="বারকোড স্ক্যান করুন (যেমন: 2600001234) অথবা কাপড়ের নাম লিখুন..."
                      className="w-full pl-10 pr-4 py-3 bg-white rounded-2xl border-2 border-indigo-200 text-sm font-mono font-bold text-gray-900 placeholder:font-sans placeholder:font-medium placeholder:text-gray-400 focus:outline-none focus:border-indigo-600"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleBarcodeLookup()}
                    className="px-4 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer shadow-xs shrink-0"
                  >
                    <Search className="w-4 h-4" />
                    <span>খুঁজুন</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCameraScanner(true)}
                    className="px-4 py-3 bg-white hover:bg-gray-50 text-gray-800 border border-gray-300 rounded-2xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs shrink-0"
                    title="ক্যামেরা দিয়ে বারকোড স্ক্যান করুন"
                  >
                    <Camera className="w-4 h-4 text-indigo-600" />
                    <span>ক্যামেরা</span>
                  </button>
                </div>

                {scanNotice && (
                  <div
                    className={cn(
                      "px-3.5 py-2 rounded-xl text-xs font-bold border",
                      scanNotice.type === "error"
                        ? "bg-rose-50 text-rose-700 border-rose-200"
                        : "bg-indigo-50 text-indigo-800 border-indigo-200"
                    )}
                  >
                    {scanNotice.text}
                  </div>
                )}

                {/* Quick Filtered Inventory Chips / Dropdown List */}
                <div className="bg-slate-50/80 border border-slate-200 rounded-2xl p-2.5 max-h-48 overflow-y-auto divide-y divide-slate-200/70">
                  {productsList
                    .filter(p => {
                      const q = scanCodeInput.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        (p.barcode || "").toLowerCase().includes(q) ||
                        (p.name || "").toLowerCase().includes(q) ||
                        (p.category || "").toLowerCase().includes(q) ||
                        (p.subCategory || "").toLowerCase().includes(q)
                      );
                    })
                    .slice(0, 12)
                    .map(prod => {
                      const unitCost = prod.landedCostPrice ?? prod.lastPurchasePrice ?? 0;
                      const sellRate = prod.sellingPrice ?? unitCost;
                      const isSelected = selectedScanProduct?.id === prod.id;
                      return (
                        <button
                          key={prod.id}
                          type="button"
                          onClick={() => selectProductForScan(prod)}
                          className={cn(
                            "w-full p-2.5 text-left flex flex-wrap items-center justify-between gap-2 rounded-xl transition-colors cursor-pointer",
                            isSelected ? "bg-indigo-100/80" : "hover:bg-white"
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-extrabold text-xs text-gray-900">{prod.name}</span>
                              {prod.barcode && (
                                <span className="text-[10px] font-mono bg-white border border-gray-200 px-1.5 py-0.5 rounded text-gray-600">
                                  {prod.barcode}
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-gray-500">
                              {prod.category}{prod.subCategory ? ` • ${prod.subCategory}` : ""} • স্টক: <strong className={prod.stock <= 5 ? "text-rose-600" : "text-emerald-700"}>{prod.stock} {getUnitLabelBn(prod.unit)}</strong>
                            </span>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="block text-xs font-black font-mono text-indigo-700">
                              ৳{sellRate.toLocaleString()} / {getUnitLabelBn(prod.unit)}
                            </span>
                            <span className="block text-[10px] font-mono text-gray-400">
                              কেনা+খরচ: ৳{unitCost.toLocaleString()}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  {productsList.length === 0 && (
                    <div className="p-4 text-center text-xs text-gray-400">
                      ইনভেন্টরিতে এখনো কোনো পণ্য নেই। নতুন পণ্য ক্রয় করলে বারকোডসহ পণ্য যুক্ত হবে।
                    </div>
                  )}
                </div>
              </div>

              {/* Selected Product & গজ / গিরা Calculator Panel */}
              {selectedScanProduct && currentScanCalc && (
                <div className="p-4 sm:p-5 rounded-2xl border-2 border-indigo-500 bg-indigo-50/30 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-indigo-200/70 pb-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded-lg bg-indigo-600 text-white text-[10px] font-black uppercase">
                          সিলেক্টেড পণ্য
                        </span>
                        <h4 className="font-black text-base text-gray-900">
                          {selectedScanProduct.name}
                        </h4>
                      </div>
                      <p className="text-xs text-gray-600 mt-1">
                        স্টক আছে: <strong className="font-mono text-emerald-700">{selectedScanProduct.stock} {getUnitLabelBn(selectedScanProduct.unit)}</strong>
                        {" • "}আসল খরচ: <strong className="font-mono text-gray-900">৳{selectedUnitCost.toLocaleString()}</strong>
                        {selectedScanProduct.sellingPrice ? (
                          <>
                            {" • "}নির্ধারিত বিক্রয় দর: <strong className="font-mono text-indigo-700">৳{selectedScanProduct.sellingPrice.toLocaleString()}</strong>
                          </>
                        ) : null}
                      </p>
                    </div>
                    {selectedScanProduct.barcode && (
                      <div className="bg-white p-1.5 rounded-xl border border-gray-200">
                        <BarcodeDisplay code={selectedScanProduct.barcode} height={28} showText />
                      </div>
                    )}
                  </div>

                  {/* Measure Mode Switcher */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-black text-gray-700">মাপার পদ্ধতি (Unit Mode):</span>
                    <div className="flex p-0.5 bg-white rounded-xl border border-indigo-200 text-xs font-bold">
                      <button
                        type="button"
                        onClick={() => setMeasureMode("cloth")}
                        className={cn(
                          "px-3 py-1.5 rounded-lg cursor-pointer transition-all",
                          measureMode === "cloth" ? "bg-indigo-600 text-white shadow-2xs" : "text-gray-600 hover:text-gray-900"
                        )}
                      >
                        গজ ও গিরা (১ গজ = ১৬ গিরা)
                      </button>
                      <button
                        type="button"
                        onClick={() => setMeasureMode("unit")}
                        className={cn(
                          "px-3 py-1.5 rounded-lg cursor-pointer transition-all",
                          measureMode === "unit" ? "bg-indigo-600 text-white shadow-2xs" : "text-gray-600 hover:text-gray-900"
                        )}
                      >
                        সাধারণ সংখ্যা ({getUnitLabelBn(selectedScanProduct.unit)})
                      </button>
                    </div>
                  </div>

                  {/* Yard / Gira / Manual Qty & Selling Rate Inputs */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {measureMode === "cloth" ? (
                      <>
                        <div>
                          <label className="block text-xs font-bold text-gray-700 mb-1">
                            কত গজ (Yards)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={scanYards}
                            onChange={e => setScanYards(e.target.value)}
                            className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-indigo-300 text-base font-black font-mono text-gray-900 focus:outline-none focus:border-indigo-600"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-gray-700 mb-1">
                            কত গিরা (০–১৫ গিরা)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={scanGira}
                            onChange={e => setScanGira(e.target.value)}
                            className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-indigo-300 text-base font-black font-mono text-gray-900 focus:outline-none focus:border-indigo-600"
                          />
                        </div>
                      </>
                    ) : (
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-bold text-gray-700 mb-1">
                          পরিমাণ ({getUnitLabelBn(selectedScanProduct.unit)})
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={scanManualQty}
                          onChange={e => setScanManualQty(e.target.value)}
                          className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-indigo-300 text-base font-black font-mono text-gray-900 focus:outline-none focus:border-indigo-600"
                        />
                      </div>
                    )}

                    {/* Selling Rate per Yard / Unit */}
                    <div>
                      <label className="block text-xs font-bold text-gray-700 mb-1">
                        ১ {measureMode === "cloth" ? "গজের" : getUnitLabelBn(selectedScanProduct.unit) + " এর"} বিক্রয় দর (৳)
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-sm">৳</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={scanRateInput}
                          onChange={e => setScanRateInput(e.target.value)}
                          placeholder="দর লিখুন"
                          className="w-full pl-7 pr-3 py-2.5 bg-white rounded-xl border-2 border-indigo-400 text-base font-black font-mono text-indigo-900 focus:outline-none focus:border-indigo-700"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Quick Gira Fraction Buttons */}
                  {measureMode === "cloth" && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-gray-500 font-bold mr-1">দ্রুত গিরা:</span>
                      {[
                        { label: "০ গিরা", g: "0" },
                        { label: "৪ গিরা (¼ গজ)", g: "4" },
                        { label: "৮ গিরা (½ গজ)", g: "8" },
                        { label: "১২ গিরা (¾ গজ)", g: "12" },
                      ].map(preset => (
                        <button
                          key={preset.g}
                          type="button"
                          onClick={() => setScanGira(preset.g)}
                          className={cn(
                            "px-2.5 py-1 rounded-lg font-bold border cursor-pointer transition-all",
                            scanGira === preset.g
                              ? "bg-indigo-600 text-white border-indigo-600"
                              : "bg-white text-gray-700 border-gray-200 hover:bg-indigo-50"
                          )}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Live Item Price & Profit Preview + Add to Cart Button */}
                  <div className="bg-white rounded-2xl p-3.5 border border-indigo-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="text-xs font-bold text-gray-600">
                        মোট মাপ: <strong className="text-gray-900">{currentScanCalc.formattedMeasure}</strong>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-sm font-black font-mono text-gray-900">
                          মোট দাম: ৳{currentScanCalc.lineTotal.toLocaleString()}
                        </span>
                        <span
                          className={cn(
                            "text-xs font-black font-mono px-2 py-0.5 rounded-lg border",
                            currentScanCalc.lineProfit >= 0
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-rose-50 text-rose-700 border-rose-200"
                          )}
                        >
                          সম্ভাব্য লাভ: ৳{currentScanCalc.lineProfit.toLocaleString()}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleAddScanItemToCart}
                      className="w-full sm:w-auto px-5 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 cursor-pointer shadow-sm active:scale-[0.98]"
                    >
                      <ShoppingCart className="w-4 h-4" />
                      <span>বিলে যোগ করুন</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Customer Info & Payment Method Card for Scan Sale */}
            <div className="bg-white rounded-3xl p-5 sm:p-6 border border-gray-200 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black uppercase text-gray-600 tracking-wider flex items-center gap-1.5">
                  <UserCircle className="w-4 h-4 text-gray-700" />
                  <span>কাস্টমার ও পেমেন্ট মাধ্যম (ঐচ্ছিক)</span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowCustomerDropdownInEntry(!showCustomerDropdownInEntry)}
                  className="text-xs font-bold text-gray-800 bg-white hover:bg-gray-100 border border-gray-300 px-3 py-1.5 rounded-xl flex items-center gap-1.5 cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>কাস্টমার খুঁজুন ({customersList.length})</span>
                </button>
              </div>

              {showCustomerDropdownInEntry && (
                <div className="p-3 bg-slate-50 rounded-2xl border border-gray-200 space-y-2">
                  <input
                    type="text"
                    placeholder="নাম বা মোবাইল দিয়ে খুঁজুন..."
                    value={customerSearchQueryInEntry}
                    onChange={e => setCustomerSearchQueryInEntry(e.target.value)}
                    className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs"
                  />
                  <div className="max-h-36 overflow-y-auto divide-y divide-gray-100 bg-white rounded-xl border border-gray-200">
                    {customersList
                      .filter(c => {
                        if (!customerSearchQueryInEntry.trim()) return true;
                        const q = customerSearchQueryInEntry.toLowerCase();
                        return c.name.toLowerCase().includes(q) || (c.phone && c.phone.includes(q));
                      })
                      .slice(0, 8)
                      .map(cust => (
                        <button
                          key={cust.id}
                          type="button"
                          onClick={() => {
                            setCustomerName(cust.name);
                            setCustomerPhone(cust.phone || "");
                            setCustomerAddress(cust.address || "");
                            setSelectedCustomerId(cust.id || "");
                            setShowCustomerDropdownInEntry(false);
                          }}
                          className="w-full p-2 text-left hover:bg-gray-50 flex items-center justify-between text-xs cursor-pointer"
                        >
                          <span className="font-bold text-gray-900">{cust.name} {cust.phone ? `(${cust.phone})` : ""}</span>
                          <span className="font-mono text-[11px] font-bold text-amber-800">
                            {cust.totalDue > 0 ? `বাকি: ৳${cust.totalDue.toLocaleString()}` : "পরিশোধিত"}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  type="text"
                  placeholder="কাস্টমার নাম"
                  value={customerName}
                  onChange={e => setCustomerName(e.target.value)}
                  className="px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs"
                />
                <input
                  type="tel"
                  placeholder="মোবাইল নং"
                  value={customerPhone}
                  onChange={e => setCustomerPhone(e.target.value)}
                  className="px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-mono"
                />
                <select
                  value={paymentMethod}
                  onChange={e => setPaymentMethod(e.target.value)}
                  className="px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-bold cursor-pointer"
                >
                  <option value="Cash">ক্যাশ (Cash Drawer)</option>
                  {banks.map(b => (
                    <option key={b.id} value={b.name}>{b.name}</option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="নোট / ঠিকানা"
                  value={saleNotes}
                  onChange={e => setSaleNotes(e.target.value)}
                  className="px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs"
                />
              </div>
            </div>
          </div>

          {/* Right Side: Scanned Cart Items + Discount + Balancing Checkout */}
          <div className="lg:col-span-5 space-y-5">
            <div className="bg-white rounded-3xl p-5 sm:p-6 border border-gray-200 shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <div className="flex items-center gap-2">
                  <ShoppingBag className="w-5 h-5 text-indigo-600" />
                  <h3 className="font-black text-base text-gray-900">
                    বিক্রয় কার্ট ({scanCartItems.length} টি আইটেম)
                  </h3>
                </div>
                {scanCartItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setScanCartItems([])}
                    className="text-xs font-bold text-rose-600 hover:underline cursor-pointer"
                  >
                    সব মুছুন
                  </button>
                )}
              </div>

              {/* Cart Items List */}
              {scanCartItems.length === 0 ? (
                <div className="py-10 text-center bg-slate-50 rounded-2xl border border-dashed border-gray-300 space-y-1.5">
                  <Package className="w-7 h-7 text-gray-400 mx-auto" />
                  <p className="text-xs font-bold text-gray-500">
                    বাম পাশ থেকে বারকোড স্ক্যান বা পণ্য সিলেক্ট করে &ldquo;বিলে যোগ করুন&rdquo; চাপুন
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {scanCartItems.map((item, idx) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-2xl bg-slate-50 border border-gray-200 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-xs font-black text-gray-900">
                          {idx + 1}. {item.productName}
                        </div>
                        <div className="text-[11px] text-gray-600 font-medium">
                          {item.formattedMeasure} × <span className="font-mono font-bold">৳{item.sellingRate.toLocaleString()}</span>
                        </div>
                        <div className="text-[10px] font-mono text-emerald-700 font-bold">
                          খরচ: ৳{item.lineCost.toLocaleString()} • লাভ: ৳{item.lineProfit.toLocaleString()}
                        </div>
                      </div>
                      <div className="text-right shrink-0 flex items-center gap-2">
                        <span className="font-mono font-black text-sm text-gray-900">
                          ৳{item.lineTotal.toLocaleString()}
                        </span>
                        <button
                          type="button"
                          onClick={() => setScanCartItems(prev => prev.filter(c => c.id !== item.id))}
                          className="p-1 text-gray-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer"
                          title="আইটেম সরান"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Subtotal, Cost & Net Profit KPI */}
              <div className="p-4 rounded-2xl bg-indigo-50/50 border border-indigo-200 space-y-2">
                <div className="flex justify-between text-xs text-gray-600 font-bold">
                  <span>মোট পণ্য মূল্য:</span>
                  <span className="font-mono text-gray-900">৳ {scanCartSubtotal.toLocaleString()}</span>
                </div>
                {computedDiscountAmount > 0 && (
                  <div className="flex justify-between text-xs text-rose-600 font-bold">
                    <span>ছাড় ({computedDiscountPercent}%):</span>
                    <span className="font-mono">- ৳ {computedDiscountAmount.toLocaleString()}</span>
                  </div>
                )}
                <div className="flex justify-between items-center pt-1.5 border-t border-indigo-200">
                  <span className="text-xs font-black text-gray-900">সর্বমোট প্রদেয় (Net Bill):</span>
                  <span className="text-xl font-black font-mono text-gray-900">
                    ৳ {netPayable.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between text-[11px] pt-1 border-t border-dashed border-indigo-200">
                  <span className="text-gray-500 font-bold">মোট আসল খরচ: <strong className="font-mono text-gray-800">৳{scanCartCostTotal.toLocaleString()}</strong></span>
                  <span className={cn("font-mono font-black", scanNetProfit >= 0 ? "text-emerald-700" : "text-rose-700")}>
                    নিট লাভ: ৳{scanNetProfit.toLocaleString()}
                  </span>
                </div>
              </div>

              {/* Discount Controls */}
              <div className="p-3.5 rounded-2xl border border-gray-200 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-gray-700">
                  <span className="flex items-center gap-1"><Tag className="w-3.5 h-3.5" /> ছাড় / ডিসকাউন্ট</span>
                  <div className="flex bg-gray-100 p-0.5 rounded-lg text-[11px]">
                    <button
                      type="button"
                      onClick={() => setDiscountType("amount")}
                      className={cn("px-2 py-0.5 rounded cursor-pointer", discountType === "amount" ? "bg-white font-black shadow-2xs" : "text-gray-500")}
                    >
                      ৳ টাকায়
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiscountType("percent")}
                      className={cn("px-2 py-0.5 rounded cursor-pointer", discountType === "percent" ? "bg-white font-black shadow-2xs" : "text-gray-500")}
                    >
                      % শতকরা
                    </button>
                  </div>
                </div>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={discountInput}
                  onChange={e => setDiscountInput(e.target.value)}
                  placeholder={discountType === "amount" ? "ছাড়ের পরিমাণ (৳)" : "ছাড়ের হার (%)"}
                  className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-mono font-bold"
                />
              </div>

              {/* Cash / Full Due Mode & Received Amount */}
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-gray-100 rounded-xl border border-gray-200 text-xs font-bold">
                  <button
                    type="button"
                    onClick={handleAutoEqual}
                    className={cn(
                      "py-2 rounded-lg cursor-pointer transition-all",
                      !isFullDue ? "bg-white text-emerald-700 shadow-2xs font-black" : "text-gray-600"
                    )}
                  >
                    নগদ / সমান সমান
                  </button>
                  <button
                    type="button"
                    onClick={handleAutoFullDue}
                    className={cn(
                      "py-2 rounded-lg cursor-pointer transition-all",
                      isFullDue ? "bg-amber-600 text-white shadow-2xs font-black" : "text-amber-800"
                    )}
                  >
                    ১০০% সম্পূর্ণ বাকি
                  </button>
                </div>

                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-sm">৳</span>
                  <input
                    type="number"
                    step="any"
                    placeholder={netPayable > 0 ? netPayable.toString() : "0"}
                    value={receivedAmount}
                    onChange={e => {
                      const val = e.target.value;
                      setReceivedAmount(val);
                      if (val === "0") setIsFullDueMode(true);
                      else if (parseFloat(val) > 0) setIsFullDueMode(false);
                    }}
                    className="w-full pl-8 pr-24 py-3 rounded-xl border-2 border-gray-300 text-lg font-black font-mono text-gray-900 focus:outline-none focus:border-indigo-600"
                  />
                  <button
                    type="button"
                    onClick={handleAutoEqual}
                    className="absolute right-2 top-1/2 -translate-y-1/2 px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold cursor-pointer"
                  >
                    সমান সমান
                  </button>
                </div>

                {netPayable > 0 && (
                  <div className={cn(
                    "p-2.5 rounded-xl border text-xs font-bold",
                    isFullDue ? "bg-amber-50 border-amber-300 text-amber-900"
                      : isBalanced ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                      : isShort ? "bg-amber-50 border-amber-200 text-amber-800"
                      : "bg-slate-50 border-gray-200 text-gray-800"
                  )}>
                    {isFullDue
                      ? `⚠️ সম্পূর্ণ বাকি: ৳${netPayable.toLocaleString()}`
                      : isBalanced
                      ? "✓ সম্পূর্ণ সমান সমান পরিশোধ"
                      : isShort
                      ? `আংশিক বাকি থাকবে: ৳${Math.abs(diff).toLocaleString()}`
                      : `কাস্টমারকে ফেরত: ৳${diff.toLocaleString()}`}
                  </div>
                )}
              </div>

              {/* Save Scan Sale Action */}
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={isSubmitting || scanCartItems.length === 0}
                  onClick={handleSaveScanSale}
                  className={cn(
                    "w-full py-4 disabled:opacity-40 rounded-2xl font-black text-sm transition-all shadow-sm active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer",
                    isFullDue ? "bg-amber-600 hover:bg-amber-700 text-white" : "bg-indigo-600 hover:bg-indigo-700 text-white"
                  )}
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>সংরক্ষণ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>বিক্রয় সম্পন্ন ও স্টক আপডেট করুন</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={resetForm}
                  className="w-full py-2 bg-white hover:bg-gray-50 text-gray-700 rounded-xl text-xs font-bold border border-gray-200 cursor-pointer"
                >
                  রিসেট করুন
                </button>
              </div>
            </div>
          </div>

          {/* Camera Barcode Scanner Modal */}
          {showCameraScanner && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
              <div className="bg-white rounded-3xl max-w-md w-full p-5 space-y-4 shadow-2xl">
                <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Camera className="w-5 h-5 text-indigo-600" />
                    <h4 className="font-black text-sm text-gray-900">ক্যামেরা বারকোড স্ক্যানার</h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCameraScanner(false)}
                    className="p-1.5 rounded-lg text-gray-400 hover:text-gray-900 hover:bg-gray-100 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="rounded-2xl overflow-hidden bg-slate-900 aspect-video flex items-center justify-center">
                  <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                </div>
                <p className="text-xs font-bold text-center text-gray-600">
                  {cameraStatusText || "ক্যামেরা প্রস্তুত হচ্ছে..."}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 2: COUNTER SALES REGISTER & DAILY TALLY ================= */}
      {activeTab === "register" && (
        <div className="space-y-6">
          {/* Daily Tally Summary Bento Cards */}
          <div className="grid grid-cols-1 min-[440px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3.5">
            {/* Card 1: Today's Total Counter Sales */}
            <div className="bg-white p-5 rounded-3xl border border-gray-200 shadow-sm space-y-2 kpi-card">
              <span className="text-[11px] font-black uppercase text-gray-400 tracking-wider block">
                ফিল্টারকৃত মোট সেল
              </span>
              <div className="kpi-value-dense font-black font-mono text-gray-900">
                ৳ {dailyTotalSales.toLocaleString()}
              </div>
              <p className="text-xs text-gray-400">
                মোট {filteredSales.length} টি অর্ডারে সর্বমোট বিক্রয়
              </p>
            </div>

            {/* Card 2: Cash Received */}
            <div className="bg-white p-5 rounded-3xl border border-gray-200 shadow-sm space-y-2 kpi-card">
              <span className="text-[11px] font-black uppercase text-gray-400 tracking-wider block">
                প্রাপ্ত ক্যাশ/পেমেন্ট (Cash In)
              </span>
              <div className="kpi-value-dense font-black font-mono text-emerald-700">
                ৳ {dailyTotalReceived.toLocaleString()}
              </div>
              <p className="text-xs text-gray-400">
                কাউন্টার ক্যাশ ড্রয়ারে মোট প্রাপ্তি
              </p>
            </div>

            {/* Card 3: Full Due Sales */}
            <div 
              onClick={() => setSalesFilterType("fullDue")}
              className="bg-white p-5 rounded-3xl border border-amber-300 bg-amber-50/30 shadow-sm space-y-2 cursor-pointer hover:bg-amber-50 hover:border-amber-400 transition-all kpi-card"
              title="সম্পূর্ণ বাকি সেলগুলো দেখতে ক্লিক করুন"
            >
              <span className="text-[11px] font-black uppercase text-amber-800 tracking-wider flex flex-wrap items-center justify-between gap-1">
                <span className="flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>সম্পূর্ণ বাকি সেল (Full Due)</span>
                </span>
                <span className="text-[9px] bg-amber-200 text-amber-900 font-extrabold px-1.5 py-0.5 rounded shrink-0">
                  ফিল্টার 🔍
                </span>
              </span>
              <div className="kpi-value-dense font-black font-mono text-amber-900">
                ৳ {dailyFullDueAmount.toLocaleString()}
              </div>
              <p className="text-xs text-amber-700 font-medium">
                {dailyFullDueSales.length} টি সেল ১০০% সম্পূর্ণ বাকিতে (ক্লিক করে দেখুন)
              </p>
            </div>

            {/* Card 4: Total Slips Logged */}
            <div className="bg-white p-5 rounded-3xl border border-gray-200 shadow-sm space-y-2 kpi-card">
              <span className="text-[11px] font-black uppercase text-gray-400 tracking-wider block">
                মোট স্লিপ সংখ্যা (Slips)
              </span>
              <div className="kpi-value-dense font-black font-mono text-gray-900">
                {dailyTotalSlipsCount} টি
              </div>
              <p className="text-xs text-gray-400">
                গড়ে প্রতি কাস্টমারে {filteredSales.length > 0 ? (dailyTotalSlipsCount / filteredSales.length).toFixed(1) : 0} টি স্লিপ
              </p>
            </div>

            {/* Card 5: Daily Balance / Tally Status */}
            <div className="bg-white p-5 rounded-3xl border border-gray-200 shadow-sm space-y-2 kpi-card min-[440px]:col-span-2 md:col-span-1">
              <span className="text-[11px] font-black uppercase text-gray-400 tracking-wider block">
                ক্যাশ ও স্লিপ সমীকরণ
              </span>
              <div className={cn(
                "text-lg font-black flex items-center gap-1.5",
                isDailyTallyBalanced 
                  ? "text-emerald-700"
                  : "text-amber-700"
              )}>
                {isDailyTallyBalanced ? (
                  <>
                    <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />
                    <span>১০০% সমান সমান ✓</span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-5 h-5 shrink-0 text-amber-600" />
                    <span>মোট বকেয়া: ৳{dailyTotalDueAmount.toLocaleString()}</span>
                  </>
                )}
              </div>
              <p className="text-xs text-gray-400">
                {dailyBalancedSalesCount} / {filteredSales.length} টি সেল পরিশোধিত
              </p>
            </div>
          </div>

          {/* Filter Bar with Type Switcher */}
          <div className="bg-white p-4 rounded-2xl border border-gray-200 shadow-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {/* Type Switcher Pills */}
              <div className="flex p-1 bg-gray-100 rounded-xl border border-gray-200 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setSalesFilterType("all")}
                  className={cn(
                    "px-3 py-1.5 rounded-lg transition-all cursor-pointer",
                    salesFilterType === "all" ? "bg-white text-gray-900 shadow-2xs font-black" : "text-gray-500 hover:text-gray-900"
                  )}
                >
                  সবগুলো
                </button>
                <button
                  type="button"
                  onClick={() => setSalesFilterType("balanced")}
                  className={cn(
                    "px-3 py-1.5 rounded-lg transition-all cursor-pointer",
                    salesFilterType === "balanced" ? "bg-white text-emerald-800 shadow-2xs font-black" : "text-gray-500 hover:text-gray-900"
                  )}
                >
                  সমান সমান
                </button>
                <button
                  type="button"
                  onClick={() => setSalesFilterType("due")}
                  className={cn(
                    "px-3 py-1.5 rounded-lg transition-all cursor-pointer",
                    salesFilterType === "due" ? "bg-white text-amber-800 shadow-2xs font-black" : "text-gray-500 hover:text-gray-900"
                  )}
                >
                  বাকি সেল
                </button>
                <button
                  type="button"
                  onClick={() => setSalesFilterType("fullDue")}
                  className={cn(
                    "px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1",
                    salesFilterType === "fullDue" ? "bg-amber-600 text-white shadow-2xs font-black" : "text-amber-800 hover:text-amber-950"
                  )}
                >
                  <span>⚠️ সম্পূর্ণ বাকি</span>
                </button>
              </div>

              <YearMonthFilter
                compact
                selectedYear={selectedYear}
                selectedMonth={selectedMonth}
                onYearChange={(yr) => {
                  setSelectedYear(yr);
                  setFilterDate("");
                }}
                onMonthChange={(m) => {
                  setSelectedMonth(m);
                  setFilterDate("");
                }}
              />

              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-gray-400" />
                <input
                  type="date"
                  value={filterDate}
                  onChange={e => setFilterDate(e.target.value)}
                  className="px-3 py-1.5 bg-white rounded-xl border border-gray-300 text-xs font-bold text-gray-900 focus:outline-none focus:border-gray-900"
                />
              </div>

              {filterDate && (
                <button
                  type="button"
                  onClick={() => setFilterDate("")}
                  className="text-xs text-gray-500 hover:text-gray-900 underline cursor-pointer"
                >
                  সব তারিখ
                </button>
              )}
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="সেল আইডি বা টাকার পরিমাণ খুঁজুন..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-4 py-1.5 bg-white rounded-xl border border-gray-300 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-gray-900"
              />
            </div>
          </div>

          {/* Sales Ledger Table */}
          <div className="bg-white rounded-3xl border border-gray-200 shadow-sm overflow-hidden">
            {loadingSalesList ? (
              <div className="py-20 text-center text-gray-400 text-xs font-bold">
                লোড হচ্ছে...
              </div>
            ) : filteredSales.length === 0 ? (
              <div className="py-20 text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-white border border-gray-200 flex items-center justify-center mx-auto text-gray-400 shadow-2xs">
                  <Receipt className="w-6 h-6 text-gray-600" />
                </div>
                <p className="text-sm font-bold text-gray-600">কোন কাউন্টার সেল পাওয়া যায়নি</p>
                <button
                  onClick={() => setActiveTab("entry")}
                  className="px-4 py-2 bg-gray-900 text-white rounded-xl text-xs font-bold hover:bg-black cursor-pointer shadow-xs"
                >
                  প্রথম স্লিপ এন্ট্রি দিন
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-white border-b border-gray-200 text-[11px] font-black uppercase text-gray-400 tracking-wider">
                      <th className="px-5 py-4">স্লিপ কাস্টমার আইডি ও বিবরণ</th>
                      <th className="px-5 py-4">স্লিপসমূহ (Slips Breakdown)</th>
                      <th className="px-5 py-4 text-right">সর্বমোট স্লিপ</th>
                      <th className="px-5 py-4 text-right">প্রাপ্ত টাকা</th>
                      <th className="px-5 py-4 text-center">স্ট্যাটাস</th>
                      <th className="px-5 py-4 text-center">অ্যাকশন</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-xs font-medium">
                    {filteredSales.map((sale) => (
                      <tr key={sale.id} className="hover:bg-gray-50/70 transition-colors bg-white">
                        <td className="px-5 py-4">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-black text-gray-900 text-sm">
                                {sale.saleId}
                              </span>
                              {sale.dailySerial && (
                                <span className="text-[10px] font-bold text-gray-600 bg-gray-100 px-1.5 py-0.5 rounded">
                                  #{sale.dailySerial}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-gray-400 font-medium">
                              {sale.date} • {sale.time}
                            </div>
                            {sale.customerName && (
                              <div className="text-[11px] text-gray-800 font-bold">
                                {sale.customerName}
                              </div>
                            )}
                            {sale.customerPhone && (
                              <div className="text-[10px] text-gray-500 font-mono">
                                📞 {sale.customerPhone}
                              </div>
                            )}
                            {sale.customerAddress && (
                              <div className="text-[10px] text-gray-400">
                                📍 {sale.customerAddress}
                              </div>
                            )}
                          </div>
                        </td>

                        <td className="px-5 py-4">
                          {Array.isArray(sale.soldItems) && sale.soldItems.length > 0 ? (
                            <div className="space-y-1 max-w-md">
                              <div className="flex flex-wrap gap-1.5">
                                {sale.soldItems.map((item, idx) => (
                                  <span
                                    key={item.id || idx}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-900 text-[11px] border border-indigo-200"
                                  >
                                    <span className="font-bold">{item.productName}:</span>
                                    <span>{item.formattedMeasure}</span>
                                    <strong className="font-mono">৳{item.lineTotal.toLocaleString()}</strong>
                                  </span>
                                ))}
                              </div>
                              {typeof sale.totalProfit === "number" && (
                                <span className="inline-block text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                                  নিট লাভ: ৳{sale.totalProfit.toLocaleString()}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-1.5 max-w-md">
                              {sale.slips.map((s, idx) => (
                                <span 
                                  key={idx}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white text-gray-800 text-[11px] font-mono border border-gray-200 shadow-2xs"
                                >
                                  <span className="text-gray-400">#{s.slipNo || idx + 1}:</span>
                                  <strong className="font-bold">৳{s.amount.toLocaleString()}</strong>
                                </span>
                              ))}
                            </div>
                          )}
                        </td>

                        <td className="px-5 py-4 text-right font-mono font-black text-gray-900 text-sm">
                          <div>৳ {sale.totalSlipsAmount.toLocaleString()}</div>
                          {(sale.discountAmount && sale.discountAmount > 0) ? (
                            <>
                              <div className="text-[10px] text-rose-600 font-bold">
                                ছাড়: -৳{sale.discountAmount.toLocaleString()} {sale.discountPercent ? `(${sale.discountPercent}%)` : ''}
                              </div>
                              <div className="text-[11px] text-gray-800 font-black">
                                প্রদেয়: ৳{(sale.netPayable ?? (sale.totalSlipsAmount - sale.discountAmount)).toLocaleString()}
                              </div>
                            </>
                          ) : null}
                        </td>

                        <td className="px-5 py-4 text-right font-mono font-black text-gray-800">
                          ৳ {sale.receivedAmount.toLocaleString()}
                          <div className="text-[10px] text-gray-400 font-normal">
                            {sale.paymentMethod}
                          </div>
                        </td>

                        <td className="px-5 py-4 text-center">
                          {sale.isBalanced ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-emerald-700 text-[11px] font-black border border-emerald-300 shadow-2xs">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                              <span>সমান সমান</span>
                            </span>
                          ) : (sale.isFullDue || (sale.receivedAmount === 0 && (sale.dueAmount || 0) > 0)) ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 text-[11px] font-black border border-amber-400 shadow-2xs">
                              <AlertCircle className="w-3 h-3 text-amber-600" />
                              <span>সম্পূর্ণ বাকি ৳{sale.dueAmount.toLocaleString()}</span>
                            </span>
                          ) : sale.dueAmount > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-amber-700 text-[11px] font-bold border border-amber-300 shadow-2xs">
                              <span>আংশিক বাকি ৳{sale.dueAmount.toLocaleString()}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-gray-800 text-[11px] font-bold border border-gray-300 shadow-2xs">
                              <span>ফেরত ৳{sale.changeAmount.toLocaleString()}</span>
                            </span>
                          )}
                        </td>

                        <td className="px-5 py-4 text-center">
                          <div className="flex items-center justify-center gap-1">
                            {sale.dueAmount > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const cust = customersList.find(c => 
                                    (sale.customerId && c.id === sale.customerId) || 
                                    (sale.customerPhone && c.phone && c.phone.trim() === sale.customerPhone.trim()) || 
                                    (sale.customerName && c.name.trim().toLowerCase() === sale.customerName.trim().toLowerCase())
                                  );
                                  setPaymentCustomer(cust || {
                                    id: sale.customerId || "temp",
                                    name: sale.customerName || `কাস্টমার #${sale.dailySerial}`,
                                    phone: sale.customerPhone || "",
                                    address: sale.customerAddress || "",
                                    totalPurchases: sale.netPayable || sale.totalSlipsAmount,
                                    totalPaid: sale.receivedAmount || 0,
                                    totalDue: sale.dueAmount,
                                    totalDiscount: sale.discountAmount || 0
                                  });
                                  setCollectionAmount(sale.dueAmount.toString());
                                  setIsCollectingPayment(true);
                                }}
                                className="px-2 py-1 text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-lg transition-colors cursor-pointer border border-amber-300 text-[10px] font-bold flex items-center gap-1 shrink-0"
                                title="এই বিক্রয়ের বাকি টাকা আদায় করুন"
                              >
                                <span>বাকি আদায়</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handlePrintSlip(sale)}
                              className="p-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer border border-transparent hover:border-gray-200"
                              title="Print Slip Receipt"
                            >
                              <Printer className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadSlipPdf(sale)}
                              disabled={isExportingPdf}
                              className="p-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer border border-transparent hover:border-gray-200"
                              title="Download Slip PDF"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedSaleForView(sale)}
                              className="p-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer border border-transparent hover:border-gray-200"
                              title="View Slips Details"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            {isSuperAdmin && (
                              <button
                                type="button"
                                onClick={() => promptDeleteSale(sale)}
                                className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer border border-transparent hover:border-rose-200"
                                title="সেল ডিলিট করুন (Delete Sale)"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 3: CUSTOMER DUE PROFILES & LEDGER (বাকি খাতা) ================= */}
      {activeTab === "customers" && (
        <div className="space-y-6">
          {/* Summary Bento Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-3xl border border-gray-200 shadow-sm space-y-1 kpi-card">
              <span className="text-[11px] font-black uppercase text-gray-400 tracking-wider block">
                মোট বাকিদার গ্রাহক
              </span>
              <div className="kpi-value font-black font-mono text-gray-900">
                {customersWithDue.length} জন
              </div>
              <p className="text-xs text-gray-400">
                সর্বমোট {customersList.length} জন নথিভুক্ত কাস্টমার
              </p>
            </div>

            <div className="bg-white p-5 rounded-3xl border border-gray-200 shadow-sm space-y-1 kpi-card">
              <span className="text-[11px] font-black uppercase text-gray-400 tracking-wider block">
                সর্বমোট বকেয়া / বাকি
              </span>
              <div className="kpi-value font-black font-mono text-gray-900">
                ৳ {totalOutstandingDue.toLocaleString()}
              </div>
              <p className="text-xs text-amber-700 font-bold">
                গ্রাহকদের নিকট মোট অনাদায়ী টাকা
              </p>
            </div>

            <div className="bg-white p-5 rounded-3xl border border-gray-200 shadow-sm space-y-1 kpi-card">
              <span className="text-[11px] font-black uppercase text-gray-400 tracking-wider block">
                মোট পরিশোধকৃত টাকা
              </span>
              <div className="kpi-value font-black font-mono text-gray-900">
                ৳ {totalCustomerPaid.toLocaleString()}
              </div>
              <p className="text-xs text-emerald-700 font-bold">
                কাস্টমার থেকে নগদ ও ব্যাংকে আদায়
              </p>
            </div>

            <div className="bg-white p-5 rounded-3xl border border-gray-200 shadow-sm space-y-1 kpi-card">
              <span className="text-[11px] font-black uppercase text-gray-400 tracking-wider block">
                মোট ডিসকাউন্ট / ছাড়
              </span>
              <div className="kpi-value font-black font-mono text-gray-900">
                ৳ {totalCustomerDiscount.toLocaleString()}
              </div>
              <p className="text-xs text-gray-400">
                মোট বিক্রয়ে প্রদানকৃত মোট ছাড়
              </p>
            </div>
          </div>

          {/* Filter & Search Bar */}
          <div className="bg-white p-4 rounded-2xl border border-gray-200 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="flex p-0.5 bg-gray-100 rounded-xl border border-gray-200 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setCustomerFilterStatus("all")}
                  className={cn(
                    "px-3 py-1.5 rounded-lg transition-all cursor-pointer",
                    customerFilterStatus === "all" ? "bg-white text-gray-900 shadow-2xs font-black" : "text-gray-600 hover:text-gray-900"
                  )}
                >
                  সব ({customersList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCustomerFilterStatus("due")}
                  className={cn(
                    "px-3 py-1.5 rounded-lg transition-all cursor-pointer",
                    customerFilterStatus === "due" ? "bg-white text-gray-900 shadow-2xs font-black" : "text-gray-600 hover:text-gray-900"
                  )}
                >
                  শুধু বাকি ({customersWithDue.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCustomerFilterStatus("paid")}
                  className={cn(
                    "px-3 py-1.5 rounded-lg transition-all cursor-pointer",
                    customerFilterStatus === "paid" ? "bg-white text-gray-900 shadow-2xs font-black" : "text-gray-600 hover:text-gray-900"
                  )}
                >
                  পরিশোধিত ({customersList.length - customersWithDue.length})
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="কাস্টমারের নাম, ফোন বা ঠিকানা..."
                  value={customerSearchTerm}
                  onChange={e => setCustomerSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 bg-white rounded-xl border border-gray-300 text-xs text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-gray-900"
                />
              </div>

              <button
                type="button"
                onClick={() => setIsAddingCustomerModal(true)}
                className="px-3.5 py-2 bg-gray-900 hover:bg-black text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>+ নতুন কাস্টমার প্রোফাইল</span>
              </button>
            </div>
          </div>

          {/* Customers Table */}
          <div className="bg-white rounded-3xl border border-gray-200 shadow-sm overflow-hidden">
            {filteredCustomers.length === 0 ? (
              <div className="py-20 text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-white border border-gray-200 flex items-center justify-center mx-auto text-gray-400 shadow-2xs">
                  <UserCheck className="w-6 h-6 text-gray-600" />
                </div>
                <p className="text-sm font-bold text-gray-600">কোন কাস্টমার প্রোফাইল পাওয়া যায়নি</p>
                <p className="text-xs text-gray-400">স্লিপ এন্ট্রি করার সময় বাকি থাকলে স্বয়ংক্রিয়ভাবে কাস্টমার প্রোফাইল তৈরি হবে, অথবা উপরে '+ নতুন কাস্টমার প্রোফাইল' বাটনে ক্লিক করুন</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-gray-200 text-[11px] font-black uppercase text-gray-500 tracking-wider">
                      <th className="px-5 py-4">কাস্টমার প্রোফাইল</th>
                      <th className="px-5 py-4 text-center">কেনাকাটা (Shopping)</th>
                      <th className="px-5 py-4 text-center">বাকি নেওয়া (Credit/Due)</th>
                      <th className="px-5 py-4 text-center">পরিশোধ (Payments)</th>
                      <th className="px-5 py-4 text-right">মোট ছাড়</th>
                      <th className="px-5 py-4 text-center">অ্যাকশন</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-xs font-medium">
                    {filteredCustomers.map((cust) => {
                      const purchasesCount = getCustomerPurchasesCount(cust);
                      const dueCount = getCustomerDueCount(cust);
                      const paymentsCount = getCustomerPaymentsCount(cust);

                      return (
                        <tr key={cust.id} className="hover:bg-gray-50/70 transition-colors bg-white">
                          <td className="px-5 py-4">
                            <div className="space-y-0.5">
                              <div className="font-extrabold text-sm text-gray-900 flex items-center gap-1.5">
                                <span>{cust.name}</span>
                              </div>
                              {cust.phone && (
                                <div className="text-[11px] text-gray-600 font-mono">
                                  📞 {cust.phone}
                                </div>
                              )}
                              {cust.address && (
                                <div className="text-[11px] text-gray-400">
                                  📍 {cust.address}
                                </div>
                              )}
                              {cust.lastTransactionDate && (
                                <div className="text-[10px] text-gray-400 pt-0.5">
                                  শেষ হিসাব: {cust.lastTransactionDate}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* Shopping / Purchases */}
                          <td className="px-5 py-4 text-center">
                            <div className="font-mono font-black text-gray-900 text-sm">
                              ৳ {cust.totalPurchases.toLocaleString()}
                            </div>
                            <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold font-mono border border-slate-200">
                              {purchasesCount} বার কেনাকাটা
                            </span>
                          </td>

                          {/* Credit / Due */}
                          <td className="px-5 py-4 text-center">
                            <div className="font-mono font-black text-sm">
                              {cust.totalDue > 0 ? (
                                <span className="text-amber-900 font-black">
                                  ৳ {cust.totalDue.toLocaleString()}
                                </span>
                              ) : (
                                <span className="text-emerald-700 font-bold">
                                  পরিশোধিত ✓
                                </span>
                              )}
                            </div>
                            <span className={cn(
                              "inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold font-mono border",
                              dueCount > 0 ? "bg-amber-50 text-amber-900 border-amber-200" : "bg-gray-50 text-gray-500 border-gray-200"
                            )}>
                              {dueCount} বার বাকি
                            </span>
                          </td>

                          {/* Payments Made */}
                          <td className="px-5 py-4 text-center">
                            <div className="font-mono font-bold text-emerald-700 text-sm">
                              ৳ {cust.totalPaid.toLocaleString()}
                            </div>
                            <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-900 text-[10px] font-bold font-mono border border-emerald-200">
                              {paymentsCount} বার পরিশোধ
                            </span>
                          </td>

                          <td className="px-5 py-4 text-right font-mono text-gray-600">
                            ৳ {(cust.totalDiscount || 0).toLocaleString()}
                          </td>

                          <td className="px-5 py-4 text-center">
                            <div className="flex items-center justify-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => handleStartNewPurchaseForCustomer(cust)}
                                className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-2xs transition-all flex items-center gap-1 cursor-pointer"
                                title="এই কাস্টমারের জন্য নতুন ক্রয় করুন"
                              >
                                <ShoppingBag className="w-3.5 h-3.5" />
                                <span>নতুন ক্রয়</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => setSelectedCustomerForView(cust)}
                                className="px-2.5 py-1.5 bg-white hover:bg-gray-100 text-gray-800 rounded-xl text-xs font-bold border border-gray-300 shadow-2xs transition-all flex items-center gap-1 cursor-pointer"
                                title="হিসাব খাতা ও কেনাবেচার ইতিহাস দেখুন"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>খাতা</span>
                              </button>

                              {cust.totalDue > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPaymentCustomer(cust);
                                    setCollectionAmount(cust.totalDue.toString());
                                    setIsCollectingPayment(true);
                                  }}
                                  className="px-2.5 py-1.5 bg-gray-900 hover:bg-black text-white rounded-xl text-xs font-bold shadow-2xs transition-all flex items-center gap-1 cursor-pointer"
                                  title="বাকি আদায় / পেমেন্ট রিসিভ"
                                >
                                  <DollarSign className="w-3.5 h-3.5" />
                                  <span>জমা</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => handlePrintCustomerLedger(cust)}
                                className="p-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer border border-transparent hover:border-gray-200"
                                title="পূর্ণাঙ্গ লেজার প্রিন্ট করুন"
                              >
                                <Printer className="w-4 h-4" />
                              </button>

                              <button
                                type="button"
                                onClick={() => handleDownloadCustomerLedgerPdf(cust)}
                                disabled={isExportingPdf}
                                className="p-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer border border-transparent hover:border-gray-200"
                                title="পূর্ণাঙ্গ লেজার পিডিএফ ডাউনলোড করুন"
                              >
                                <Download className="w-4 h-4" />
                              </button>

                              {isSuperAdmin && (
                                <button
                                  type="button"
                                  onClick={() => promptDeleteCustomer(cust)}
                                  className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer border border-transparent hover:border-rose-200"
                                  title="কাস্টমার প্রোফাইল মুছুন (Delete Customer Profile)"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= CUSTOMER LEDGER & PURCHASES MODAL ================= */}
      {selectedCustomerForView && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/50 backdrop-blur-2xs overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-5 sm:p-8 border border-gray-200 shadow-2xl space-y-6 my-auto max-h-[92vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-gray-200 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg sm:text-xl font-black text-gray-900">
                    {selectedCustomerForView.name} — হিসাব খাতা ও প্রোফাইল
                  </h3>
                  {selectedCustomerForView.totalDue > 0 ? (
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-50 text-amber-900 border border-amber-300">
                      বাকি: ৳{selectedCustomerForView.totalDue.toLocaleString()}
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-emerald-50 text-emerald-800 border border-emerald-300">
                      পরিশোধিত ✓
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-500 mt-0.5">
                  {selectedCustomerForView.phone ? `মোবাইল: ${selectedCustomerForView.phone}` : "কোন ফোন নম্বর নেই"}
                  {selectedCustomerForView.address ? ` • ঠিকানা: ${selectedCustomerForView.address}` : ""}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => handleStartNewPurchaseForCustomer(selectedCustomerForView)}
                  className="flex-1 sm:flex-initial px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-all"
                  title="এই কাস্টমারের জন্য নতুন ক্রয় এন্ট্রি করুন"
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  <span>+ নতুন ক্রয়</span>
                </button>

                <button
                  type="button"
                  onClick={() => handlePrintCustomerLedger(selectedCustomerForView)}
                  className="flex-1 sm:flex-initial px-3.5 py-2 bg-white hover:bg-gray-100 border border-gray-300 text-gray-800 text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs transition-all"
                  title="লেজার প্রিন্ট করুন"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>প্রিন্ট</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleDownloadCustomerLedgerPdf(selectedCustomerForView)}
                  disabled={isExportingPdf}
                  className="flex-1 sm:flex-initial px-3.5 py-2 bg-gray-900 hover:bg-black text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-all"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isExportingPdf ? "প্রস্তুত হচ্ছে..." : "PDF ডাউনলোড"}</span>
                </button>

                {selectedCustomerForView.totalDue > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentCustomer(selectedCustomerForView);
                      setCollectionAmount(selectedCustomerForView.totalDue.toString());
                      setIsCollectingPayment(true);
                    }}
                    className="flex-1 sm:flex-initial px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-all"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>বাকি জমা নিন</span>
                  </button>
                )}

                {isSuperAdmin && (
                  <button
                    type="button"
                    onClick={() => promptDeleteCustomer(selectedCustomerForView)}
                    className="p-2 text-rose-500 hover:text-rose-700 rounded-xl hover:bg-rose-50 cursor-pointer border border-transparent hover:border-rose-200 transition-colors"
                    title="এই কাস্টমার প্রোফাইলটি মুছে ফেলুন (Delete Profile)"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setSelectedCustomerForView(null)}
                  className="p-2 text-gray-400 hover:text-gray-700 rounded-xl hover:bg-gray-100 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Financial Overview Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 bg-gray-50 rounded-2xl border border-gray-200">
                <span className="text-[10px] font-black uppercase text-gray-500">মোট কেনাকাটা</span>
                <p className="text-lg font-black font-mono text-gray-900 mt-0.5">৳ {selectedCustomerForView.totalPurchases.toLocaleString()}</p>
                <span className="text-[10px] text-gray-600 font-bold block mt-1">
                  🛒 {getCustomerPurchasesCount(selectedCustomerForView)} বার কেনাকাটা
                </span>
              </div>
              <div className="p-3.5 bg-amber-50 rounded-2xl border border-amber-200">
                <span className="text-[10px] font-black uppercase text-amber-800">অবশিষ্ট বকেয়া বাকি</span>
                <p className="text-lg font-black font-mono text-amber-900 mt-0.5">৳ {selectedCustomerForView.totalDue.toLocaleString()}</p>
                <span className="text-[10px] text-amber-900 font-bold block mt-1">
                  ⚠️ {getCustomerDueCount(selectedCustomerForView)} বার বাকি
                </span>
              </div>
              <div className="p-3.5 bg-emerald-50 rounded-2xl border border-emerald-200">
                <span className="text-[10px] font-black uppercase text-emerald-800">মোট পরিশোধ</span>
                <p className="text-lg font-black font-mono text-emerald-700 mt-0.5">৳ {selectedCustomerForView.totalPaid.toLocaleString()}</p>
                <span className="text-[10px] text-emerald-900 font-bold block mt-1">
                  ✅ {getCustomerPaymentsCount(selectedCustomerForView)} বার পরিশোধ
                </span>
              </div>
              <div className="p-3.5 bg-gray-50 rounded-2xl border border-gray-200">
                <span className="text-[10px] font-black uppercase text-gray-500">মোট ছাড় / ডিসকাউন্ট</span>
                <p className="text-lg font-black font-mono text-rose-600 mt-0.5">৳ {(selectedCustomerForView.totalDiscount || 0).toLocaleString()}</p>
                <span className="text-[10px] text-gray-400 font-bold block mt-1">বিশেষ ছাড়</span>
              </div>
            </div>

            {/* Section 1: Purchases & Slips Records */}
            <div className="space-y-3">
              <h4 className="text-xs font-black uppercase tracking-wider text-gray-700 flex items-center gap-1.5">
                <Receipt className="w-4 h-4 text-gray-800" />
                <span>সকল কেনাবেচার তথ্য ও স্লিপসমূহ</span>
              </h4>

              {(() => {
                const custSales = counterSalesList.filter(s => 
                  (s.customerId && s.customerId === selectedCustomerForView.id) ||
                  (selectedCustomerForView.phone && s.customerPhone && s.customerPhone.trim() === selectedCustomerForView.phone.trim()) ||
                  (s.customerName && s.customerName.trim().toLowerCase() === selectedCustomerForView.name.trim().toLowerCase())
                );

                if (custSales.length === 0) {
                  return <div className="p-6 text-center text-xs text-gray-400 bg-gray-50 rounded-2xl border border-gray-200">কোন সেল রেকর্ড পাওয়া যায়নি</div>;
                }

                return (
                  <div className="overflow-x-auto border border-gray-200 rounded-2xl">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="bg-gray-50 border-b border-gray-200 text-[10px] font-black uppercase text-gray-500">
                          <th className="p-3">তারিখ ও সময়</th>
                          <th className="p-3">আইডি</th>
                          <th className="p-3">স্লিপের হিসাব</th>
                          <th className="p-3 text-right">মোট স্লিপ</th>
                          <th className="p-3 text-right">ছাড়</th>
                          <th className="p-3 text-right">প্রদেয়</th>
                          <th className="p-3 text-right">পরিশোধ</th>
                          <th className="p-3 text-right">বাকি</th>
                          <th className="p-3 text-center">অ্যাকশন</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {custSales.map((sale) => (
                          <tr key={sale.id} className="hover:bg-gray-50/70">
                            <td className="p-3">
                              <span className="font-bold text-gray-900">{sale.date}</span>
                              <span className="text-[10px] text-gray-400 block">{sale.time}</span>
                            </td>
                            <td className="p-3 font-mono font-bold text-gray-900">{sale.saleId}</td>
                            <td className="p-3">
                              <div className="flex flex-wrap gap-1 max-w-xs">
                                {Array.isArray(sale.soldItems) && sale.soldItems.length > 0
                                  ? sale.soldItems.map((it, i) => (
                                      <span key={i} className="text-[10px] bg-indigo-50 border border-indigo-200 text-indigo-900 px-1.5 py-0.5 rounded">
                                        {it.productName} ({it.formattedMeasure}): ৳{it.lineTotal}
                                      </span>
                                    ))
                                  : sale.slips.map((sl, i) => (
                                      <span key={i} className="text-[10px] bg-white border border-gray-200 px-1.5 py-0.5 rounded font-mono">
                                        #{sl.slipNo || i + 1}: ৳{sl.amount}
                                      </span>
                                    ))}
                              </div>
                            </td>
                            <td className="p-3 text-right font-mono font-bold">৳{sale.totalSlipsAmount.toLocaleString()}</td>
                            <td className="p-3 text-right font-mono text-rose-600">
                              {(sale.discountAmount && sale.discountAmount > 0) ? `৳${sale.discountAmount}` : '-'}
                            </td>
                            <td className="p-3 text-right font-mono font-black text-gray-900">
                              ৳{(sale.netPayable ?? (sale.totalSlipsAmount - (sale.discountAmount || 0))).toLocaleString()}
                            </td>
                            <td className="p-3 text-right font-mono text-emerald-700 font-bold">
                              ৳{sale.receivedAmount.toLocaleString()}
                            </td>
                            <td className="p-3 text-right font-mono font-bold">
                              {sale.dueAmount > 0 ? (
                                <span className="text-amber-800">৳{sale.dueAmount.toLocaleString()}</span>
                              ) : (
                                <span className="text-emerald-700">✓</span>
                              )}
                            </td>
                            <td className="p-3 text-center">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handlePrintSlip(sale)}
                                  className="p-1 text-gray-500 hover:text-gray-900 rounded hover:bg-gray-100 cursor-pointer"
                                  title="স্লিপ প্রিন্ট করুন"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadSlipPdf(sale)}
                                  className="p-1 text-gray-500 hover:text-gray-900 rounded hover:bg-gray-100 cursor-pointer"
                                  title="স্লিপ পিডিএফ ডাউনলোড"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                                {isSuperAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => promptDeleteSale(sale)}
                                    className="p-1 text-rose-500 hover:text-rose-700 rounded hover:bg-rose-50 cursor-pointer"
                                    title="এই সেলটি ডিলিট করুন (Delete Sale)"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })()}
            </div>

            {/* Section 2: Payments Collected History */}
            <div className="space-y-3">
              <h4 className="text-xs font-black uppercase tracking-wider text-gray-700 flex items-center gap-1.5">
                <CreditCard className="w-4 h-4 text-emerald-700" />
                <span>বাকি পরিশোধ ও কালেকশনের ইতিহাস</span>
              </h4>

              {(() => {
                const custPayments = customerPaymentsList.filter(p => 
                  p.customerId === selectedCustomerForView.id ||
                  (selectedCustomerForView.phone && p.customerPhone && p.customerPhone.trim() === selectedCustomerForView.phone.trim())
                );

                if (custPayments.length === 0) {
                  return <div className="p-4 text-center text-xs text-gray-400 bg-gray-50 rounded-2xl border border-gray-200">কোন বাকি আদায়ের রেকর্ড পাওয়া যায়নি</div>;
                }

                return (
                  <div className="overflow-x-auto border border-gray-200 rounded-2xl">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="bg-gray-50 border-b border-gray-200 text-[10px] font-black uppercase text-gray-500">
                          <th className="p-3">রশিদ নং ও তারিখ</th>
                          <th className="p-3 text-right">পূর্বের বকেয়া</th>
                          <th className="p-3 text-right">আদায়কৃত টাকা</th>
                          <th className="p-3 text-right">অবশিষ্ট বাকি</th>
                          <th className="p-3">মাধ্যম</th>
                          <th className="p-3">মন্তব্য</th>
                          <th className="p-3 text-center">মানি রিসিট ও অ্যাকশন</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {custPayments.map((p) => (
                          <tr key={p.id} className="hover:bg-gray-50/70">
                            <td className="p-3">
                              <span className="font-mono font-bold text-gray-900 block">{p.receiptNo || "CR-Manual"}</span>
                              <span className="text-[10px] text-gray-500">{p.date} {p.time ? `• ${p.time}` : ""}</span>
                            </td>
                            <td className="p-3 text-right font-mono text-gray-500">
                              {p.previousDue !== undefined ? `৳${p.previousDue.toLocaleString()}` : "-"}
                            </td>
                            <td className="p-3 text-right font-mono font-black text-emerald-700">
                              ৳ {p.amount.toLocaleString()}
                            </td>
                            <td className="p-3 text-right font-mono font-bold text-amber-800">
                              {p.remainingDue !== undefined ? `৳${p.remainingDue.toLocaleString()}` : "-"}
                            </td>
                            <td className="p-3 font-medium text-gray-700">
                              <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-800 font-mono text-[10px]">
                                {p.paymentMethod}
                              </span>
                            </td>
                            <td className="p-3 text-gray-500 max-w-xs truncate">{p.notes || '-'}</td>
                            <td className="p-3 text-center">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handlePrintCollectionReceipt(p)}
                                  className="p-1 text-gray-600 hover:text-gray-900 rounded hover:bg-gray-100 cursor-pointer"
                                  title="কালেকশন রিসিট প্রিন্ট করুন"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadCollectionReceiptPdf(p)}
                                  className="p-1 text-gray-600 hover:text-gray-900 rounded hover:bg-gray-100 cursor-pointer"
                                  title="রিসিট PDF ডাউনলোড"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                                {isSuperAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteCustomerPayment(p)}
                                    className="p-1 text-rose-500 hover:text-rose-700 rounded hover:bg-rose-50 cursor-pointer"
                                    title="পেমেন্ট এন্ট্রি বাতিল/মুছুন"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ================= COLLECT PAYMENT MODAL ================= */}
      {isCollectingPayment && paymentCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-2xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 border border-gray-200 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-gray-200 pb-3">
              <div>
                <h3 className="font-extrabold text-base text-gray-900">
                  বাকি টাকা আদায় ও জমা
                </h3>
                <p className="text-xs text-gray-600 mt-0.5">
                  কাস্টমার: <strong>{paymentCustomer.name}</strong>
                  {paymentCustomer.phone ? ` (${paymentCustomer.phone})` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsCollectingPayment(false);
                  setPaymentCustomer(null);
                }}
                className="text-gray-400 hover:text-gray-600 text-sm font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-3 bg-amber-50 rounded-2xl border border-amber-200 flex items-center justify-between">
              <span className="text-xs font-bold text-amber-900">বর্তমান মোট বাকি:</span>
              <span className="text-base font-black font-mono text-amber-900">৳ {paymentCustomer.totalDue.toLocaleString()}</span>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-gray-700">আদায়কৃত টাকার পরিমাণ:</label>
                  <button
                    type="button"
                    onClick={() => setCollectionAmount(paymentCustomer.totalDue.toString())}
                    className="text-[11px] text-gray-900 font-bold hover:underline cursor-pointer"
                  >
                    সম্পূর্ণ পরিশোধ
                  </button>
                </div>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-sm">৳</span>
                  <input
                    type="number"
                    step="any"
                    placeholder="টাকার পরিমাণ লিখুন..."
                    value={collectionAmount}
                    onChange={e => setCollectionAmount(e.target.value)}
                    className="w-full pl-8 pr-4 py-2.5 bg-white rounded-xl border border-gray-300 text-sm font-black font-mono text-gray-900 focus:outline-none focus:border-gray-900"
                    autoFocus
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">পেমেন্ট মাধ্যম (জমা খাতা):</label>
                <select
                  value={collectionMethod}
                  onChange={e => setCollectionMethod(e.target.value)}
                  className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs font-bold text-gray-900 focus:outline-none focus:border-gray-900 cursor-pointer"
                >
                  <option value="Cash">ক্যাশ অ্যাকাউন্ট (Cash Drawer)</option>
                  {banks.map(b => (
                    <option key={b.id} value={b.name}>{b.name} (৳{b.balance.toLocaleString()})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">মন্তব্য (ঐচ্ছিক):</label>
                <input
                  type="text"
                  placeholder="যেমন: চেক নং বা কিস্তি নং..."
                  value={collectionNotes}
                  onChange={e => setCollectionNotes(e.target.value)}
                  className="w-full px-3 py-2 bg-white rounded-xl border border-gray-300 text-xs text-gray-900 focus:outline-none focus:border-gray-900"
                />
              </div>
            </div>

            <div className="pt-2 flex gap-2">
              <button
                type="button"
                onClick={handleCollectCustomerPayment}
                disabled={isSubmitting || !collectionAmount}
                className="flex-1 py-3 bg-gray-900 hover:bg-black text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
              >
                {isSubmitting ? "জমা হচ্ছে..." : "আদায় নিশ্চিত করুন ✓"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsCollectingPayment(false);
                  setPaymentCustomer(null);
                }}
                className="px-4 py-3 bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                বাতিল
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= NEW CUSTOMER PROFILE CREATION MODAL ================= */}
      {isAddingCustomerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-2xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 border border-gray-200 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-gray-200 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-gray-900 text-white flex items-center justify-center">
                  <UserPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-gray-900">
                    নতুন কাস্টমার প্রোফাইল তৈরি
                  </h3>
                  <p className="text-xs text-gray-500">বাকি ও নগদ কেনাবেচার সার্বিক হিসাব খাতা</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsAddingCustomerModal(false);
                  setNewCustName("");
                  setNewCustPhone("");
                  setNewCustAddress("");
                  setNewCustOpeningDue("");
                }}
                className="text-gray-400 hover:text-gray-600 text-sm font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-gray-800 mb-1">
                  কাস্টমারের নাম <span className="text-rose-500">*</span>:
                </label>
                <input
                  type="text"
                  placeholder="যেমন: হাজী আব্দুল করিম বা মেসার্স বাবলু ট্রেডার্স"
                  value={newCustName}
                  onChange={e => setNewCustName(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-gray-300 text-xs font-medium text-gray-900 focus:outline-none focus:border-gray-900"
                  autoFocus
                />
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">মোবাইল নম্বর (ঐচ্ছিক):</label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="01XXXXXXXXX"
                    value={newCustPhone}
                    onChange={e => setNewCustPhone(e.target.value)}
                    className="w-full pl-9 pr-3.5 py-2.5 bg-white rounded-xl border border-gray-300 text-xs font-mono text-gray-900 focus:outline-none focus:border-gray-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">ঠিকানা / এলাকা (ঐচ্ছিক):</label>
                <div className="relative">
                  <MapPin className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="যেমন: চকবাজার, দোকান নং ৫"
                    value={newCustAddress}
                    onChange={e => setNewCustAddress(e.target.value)}
                    className="w-full pl-9 pr-3.5 py-2.5 bg-white rounded-xl border border-gray-300 text-xs text-gray-900 focus:outline-none focus:border-gray-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">
                  প্রারম্ভিক / পূর্বের বকেয়া বাকি (যদি থাকে):
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-xs">৳</span>
                  <input
                    type="number"
                    step="any"
                    placeholder="0.00"
                    value={newCustOpeningDue}
                    onChange={e => setNewCustOpeningDue(e.target.value)}
                    className="w-full pl-8 pr-3.5 py-2.5 bg-white rounded-xl border border-gray-300 text-xs font-mono font-bold text-gray-900 focus:outline-none focus:border-gray-900"
                  />
                </div>
                <p className="text-[10px] text-gray-400 mt-1">পূর্বে কোনো টাকা বাকি থাকলে তা লিখে রাখুন</p>
              </div>
            </div>

            <div className="pt-2 flex gap-2">
              <button
                type="button"
                onClick={(e) => handleCreateNewCustomer(e)}
                disabled={isSubmitting || !newCustName.trim()}
                className="flex-1 py-3 bg-gray-900 hover:bg-black text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
              >
                {isSubmitting ? "সংরক্ষণ হচ্ছে..." : "কাস্টমার প্রোফাইল তৈরি করুন ✓"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsAddingCustomerModal(false);
                  setNewCustName("");
                  setNewCustPhone("");
                  setNewCustAddress("");
                  setNewCustOpeningDue("");
                }}
                className="px-4 py-3 bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                বাতিল
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MONEY RECEIPT / COLLECTION VOUCHER MODAL ================= */}
      {showCollectionReceiptModal && lastCollectionPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-2xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 border border-gray-200 shadow-2xl space-y-5 animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-gray-900">
                    বাকি আদায় মানি রিসিট
                  </h3>
                  <p className="text-xs text-emerald-700 font-bold">পেমেন্ট সফলভাবে সংরক্ষিত হয়েছে</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCollectionReceiptModal(false)}
                className="text-gray-400 hover:text-gray-600 text-sm font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Receipt Body Card */}
            <div className="p-4 bg-slate-50 rounded-2xl border border-gray-200 space-y-3 font-sans">
              <div className="flex justify-between items-center border-b border-gray-200 pb-2">
                <div>
                  <span className="text-[10px] font-black uppercase text-gray-400 block">রশিদ নম্বর</span>
                  <span className="font-mono font-bold text-gray-900 text-sm">{lastCollectionPayment.receiptNo}</span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] font-black uppercase text-gray-400 block">তারিখ ও সময়</span>
                  <span className="text-xs font-bold text-gray-800">{lastCollectionPayment.date} {lastCollectionPayment.time ? `• ${lastCollectionPayment.time}` : ""}</span>
                </div>
              </div>

              <div>
                <span className="text-[10px] font-black uppercase text-gray-400 block">কাস্টমারের তথ্য</span>
                <p className="font-bold text-sm text-gray-900">{lastCollectionPayment.customerName}</p>
                {lastCollectionPayment.customerPhone && (
                  <p className="text-xs text-gray-600 font-mono">মোবাইল: {lastCollectionPayment.customerPhone}</p>
                )}
                {lastCollectionPayment.customerAddress && (
                  <p className="text-xs text-gray-500">ঠিকানা: {lastCollectionPayment.customerAddress}</p>
                )}
              </div>

              {/* Amount Breakdown Table */}
              <div className="bg-white rounded-xl p-3 border border-gray-200 space-y-1.5 text-xs">
                {lastCollectionPayment.previousDue !== undefined && (
                  <div className="flex justify-between text-gray-600">
                    <span>পূর্বের মোট বকেয়া বাকি:</span>
                    <span className="font-mono font-bold">৳ {lastCollectionPayment.previousDue.toLocaleString()}</span>
                  </div>
                )}
                <div className="flex justify-between text-emerald-800 font-bold py-1 border-y border-dashed border-gray-200 text-sm">
                  <span>আদায়কৃত টাকা (জমা):</span>
                  <span className="font-mono font-black text-emerald-700">৳ {lastCollectionPayment.amount.toLocaleString()}</span>
                </div>
                {lastCollectionPayment.remainingDue !== undefined && (
                  <div className="flex justify-between font-bold text-amber-900 pt-0.5">
                    <span>বর্তমান অবশিষ্ট বকেয়া:</span>
                    <span className="font-mono font-black">৳ {lastCollectionPayment.remainingDue.toLocaleString()}</span>
                  </div>
                )}
              </div>

              <div className="text-[11px] text-gray-600 flex justify-between">
                <span>পেমেন্ট মাধ্যম: <strong className="text-gray-900">{lastCollectionPayment.paymentMethod}</strong></span>
                {lastCollectionPayment.notes && (
                  <span>নোট: <strong className="text-gray-900">{lastCollectionPayment.notes}</strong></span>
                )}
              </div>
            </div>

            {/* Actions */}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => handlePrintCollectionReceipt(lastCollectionPayment)}
                className="flex-1 min-w-[120px] py-2.5 bg-gray-900 hover:bg-black text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-all"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>রশিদ প্রিন্ট করুন</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadCollectionReceiptPdf(lastCollectionPayment)}
                disabled={isExportingPdf}
                className="flex-1 min-w-[120px] py-2.5 bg-white hover:bg-gray-100 border border-gray-300 text-gray-800 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs transition-all"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExportingPdf ? "প্রস্তুত হচ্ছে..." : "PDF রিসিট"}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCollectionReceiptModal(false)}
                className="w-full py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                ঠিক আছে, বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Details Modal */}
      {selectedSaleForView && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-2xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 border border-gray-200 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-gray-200 pb-3">
              <div>
                <h3 className="font-extrabold text-base text-gray-900">
                  কাউন্টার সেল বিবরণী
                </h3>
                <p className="text-xs font-mono text-gray-600 font-bold mt-0.5">
                  {selectedSaleForView.saleId}
                </p>
              </div>
              <button
                onClick={() => setSelectedSaleForView(null)}
                className="text-gray-400 hover:text-gray-600 text-sm font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-gray-100">
                <span className="text-gray-500">তারিখ ও সময়:</span>
                <span className="font-bold text-gray-900">{selectedSaleForView.date} {selectedSaleForView.time}</span>
              </div>
              {selectedSaleForView.dailySerial && (
                <div className="flex justify-between py-1 border-b border-gray-100">
                  <span className="text-gray-500">দিন অনুযায়ী ক্রমিক:</span>
                  <span className="font-bold text-gray-900 font-mono">#{selectedSaleForView.dailySerial}</span>
                </div>
              )}
              {selectedSaleForView.customerName && (
                <div className="flex justify-between py-1 border-b border-gray-100">
                  <span className="text-gray-500">কাস্টমার নাম:</span>
                  <span className="font-bold text-gray-900">{selectedSaleForView.customerName}</span>
                </div>
              )}
              {selectedSaleForView.customerPhone && (
                <div className="flex justify-between py-1 border-b border-gray-100">
                  <span className="text-gray-500">মোবাইল নং:</span>
                  <span className="font-bold text-gray-900 font-mono">{selectedSaleForView.customerPhone}</span>
                </div>
              )}
              {selectedSaleForView.customerAddress && (
                <div className="flex justify-between py-1 border-b border-gray-100">
                  <span className="text-gray-500">ঠিকানা:</span>
                  <span className="font-bold text-gray-900">{selectedSaleForView.customerAddress}</span>
                </div>
              )}
              <div className="flex justify-between py-1 border-b border-gray-100">
                <span className="text-gray-500">পেমেন্ট মোড:</span>
                <span className="font-bold text-gray-900">{selectedSaleForView.paymentMethod}</span>
              </div>

              <div className="pt-2">
                <span className="font-bold text-gray-800 block mb-2">
                  {Array.isArray(selectedSaleForView.soldItems) && selectedSaleForView.soldItems.length > 0
                    ? "বিক্রিত পণ্যের তালিকা (বারকোড ও গজ/গিরা):"
                    : "স্লিপসমূহের তালিকা:"}
                </span>
                <div className="space-y-1.5 bg-white border border-gray-200 p-3.5 rounded-2xl shadow-2xs">
                  {Array.isArray(selectedSaleForView.soldItems) && selectedSaleForView.soldItems.length > 0
                    ? selectedSaleForView.soldItems.map((item, idx) => (
                        <div key={item.id || idx} className="flex justify-between items-start text-xs py-1.5 border-b border-gray-100 last:border-none gap-2">
                          <div>
                            <span className="font-bold text-gray-900">{idx + 1}. {item.productName}</span>
                            <div className="text-[11px] text-gray-500">
                              {item.formattedMeasure} × ৳{item.sellingRate.toLocaleString()}
                              {item.barcode ? ` • [${item.barcode}]` : ""}
                            </div>
                          </div>
                          <strong className="font-mono text-gray-900 shrink-0">৳ {item.lineTotal.toLocaleString()}</strong>
                        </div>
                      ))
                    : selectedSaleForView.slips.map((s, idx) => (
                        <div key={idx} className="flex justify-between items-center text-xs py-1 border-b border-gray-100 last:border-none">
                          <span className="text-gray-700">স্লিপ #{s.slipNo || idx + 1} {s.notes ? `(${s.notes})` : ''}</span>
                          <strong className="font-mono text-gray-900">৳ {s.amount.toLocaleString()}</strong>
                        </div>
                      ))}
                  <div className="border-t border-gray-200 pt-2 mt-2 flex justify-between font-black text-sm">
                    <span className="text-gray-800">সর্বমোট বিল:</span>
                    <span className="text-gray-900">৳ {selectedSaleForView.totalSlipsAmount.toLocaleString()}</span>
                  </div>
                  {typeof selectedSaleForView.totalProfit === "number" && (
                    <div className="flex justify-between text-xs text-emerald-700 font-black pt-1">
                      <span>এই বিলে নিট লাভ (লাভ-খরচ সমন্বিত):</span>
                      <span className="font-mono">৳ {selectedSaleForView.totalProfit.toLocaleString()}</span>
                    </div>
                  )}
                  {(selectedSaleForView.discountAmount && selectedSaleForView.discountAmount > 0) && (
                    <div className="flex justify-between text-xs text-rose-600 font-bold pt-1">
                      <span>ছাড় / ডিসকাউন্ট {selectedSaleForView.discountPercent ? `(${selectedSaleForView.discountPercent}%)` : ''}:</span>
                      <span>- ৳ {selectedSaleForView.discountAmount.toLocaleString()}</span>
                    </div>
                  )}
                  {(selectedSaleForView.discountAmount && selectedSaleForView.discountAmount > 0) && (
                    <div className="flex justify-between text-xs font-black text-gray-900 pt-1 border-t border-dashed border-gray-200">
                      <span>মোট প্রদেয় বিল:</span>
                      <span>৳ {(selectedSaleForView.netPayable ?? (selectedSaleForView.totalSlipsAmount - selectedSaleForView.discountAmount)).toLocaleString()}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-xs text-gray-600 pt-1">
                    <span>প্রাপ্ত ক্যাশ:</span>
                    <span className="font-bold">৳ {selectedSaleForView.receivedAmount.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-xs font-bold pt-1">
                    <span className="text-gray-600">মিলকরণ স্ট্যাটাস:</span>
                    <span className={selectedSaleForView.isBalanced ? "text-emerald-700" : (selectedSaleForView.isFullDue || selectedSaleForView.receivedAmount === 0) ? "text-amber-800 font-black" : "text-amber-700"}>
                      {selectedSaleForView.isBalanced 
                        ? "✓ সমান সমান" 
                        : (selectedSaleForView.isFullDue || selectedSaleForView.receivedAmount === 0) 
                        ? `⚠️ সম্পূর্ণ বাকি: ৳${selectedSaleForView.dueAmount.toLocaleString()}` 
                        : `আংশিক বাকি: ৳${selectedSaleForView.dueAmount.toLocaleString()}`}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  handlePrintSlip(selectedSaleForView);
                }}
                className="flex-1 min-w-[120px] py-2.5 bg-gray-900 hover:bg-black text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>প্রিন্ট ভাউচার</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  handleDownloadSlipPdf(selectedSaleForView);
                }}
                disabled={isExportingPdf}
                className="flex-1 min-w-[120px] py-2.5 bg-white hover:bg-gray-100 border border-gray-300 text-gray-800 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ভাউচার PDF</span>
              </button>
              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    promptDeleteSale(selectedSaleForView);
                  }}
                  className="px-3.5 py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                  title="এই সেলটি ডিলিট করুন"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>ডিলিট</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedSaleForView(null)}
                className="px-4 py-2.5 bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= IN-APP CUSTOM DELETE CONFIRMATION MODAL ================= */}
      {/* Works flawlessly in sandboxed browser iframes without native confirm() blocks */}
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
              <p>• সংশ্লিষ্ট ক্যাশ লেনদেন এবং কাস্টমার বাকি খাতা থেকে এই বিলের হিসাব স্বয়ংক্রিয়ভাবে সমন্বয় (রিভার্স) হবে।</p>
              {Array.isArray(saleToDelete.soldItems) && saleToDelete.soldItems.length > 0 && (
                <p className="font-bold">• বিক্রিত পণ্যের স্টক স্বয়ংক্রিয়ভাবে ইনভেন্টরিতে ফেরত যোগ হবে।</p>
              )}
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
    </div>
  );
}
