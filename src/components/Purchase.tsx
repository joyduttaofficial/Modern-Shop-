import React, { useState, useEffect, useRef } from "react";
import { User } from "firebase/auth";
import { collection, onSnapshot, addDoc, deleteDoc, doc, query, orderBy, increment, where, getDocs } from "firebase/firestore";
import { db, OperationType, handleFirestoreError, handleSnapshotError, notifyFirestoreQuotaIfNeeded, updateDoc, cleanFirestoreData } from "@/src/lib/firebase";
import { Supplier, Bank, UserRole, Transaction, SupplierTransaction, PurchaseItem, Product, StockLedgerEntry, PurchaseModel, PurchasePdfAttachment, PricingAdjustmentMode } from "@/src/types";
import { cn, formatCurrency, computeDynamicPurchases, sortSuppliersByCode, getDefaultFilterYear, MonthFilterValue, matchesYearMonth, getYearMonthFirestoreRange } from "@/src/lib/utils";
import { 
  Plus, Search, Eye, Trash2, Calendar, FileText, Image, ClipboardList, Wallet, Landmark, X, ChevronDown, Check, Download, Printer, RotateCcw, Camera, CheckCircle2, ZoomIn, Loader2, Upload, ChevronLeft, ChevronRight, QrCode, Truck, TrendingUp, RefreshCw, AlertCircle
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { isSuperAdminUser } from "@/src/lib/activityLogger";
import ReceiptPhotoUploader from "@/src/components/ReceiptPhotoUploader";
import SupplierPaymentSlipModal from "@/src/components/SupplierPaymentSlipModal";
import PurchaseAttachmentUploader, { dataUrlToBlobUrl, formatBytesCompact } from "@/src/components/PurchaseAttachmentUploader";
import { exportHtmlToPdf, escapePdfHtml } from "@/src/lib/pdfExport";
import YearMonthFilter from "@/src/components/YearMonthFilter";
import { computeTopCategories } from "@/src/lib/categoryRanking";
import BarcodeDisplay from "@/src/components/BarcodeDisplay";
import { generateUniqueBarcode, encodePriceToAlphabetCode, printBarcodeLabels, PrintableBarcodeLabelItem } from "@/src/lib/barcode";
import { calculatePurchaseItemPricing, round2 } from "@/src/lib/pricingAndMeasure";
import {
  savePurchaseAttachments,
  deletePurchaseAttachments,
  syncPurchaseAttachments,
  loadPurchaseAttachments,
  getLegacyInlinePhotos,
  getLegacyInlinePdfs,
  estimateDataUrlBytes,
} from "@/src/lib/purchaseAttachments";
import {
  savePurchaseDraft,
  loadPurchaseDraft,
  clearPurchaseDraft,
  hasMeaningfulPurchaseDraft,
  readPurchaseDraftMeta,
  PurchaseFormDraft,
} from "@/src/lib/purchaseDraft";

export type { PurchaseModel };

export default function Purchase({
  user,
  role,
  mode = "list",
  onSuccess
}: {
  user: User;
  role: UserRole;
  mode?: "new" | "list" | "payDue";
  onSuccess?: () => void;
}) {
  const isSuperAdmin = isSuperAdminUser(role, user?.email || undefined);
  const [purchases, setPurchases] = useState<PurchaseModel[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [companyInfo, setCompanyInfo] = useState<{ companyName?: string }>({ companyName: "Modern Cloth Store" });
  const [loading, setLoading] = useState(true);

  // Form or list switch (restore immediately if an unsaved draft exists from mobile reload)
  const initialDraftMeta = user?.uid ? readPurchaseDraftMeta(user.uid) : null;
  const shouldAutoReopenDraft =
    Boolean(initialDraftMeta?.hasDraft && initialDraftMeta.viewState === "form") &&
    (mode === "new" || initialDraftMeta?.ownerMode === mode);
  const [viewState, setViewState] = useState<"list" | "form">(
    mode === "new" || mode === "payDue" || shouldAutoReopenDraft ? "form" : "list"
  );

  // Form state
  const [supplierId, setSupplierId] = useState("");
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [refNo, setRefNo] = useState("");
  const [totalAmount, setTotalAmount] = useState("");
  const [paidAmount, setPaidAmount] = useState("");
  const [writtenReturn, setWrittenReturn] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [notes, setNotes] = useState("");
  const [invoicePhotos, setInvoicePhotos] = useState<string[]>([]);
  const [invoicePdfs, setInvoicePdfs] = useState<PurchasePdfAttachment[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [draftRestoredNotice, setDraftRestoredNotice] = useState(false);

  // Explicit Save-button intent guards (prevents Enter key or photo picker events from submitting early)
  const purchaseSaveIntentRef = useRef(false);
  const returnSaveIntentRef = useRef(false);
  const dueSaveIntentRef = useRef(false);
  const draftLoadedRef = useRef(false);

  // Post-save sticker print banner
  const [lastSavedPurchaseStickers, setLastSavedPurchaseStickers] = useState<{ refNo: string; items: PrintableBarcodeLabelItem[] } | null>(null);

  // Itemized optional purchase items states
  const [isItemsExpanded, setIsItemsExpanded] = useState(false);
  const [purchaseItems, setPurchaseItems] = useState<PurchaseItem[]>([]);

  const collectExistingBarcodes = (extraExcludeIndex?: number): Set<string> => {
    const used = new Set<string>();
    products.forEach((p) => {
      if (p.barcode) used.add(p.barcode);
    });
    purchaseItems.forEach((item, idx) => {
      if (idx !== extraExcludeIndex && item.barcode) used.add(item.barcode);
    });
    return used;
  };

  const recomputePurchaseItemRow = (item: PurchaseItem, options?: { syncBarcode?: boolean; prevSellingPrice?: number }): PurchaseItem => {
    const pricing = calculatePurchaseItemPricing({
      quantity: Number(item.quantity) || 0,
      unitPrice: Number(item.unitPrice) || 0,
      transportType: item.transportCostType || "amount",
      transportValue: Number(item.transportCostValue) || 0,
      profitType: item.profitType || "percent",
      profitValue: Number(item.profitValue) || 0,
    });

    let nextBarcode = item.barcode;
    if (options?.syncBarcode) {
      const currentTrimmed = (item.barcode || "").trim();
      const prevExpected = encodePriceToAlphabetCode(options.prevSellingPrice ?? item.sellingPrice ?? 0);
      const isLegacyNumeric = /^26\d{8}$/.test(currentTrimmed);
      if (!currentTrimmed || currentTrimmed === prevExpected || isLegacyNumeric) {
        nextBarcode = encodePriceToAlphabetCode(pricing.sellingPrice);
      }
    }

    return {
      ...item,
      barcode: nextBarcode,
      totalAmount: pricing.baseTotal,
      transportCostType: pricing.transportType,
      transportCostValue: pricing.transportValue,
      transportPerUnit: pricing.transportPerUnit,
      landedUnitCost: pricing.landedUnitCost,
      profitType: pricing.profitType,
      profitValue: pricing.profitValue,
      profitPerUnit: pricing.profitPerUnit,
      sellingPrice: pricing.sellingPrice,
      profitTotal: pricing.profitTotal,
    };
  };

  const handleAddRow = () => {
    setPurchaseItems([
      ...purchaseItems,
      recomputePurchaseItemRow({
        productName: "",
        category: "",
        subCategory: "",
        unit: "Yard",
        quantity: 1,
        unitPrice: 0,
        totalAmount: 0,
        barcode: "",
        transportCostType: "amount",
        transportCostValue: 0,
        profitType: "percent",
        profitValue: 0,
      }, { syncBarcode: true, prevSellingPrice: 0 })
    ]);
  };

  const handleRemoveRow = (index: number) => {
    setPurchaseItems(purchaseItems.filter((_, i) => i !== index));
  };

  const handleRowChange = (index: number, field: keyof PurchaseItem, value: any) => {
    const updated = [...purchaseItems];
    const prevItem = updated[index];
    const prevSellingPrice = prevItem.sellingPrice || 0;
    let nextItem: PurchaseItem = {
      ...prevItem,
      [field]: value
    };

    // Auto-match existing catalog product when typing exact name or selecting from datalist
    if (field === "productName") {
      const matchedProd = products.find(
        (p) => p.name.trim().toLowerCase() === String(value || "").trim().toLowerCase()
      );
      if (matchedProd) {
        if (matchedProd.barcode && !/^26\d{8}$/.test(matchedProd.barcode.trim())) {
          nextItem.barcode = matchedProd.barcode;
        }
        if (!nextItem.category && matchedProd.category) nextItem.category = matchedProd.category;
        if (!nextItem.subCategory && matchedProd.subCategory) nextItem.subCategory = matchedProd.subCategory;
        if (matchedProd.unit) nextItem.unit = matchedProd.unit as PurchaseItem["unit"];
        if ((Number(nextItem.unitPrice) || 0) === 0 && matchedProd.lastPurchasePrice) {
          nextItem.unitPrice = matchedProd.lastPurchasePrice;
        }
        if ((Number(nextItem.transportCostValue) || 0) === 0 && matchedProd.transportCostValue) {
          nextItem.transportCostType = matchedProd.transportCostType || "amount";
          nextItem.transportCostValue = matchedProd.transportCostValue;
        }
        if ((Number(nextItem.profitValue) || 0) === 0 && matchedProd.profitValue) {
          nextItem.profitType = matchedProd.profitType || "percent";
          nextItem.profitValue = matchedProd.profitValue;
        }
      }
    }

    updated[index] = recomputePurchaseItemRow(nextItem, {
      syncBarcode: field !== "barcode",
      prevSellingPrice,
    });
    setPurchaseItems(updated);
  };

  // Allow user to directly type Selling Price on a purchase item and back-calculate profit ৳
  const handleDirectSellingPriceChange = (index: number, newSellingRaw: string) => {
    const updated = [...purchaseItems];
    const prevItem = updated[index];
    const prevSellingPrice = prevItem.sellingPrice || 0;
    const current = recomputePurchaseItemRow(prevItem);
    const landed = current.landedUnitCost || 0;
    const desiredSell = Math.max(0, parseFloat(newSellingRaw) || 0);
    const diffProfit = round2(Math.max(0, desiredSell - landed));
    updated[index] = recomputePurchaseItemRow({
      ...current,
      profitType: "amount",
      profitValue: diffProfit,
    }, {
      syncBarcode: true,
      prevSellingPrice,
    });
    setPurchaseItems(updated);
  };

  const handleRegenerateRowBarcode = (index: number) => {
    const updated = [...purchaseItems];
    const computed = recomputePurchaseItemRow(updated[index]);
    const priceAlphaCode = encodePriceToAlphabetCode(computed.sellingPrice || 0);
    updated[index] = {
      ...computed,
      barcode: priceAlphaCode || generateUniqueBarcode(collectExistingBarcodes(index)),
    };
    setPurchaseItems(updated);
  };

  const itemsTotalSum = purchaseItems.reduce((acc, item) => acc + (item.totalAmount || 0), 0);
  const itemsTransportSum = purchaseItems.reduce((acc, item) => acc + ((item.transportPerUnit || 0) * (Number(item.quantity) || 0)), 0);
  const itemsLandedSum = round2(itemsTotalSum + itemsTransportSum);
  const itemsExpectedSellingSum = purchaseItems.reduce((acc, item) => acc + ((item.sellingPrice || 0) * (Number(item.quantity) || 0)), 0);
  const itemsExpectedProfitSum = purchaseItems.reduce((acc, item) => acc + (item.profitTotal || 0), 0);

  const handleApplyItemsTotal = () => {
    setTotalAmount(itemsTotalSum.toFixed(2));
  };

  const handleApplyLandedTotal = () => {
    setTotalAmount(itemsLandedSum.toFixed(2));
  };

  // Currency exchange rate states for Indian Supplier configuration
  const [exchangeRate, setExchangeRate] = useState("140");
  const [inrTotalAmount, setInrTotalAmount] = useState("");
  const [inrPaidAmount, setInrPaidAmount] = useState("");

  const selectedSupplierObj = suppliers.find(s => s.id === supplierId);
  const isIndianSupplier = selectedSupplierObj?.country === "India";

  const handleExchangeRateChange = (rateVal: string) => {
    setExchangeRate(rateVal);
    const rateFloat = parseFloat(rateVal) || 0;
    
    if (rateFloat > 0) {
      if (inrTotalAmount) {
        const computedBDT = (parseFloat(inrTotalAmount) * rateFloat) / 100;
        setTotalAmount(computedBDT > 0 ? computedBDT.toFixed(2) : "");
      }
      if (paidAmount) {
        const computedINR = (parseFloat(paidAmount) * 100) / rateFloat;
        setInrPaidAmount(computedINR > 0 ? computedINR.toFixed(2) : "");
      } else if (inrPaidAmount) {
        const computedBDT = (parseFloat(inrPaidAmount) * rateFloat) / 100;
        setPaidAmount(computedBDT > 0 ? computedBDT.toFixed(2) : "");
      }
    }
  };

  const handleInrTotalChange = (inrVal: string) => {
    setInrTotalAmount(inrVal);
    const inrFloat = parseFloat(inrVal) || 0;
    const rateFloat = parseFloat(exchangeRate) || 140;
    if (rateFloat > 0) {
      const computedBDT = (inrFloat * rateFloat) / 100;
      setTotalAmount(computedBDT > 0 ? computedBDT.toFixed(2) : "");
    }
  };

  const handleBdtPaidChange = (bdtVal: string) => {
    setPaidAmount(bdtVal);
    const bdtFloat = parseFloat(bdtVal) || 0;
    const rateFloat = parseFloat(exchangeRate) || 140;
    if (rateFloat > 0) {
      const computedINR = (bdtFloat * 100) / rateFloat;
      setInrPaidAmount(computedINR > 0 ? computedINR.toFixed(2) : "");
    }
  };

  const handleInrPaidChange = (inrVal: string) => {
    setInrPaidAmount(inrVal);
    const inrFloat = parseFloat(inrVal) || 0;
    const rateFloat = parseFloat(exchangeRate) || 140;
    if (rateFloat > 0) {
      const computedBDT = (inrFloat * rateFloat) / 100;
      setPaidAmount(computedBDT > 0 ? computedBDT.toFixed(2) : "");
    }
  };

  // Selected Purchase Modal state (for detail view)
  const [selectedPurchase, setSelectedPurchase] = useState<PurchaseModel | null>(null);
  const [modalPhotos, setModalPhotos] = useState<string[]>([]);
  const [modalPdfs, setModalPdfs] = useState<PurchasePdfAttachment[]>([]);
  const [loadingModalAttachments, setLoadingModalAttachments] = useState(false);
  const [zoomedPhotoIdx, setZoomedPhotoIdx] = useState<number | null>(null);
  const [modalPreviewPdf, setModalPreviewPdf] = useState<PurchasePdfAttachment | null>(null);
  const [isEditingAttachments, setIsEditingAttachments] = useState(false);
  const [editPhotos, setEditPhotos] = useState<string[]>([]);
  const [editPdfs, setEditPdfs] = useState<PurchasePdfAttachment[]>([]);
  const [isSavingAttachments, setIsSavingAttachments] = useState(false);
  const [isExportingPoPdf, setIsExportingPoPdf] = useState(false);

  // Deletion Confirmation State
  const [purchaseToDelete, setPurchaseToDelete] = useState<PurchaseModel | null>(null);
  const [returnToDelete, setReturnToDelete] = useState<SupplierTransaction | null>(null);
  const [paymentToDelete, setPaymentToDelete] = useState<SupplierTransaction | null>(null);

  // Search/Filters
  const [selectedYear, setSelectedYear] = useState<number>(() => getDefaultFilterYear());
  const [selectedMonth, setSelectedMonth] = useState<MonthFilterValue>("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [entriesLimit, setEntriesLimit] = useState(50);

  // Auto-calculated due
  const dueAmount = Math.max(0, (parseFloat(totalAmount) || 0) - (parseFloat(paidAmount) || 0) - (parseFloat(writtenReturn) || 0));

  // Sub menu split
  const [subMenu, setSubMenu] = useState<"purchases" | "returns" | "payDue">(
    shouldAutoReopenDraft && initialDraftMeta?.subMenu
      ? initialDraftMeta.subMenu
      : mode === "payDue"
      ? "payDue"
      : "purchases"
  );
  const [supplierTransactions, setSupplierTransactions] = useState<SupplierTransaction[]>([]);
  const [adjustType, setAdjustType] = useState<"due" | "refund">("due");
  const [payDueAmount, setPayDueAmount] = useState("");
  const [payLessAmount, setPayLessAmount] = useState("");
  const [payReceiptPhotos, setPayReceiptPhotos] = useState<string[]>([]);
  const [selectedPaymentForSlip, setSelectedPaymentForSlip] = useState<SupplierTransaction | null>(null);

  // Restore any unsaved draft (including HD photos & PDFs) on mount so mobile camera/gallery reloads never kick the user out
  useEffect(() => {
    let cancelled = false;
    if (!user?.uid) {
      draftLoadedRef.current = true;
      return;
    }

    loadPurchaseDraft(user.uid)
      .then((draft) => {
        if (cancelled) return;
        const canRestoreForMode =
          draft &&
          hasMeaningfulPurchaseDraft(draft) &&
          (mode === "new" || draft.ownerMode === mode);
        if (canRestoreForMode && draft) {
          setViewState("form");
          setSubMenu(draft.subMenu || (mode === "payDue" ? "payDue" : "purchases"));
          setSupplierId(draft.supplierId || "");
          if (draft.date) setDate(draft.date);
          if (draft.refNo) setRefNo(draft.refNo);
          setTotalAmount(draft.totalAmount || "");
          setPaidAmount(draft.paidAmount || "");
          setWrittenReturn(draft.writtenReturn || "");
          if (draft.paymentMethod) setPaymentMethod(draft.paymentMethod);
          setNotes(draft.notes || "");
          if (draft.exchangeRate) setExchangeRate(draft.exchangeRate);
          setInrTotalAmount(draft.inrTotalAmount || "");
          setInrPaidAmount(draft.inrPaidAmount || "");
          setIsItemsExpanded(Boolean(draft.isItemsExpanded));
          setPurchaseItems(Array.isArray(draft.purchaseItems) ? draft.purchaseItems : []);
          setInvoicePhotos(Array.isArray(draft.invoicePhotos) ? draft.invoicePhotos : []);
          setInvoicePdfs(Array.isArray(draft.invoicePdfs) ? draft.invoicePdfs : []);
          setAdjustType(draft.adjustType || "due");
          setPayDueAmount(draft.payDueAmount || "");
          setPayLessAmount(draft.payLessAmount || "");
          setPayReceiptPhotos(Array.isArray(draft.payReceiptPhotos) ? draft.payReceiptPhotos : []);
          setDraftRestoredNotice(true);
        }
      })
      .finally(() => {
        if (!cancelled) draftLoadedRef.current = true;
      });

    return () => {
      cancelled = true;
    };
  }, [user?.uid, mode]);

  // Auto-save form draft & uploaded photos/PDFs to IndexedDB until Save or Cancel is clicked
  useEffect(() => {
    if (!draftLoadedRef.current || !user?.uid) return;
    if (viewState !== "form") return;

    const draftPayload: PurchaseFormDraft = {
      userId: user.uid,
      ownerMode: mode,
      viewState,
      subMenu,
      supplierId,
      date,
      refNo,
      totalAmount,
      paidAmount,
      writtenReturn,
      paymentMethod,
      notes,
      exchangeRate,
      inrTotalAmount,
      inrPaidAmount,
      isItemsExpanded,
      purchaseItems,
      invoicePhotos,
      invoicePdfs,
      adjustType,
      payDueAmount,
      payLessAmount,
      payReceiptPhotos,
      updatedAt: Date.now(),
    };

    const hasAttachments = invoicePhotos.length > 0 || invoicePdfs.length > 0 || payReceiptPhotos.length > 0;
    const timer = window.setTimeout(() => {
      void savePurchaseDraft(user.uid, draftPayload);
    }, hasAttachments ? 40 : 160);

    return () => window.clearTimeout(timer);
  }, [
    user?.uid,
    mode,
    viewState,
    subMenu,
    supplierId,
    date,
    refNo,
    totalAmount,
    paidAmount,
    writtenReturn,
    paymentMethod,
    notes,
    exchangeRate,
    inrTotalAmount,
    inrPaidAmount,
    isItemsExpanded,
    purchaseItems,
    invoicePhotos,
    invoicePdfs,
    adjustType,
    payDueAmount,
    payLessAmount,
    payReceiptPhotos,
  ]);

  useEffect(() => {
    // Generate pre-filled transaction ref
    if (viewState === "form" && !refNo) {
      if (subMenu === "purchases") {
        setRefNo(`PUR-${Math.floor(100000 + Math.random() * 900000)}`);
      } else if (subMenu === "returns") {
        setRefNo(`RET-${Math.floor(100000 + Math.random() * 900000)}`);
      } else if (subMenu === "payDue") {
        setRefNo(`PAY-${Math.floor(100000 + Math.random() * 900000)}`);
      }
    }
  }, [viewState, subMenu, refNo]);

  // Load Year/Month Scoped Purchases & Supplier Transactions
  useEffect(() => {
    setLoading(true);
    const { startStr, endStr } = getYearMonthFirestoreRange(selectedYear, selectedMonth);

    const qPurchases = query(
      collection(db, "purchases"),
      where("date", ">=", startStr),
      where("date", "<=", endStr),
      orderBy("date", "desc")
    );
    const unsubPurchases = onSnapshot(qPurchases, (snap) => {
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() } as PurchaseModel))
        .filter(p => matchesYearMonth(p.date, selectedYear, selectedMonth))
        .sort((a, b) => (b.createdAt || b.date || "").localeCompare(a.createdAt || a.date || ""));
      setPurchases(list);
      setLoading(false);
    }, (error) => {
      notifyFirestoreQuotaIfNeeded(error);
      console.warn("Purchases listener warning:", error);
      setLoading(false);
    });

    const qSTx = query(
      collection(db, "supplierTransactions"),
      where("date", ">=", startStr),
      where("date", "<=", endStr),
      orderBy("date", "desc")
    );
    const unsubSTx = onSnapshot(qSTx, (snap) => {
      const list = snap.docs
        .map(d => ({ id: d.id, ...d.data() } as SupplierTransaction))
        .filter(t => matchesYearMonth(t.date, selectedYear, selectedMonth))
        .sort((a, b) => (b.createdAt || b.date || "").localeCompare(a.createdAt || a.date || ""));
      setSupplierTransactions(list);
    }, (error) => { notifyFirestoreQuotaIfNeeded(error); console.warn("SupplierTransactions listener warning:", error); });

    return () => {
      unsubPurchases();
      unsubSTx();
    };
  }, [selectedYear, selectedMonth]);

  // Load Static Reference Collections (Suppliers, Banks, Categories, Products)
  useEffect(() => {
    const unsubSuppliers = onSnapshot(collection(db, "suppliers"), (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as Supplier));
      setSuppliers(sortSuppliersByCode(list));
    }, (error) => { notifyFirestoreQuotaIfNeeded(error); console.warn("Suppliers listener warning:", error); });

    const unsubBanks = onSnapshot(collection(db, "banks"), (snap) => {
      setBanks(snap.docs.map(d => ({ id: d.id, ...d.data() } as Bank)));
    }, (error) => { notifyFirestoreQuotaIfNeeded(error); console.warn("Banks listener warning:", error); });

    const unsubProducts = onSnapshot(collection(db, "products"), (snap) => {
      setProducts(snap.docs.map(d => ({ id: d.id, ...d.data() } as Product)));
    }, (error) => { notifyFirestoreQuotaIfNeeded(error); console.warn("Products listener warning:", error); });

    const unsubCompany = onSnapshot(doc(db, "settings", "company"), (snap) => {
      if (snap.exists()) {
        setCompanyInfo({ companyName: snap.data().companyName || "Modern Cloth Store" });
      }
    }, (error) => handleSnapshotError(error, OperationType.GET, "settings/company"));

    return () => {
      unsubSuppliers();
      unsubBanks();
      unsubProducts();
      unsubCompany();
    };
  }, []);

  const topPurchaseCategories = React.useMemo(() => {
    return computeTopCategories({
      customCategories: [],
      purchases,
      products,
      type: "product",
      limit: 10,
    }).topCategories;
  }, [purchases, products]);

  const getPurchasePhotos = (p: PurchaseModel | null): string[] => {
    return getLegacyInlinePhotos(p);
  };

  const modalPdfBlobUrls = React.useMemo(() => {
    const map = new Map<string, string>();
    modalPdfs.forEach((pdf) => {
      const url = dataUrlToBlobUrl(pdf.dataUrl);
      if (url) map.set(pdf.id, url);
    });
    return map;
  }, [modalPdfs]);

  useEffect(() => {
    return () => {
      modalPdfBlobUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [modalPdfBlobUrls]);

  const openPurchaseModal = async (p: PurchaseModel) => {
    const inlinePhotos = getLegacyInlinePhotos(p);
    const inlinePdfs = getLegacyInlinePdfs(p);

    setSelectedPurchase(p);
    setModalPhotos(inlinePhotos);
    setModalPdfs(inlinePdfs);
    setEditPhotos(inlinePhotos);
    setEditPdfs(inlinePdfs);
    setIsEditingAttachments(false);
    setModalPreviewPdf(null);
    setZoomedPhotoIdx(null);

    if (p.id && ((p.hdPhotoCount || 0) > inlinePhotos.length || (p.pdfCount || 0) > inlinePdfs.length || (p.attachmentRefs && p.attachmentRefs.length > 0))) {
      setLoadingModalAttachments(true);
      try {
        const loaded = await loadPurchaseAttachments(p);
        setModalPhotos(loaded.photos);
        setModalPdfs(loaded.pdfs);
        setEditPhotos(loaded.photos);
        setEditPdfs(loaded.pdfs);
      } finally {
        setLoadingModalAttachments(false);
      }
    } else {
      setLoadingModalAttachments(false);
    }
  };

  const handleSaveExistingAttachments = async () => {
    if (!selectedPurchase?.id) return;
    setIsSavingAttachments(true);
    try {
      const synced = await syncPurchaseAttachments(selectedPurchase.id, editPhotos, editPdfs);
      const updates: Record<string, any> = {
        invoicePhoto: "",
        invoicePhotos: [],
        invoicePdf: "",
        invoicePdfName: "",
        attachmentRefs: synced.attachmentRefs,
        hdPhotoCount: synced.hdPhotoCount,
        pdfCount: synced.pdfCount,
      };
      await updateDoc(doc(db, "purchases", selectedPurchase.id), updates);
      setSelectedPurchase({
        ...selectedPurchase,
        ...updates,
      });
      setModalPhotos(editPhotos);
      setModalPdfs(editPdfs);
      setIsEditingAttachments(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, "purchases");
    } finally {
      setIsSavingAttachments(false);
    }
  };

  const handleDownloadPurchaseOrderPdf = async (p: PurchaseModel) => {
    setIsExportingPoPdf(true);
    try {
      const sup = suppliers.find((s) => s.id === p.supplierId);
      const supName = p.supplierName || sup?.name || "Unknown Supplier";
      const itemsRows = (p.items || [])
        .map(
          (item, i) => `
          <tr>
            <td style="text-align:center;">${i + 1}</td>
            <td><strong>${escapePdfHtml(item.productName)}</strong>${item.subCategory ? ` <span style="color:#64748b;font-size:9px;">(${escapePdfHtml(item.subCategory)})</span>` : ""}</td>
            <td>${escapePdfHtml(item.category || "-")}</td>
            <td style="text-align:right;" class="font-mono">${item.quantity} ${escapePdfHtml(item.unit)}</td>
            <td style="text-align:right;" class="font-mono">৳${Number(item.unitPrice || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
            <td style="text-align:right;" class="font-mono"><strong>৳${Number(item.totalAmount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</strong></td>
          </tr>`
        )
        .join("");

      const html = `
        <div>
          ${
            itemsRows
              ? `<div style="margin-bottom:14px;">
                  <div style="font-size:11px;font-weight:800;color:#0f172a;text-transform:uppercase;border-left:4px solid #0284c7;padding-left:8px;margin-bottom:8px;">
                    Itemized Purchase Breakdown (${(p.items || []).length} items)
                  </div>
                  <table>
                    <thead>
                      <tr>
                        <th style="width:36px;text-align:center;">#</th>
                        <th>Product Description</th>
                        <th>Category</th>
                        <th style="text-align:right;">Qty</th>
                        <th style="text-align:right;">Unit Price</th>
                        <th style="text-align:right;">Line Total</th>
                      </tr>
                    </thead>
                    <tbody>${itemsRows}</tbody>
                  </table>
                </div>`
              : `<div class="pdf-keep-together" style="padding:12px 14px;background:rgba(248,250,252,0.9);border:1px solid #cbd5e1;border-radius:8px;margin-bottom:14px;font-size:11px;color:#475569;">
                  Direct supplier purchase invoice entry (summary bill without itemized line items).
                </div>`
          }

          <div class="pdf-keep-together" style="display:flex;justify-content:flex-end;margin-top:8px;margin-bottom:16px;">
            <div style="width:280px;background:rgba(248,250,252,0.94);border:1px solid #cbd5e1;border-radius:8px;padding:12px;">
              <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:5px;">
                <span style="color:#64748b;font-weight:600;">Gross Purchase Bill:</span>
                <span style="font-weight:800;color:#0f172a;" class="font-mono">৳${Number(p.totalAmount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:5px;">
                <span style="color:#64748b;font-weight:600;">Paid Amount:</span>
                <span style="font-weight:800;color:#047857;" class="font-mono">৳${Number(p.paidAmount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
              </div>
              ${
                (p.writtenReturn || 0) > 0
                  ? `<div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:5px;">
                      <span style="color:#64748b;font-weight:600;">Written Return:</span>
                      <span style="font-weight:800;color:#b45309;" class="font-mono">৳${Number(p.writtenReturn || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
                    </div>`
                  : ""
              }
              <div style="display:flex;justify-content:space-between;border-top:1px dashed #cbd5e1;padding-top:6px;margin-top:6px;font-size:12px;">
                <span style="font-weight:800;color:#0f172a;">Remaining Due:</span>
                <span style="font-weight:900;color:${p.dueAmount > 0 ? "#be123c" : "#047857"};" class="font-mono">৳${Number(p.dueAmount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
              </div>
            </div>
          </div>

          ${
            p.notes
              ? `<div class="pdf-keep-together" style="margin-bottom:18px;padding:10px 12px;background:rgba(248,250,252,0.9);border:1px solid #e2e8f0;border-left:4px solid #0284c7;border-radius:6px;font-size:10.5px;color:#334155;">
                  <strong>Notes / Remarks:</strong> ${escapePdfHtml(p.notes)}
                </div>`
              : ""
          }

          <div class="pdf-keep-together" style="display:flex;justify-content:space-between;margin-top:34px;padding:0 16px;">
            <div style="width:170px;text-align:center;border-top:1px dashed #64748b;padding-top:5px;font-size:9.5px;font-weight:700;color:#475569;">Supplier / Representative</div>
            <div style="width:170px;text-align:center;border-top:1px dashed #64748b;padding-top:5px;font-size:9.5px;font-weight:700;color:#475569;">Authorized Signature</div>
          </div>
        </div>
      `;

      await exportHtmlToPdf(html, `Purchase_${p.refNo || p.date}`, {
        padHeader: {
          docType: "PURCHASE INVOICE / ORDER",
          title: `Ref No: ${p.refNo || "-"}`,
          subtitle: `Purchase Date: ${p.date}`,
          accentColor: "#0284c7",
          metaRight: [
            { label: "Invoice Date", value: p.date },
            { label: "Method", value: p.paymentMethod || "Cash" },
            { label: "Items", value: String((p.items || []).length) },
          ],
        },
        partyDetails: {
          heading: "SUPPLIER DETAILS / সরবরাহকারীর তথ্য",
          name: supName,
          badge: sup?.code || undefined,
          accentColor: "#0284c7",
          fields: [
            { label: "Mobile / Phone", value: sup?.mobile || sup?.phone || "N/A", mono: true },
            { label: "Email", value: sup?.email || "N/A" },
            { label: "Country", value: sup?.country || "Bangladesh" },
            { label: "Address", value: sup?.address || "N/A" },
            { label: "Bill Total", value: `৳${Number(p.totalAmount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`, mono: true },
            { label: "Payment Status", value: p.dueAmount <= 0 ? "PAID / পরিশোধিত" : `DUE ৳${Number(p.dueAmount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`, highlight: p.dueAmount <= 0 ? "green" : "red", mono: true },
          ],
        },
      });
    } finally {
      setIsExportingPoPdf(false);
    }
  };

  // Submit Purchase Form (ONLY proceeds when Save Purchase button is explicitly clicked)
  const handleSubmitPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!purchaseSaveIntentRef.current) {
      return;
    }
    purchaseSaveIntentRef.current = false;
    setFormError(null);

    if (!supplierId) {
      setFormError("দয়া করে প্রথমে Supplier সিলেক্ট করুন।");
      return;
    }

    const totalVal = parseFloat(totalAmount) || 0;
    const paidVal = parseFloat(paidAmount) || 0;
    const returnVal = parseFloat(writtenReturn) || 0;
    if (totalVal <= 0) {
      setFormError("Total Purchase Amount (৳) ০-এর বেশি হতে হবে।");
      return;
    }

    setIsSubmitting(true);
    try {
      const selectedSupplier = suppliers.find(s => s.id === supplierId);
      const supplierNameStr = selectedSupplier ? selectedSupplier.name : "Unknown Supplier";

      const netDue = totalVal - paidVal - returnVal;
      const savedDue = Math.max(0, netDue);

      let appendNotes = "";
      if (isIndianSupplier && parseFloat(exchangeRate) > 0) {
        appendNotes = ` [Exchange Rate: ₹100 = ৳${exchangeRate} | INR Total: ₹${parseFloat(inrTotalAmount || "0").toFixed(2)} | INR Paid: ₹${parseFloat(inrPaidAmount || "0").toFixed(2)}]`;
      }

      const rawValidItems = isItemsExpanded 
        ? purchaseItems.filter(item => item.productName && item.productName.trim() !== "")
        : [];

      const usedBarcodes = new Set<string>(products.map((p) => p.barcode || "").filter(Boolean));
      const normalizedValidItems: PurchaseItem[] = rawValidItems.map((raw) => {
        const trimmedName = raw.productName.trim();
        const recomputed = recomputePurchaseItemRow(raw);
        const existingProd = products.find(
          (p) =>
            (raw.barcode && p.barcode === raw.barcode) ||
            p.name.trim().toLowerCase() === trimmedName.toLowerCase()
        );
        const priceAlphaCode = encodePriceToAlphabetCode(recomputed.sellingPrice || 0);
        let assignedBarcode = (raw.barcode || priceAlphaCode || existingProd?.barcode || "").trim();
        if (!assignedBarcode) {
          assignedBarcode = generateUniqueBarcode(usedBarcodes);
        }
        usedBarcodes.add(assignedBarcode);
        return {
          ...recomputed,
          productName: trimmedName,
          barcode: assignedBarcode,
        };
      });

      const baseSum = round2(normalizedValidItems.reduce((acc, it) => acc + (it.totalAmount || 0), 0));
      const transportSum = round2(
        normalizedValidItems.reduce((acc, it) => acc + (it.transportPerUnit || 0) * (Number(it.quantity) || 0), 0)
      );
      const expectedSellingSum = round2(
        normalizedValidItems.reduce((acc, it) => acc + (it.sellingPrice || 0) * (Number(it.quantity) || 0), 0)
      );
      const expectedProfitSum = round2(
        normalizedValidItems.reduce((acc, it) => acc + (it.profitTotal || 0), 0)
      );

      const finalRefNo = refNo || `PUR-${Date.now()}`;
      const purchaseData: PurchaseModel = {
        supplierId,
        supplierName: supplierNameStr,
        date,
        refNo: finalRefNo,
        totalAmount: totalVal,
        paidAmount: paidVal,
        dueAmount: savedDue,
        writtenReturn: returnVal,
        paymentMethod,
        notes: (notes + appendNotes + (returnVal > 0 ? ` (Auto-deducted purchase return: ৳${returnVal.toFixed(2)})` : "")).trim(),
        invoicePhoto: "",
        hdPhotoCount: invoicePhotos.length,
        pdfCount: invoicePdfs.length,
        ...(normalizedValidItems.length > 0
          ? {
              items: normalizedValidItems,
              baseItemsTotal: baseSum,
              transportCostTotal: transportSum,
              expectedSellingTotal: expectedSellingSum,
              expectedProfitTotal: expectedProfitSum,
            }
          : {}),
        createdAt: new Date().toISOString()
      };

      // 1. Create Purchase document (lightweight metadata; 10+ HD photos & 5+ PDFs stored chunked)
      const purchaseDocRef = await addDoc(collection(db, "purchases"), cleanFirestoreData(purchaseData));

      if (invoicePhotos.length > 0 || invoicePdfs.length > 0) {
        const savedAttachments = await savePurchaseAttachments(
          purchaseDocRef.id,
          invoicePhotos,
          invoicePdfs
        );
        await updateDoc(doc(db, "purchases", purchaseDocRef.id), {
          attachmentRefs: savedAttachments.attachmentRefs,
          hdPhotoCount: savedAttachments.hdPhotoCount,
          pdfCount: savedAttachments.pdfCount,
        });
      }

      // If product details are entered, update inventory stock, pricing, barcodes, and create stock ledger entries
      const savedStickerItems: PrintableBarcodeLabelItem[] = [];
      if (normalizedValidItems.length > 0) {
        for (const item of normalizedValidItems) {
          const trimmedName = item.productName.trim();
          const productsRef = collection(db, "products");
          const q = query(productsRef, where("name", "==", trimmedName));
          const querySnapshot = await getDocs(q);
          
          let productId = "";
          const addedQty = parseFloat(item.quantity as any) || 0;
          const unitPriceVal = parseFloat(item.unitPrice as any) || 0;
          const landedUnitCostVal = item.landedUnitCost ?? unitPriceVal;
          const sellingPriceVal = item.sellingPrice ?? landedUnitCostVal;
          const itemBarcode = item.barcode || generateUniqueBarcode(usedBarcodes);
          
          if (!querySnapshot.empty) {
            const productDoc = querySnapshot.docs[0];
            productId = productDoc.id;
            const productData = productDoc.data();
            const currentStock = productData.stock || 0;
            const newStock = currentStock + addedQty;
            const finalBarcode = itemBarcode || productData.barcode;
            const newTotalValue = round2(newStock * landedUnitCostVal);
            
            await updateDoc(doc(db, "products", productId), cleanFirestoreData({
              stock: newStock,
              barcode: finalBarcode,
              lastPurchasePrice: unitPriceVal,
              transportCostType: item.transportCostType || "amount",
              transportCostValue: item.transportCostValue || 0,
              transportCostPerUnit: item.transportPerUnit || 0,
              landedCostPrice: landedUnitCostVal,
              profitType: item.profitType || "percent",
              profitValue: item.profitValue || 0,
              profitPerUnit: item.profitPerUnit || 0,
              sellingPrice: sellingPriceVal,
              totalPurchaseValue: newTotalValue,
              category: item.category,
              subCategory: item.subCategory || "",
              unit: item.unit,
              updatedAt: new Date().toISOString()
            }));

            savedStickerItems.push({
              barcode: finalBarcode,
              productName: trimmedName,
              category: item.category,
              subCategory: item.subCategory,
              unit: item.unit,
              sellingPrice: sellingPriceVal,
              copies: Math.max(1, Math.min(20, Math.round(addedQty) || 1)),
            });
          } else {
            const newProduct = {
              name: trimmedName,
              category: item.category,
              subCategory: item.subCategory || "",
              unit: item.unit,
              stock: addedQty,
              barcode: itemBarcode,
              lastPurchasePrice: unitPriceVal,
              transportCostType: item.transportCostType || "amount",
              transportCostValue: item.transportCostValue || 0,
              transportCostPerUnit: item.transportPerUnit || 0,
              landedCostPrice: landedUnitCostVal,
              profitType: item.profitType || "percent",
              profitValue: item.profitValue || 0,
              profitPerUnit: item.profitPerUnit || 0,
              sellingPrice: sellingPriceVal,
              totalPurchaseValue: round2(addedQty * landedUnitCostVal),
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            };
            const docRef = await addDoc(collection(db, "products"), cleanFirestoreData(newProduct));
            productId = docRef.id;

            savedStickerItems.push({
              barcode: itemBarcode,
              productName: trimmedName,
              category: item.category,
              subCategory: item.subCategory,
              unit: item.unit,
              sellingPrice: sellingPriceVal,
              copies: Math.max(1, Math.min(20, Math.round(addedQty) || 1)),
            });
          }
          
          // Stock ledger record (records effective landed cost per unit)
          const ledgerDoc = {
            productId,
            productName: trimmedName,
            date: date,
            type: "purchase",
            refNo: purchaseData.refNo,
            quantity: addedQty,
            unit: item.unit,
            unitPrice: landedUnitCostVal,
            totalAmount: round2(addedQty * landedUnitCostVal),
            supplierId,
            supplierName: supplierNameStr,
            notes: `Base ৳${unitPriceVal} + Transport ৳${item.transportPerUnit || 0} = ৳${landedUnitCostVal} | Sell ৳${sellingPriceVal} | Barcode: ${itemBarcode}`,
            createdAt: new Date().toISOString()
          };
          await addDoc(collection(db, "stockLedger"), ledgerDoc);
        }
      }

      if (savedStickerItems.length > 0) {
        setLastSavedPurchaseStickers({ refNo: finalRefNo, items: savedStickerItems });
      }

      // 2. Increment supplier totals (Total purchases gross + Supplier Due minus return)
      await updateDoc(doc(db, "suppliers", supplierId), {
        totalAmount: increment(totalVal),
        purchaseDue: increment(netDue)
      });

      // 3. Create Supplier transaction event so it logs in the supplier profile view
      const sTx = {
        supplierId,
        date,
        type: "purchase",
        refNo: purchaseData.refNo,
        totalAmount: totalVal,
        paidAmount: paidVal,
        dueAmount: netDue,
        paymentMethod,
        notes: (notes + appendNotes).trim() || "Purchase Bill Registered",
        createdAt: new Date().toISOString()
      };
      await addDoc(collection(db, "supplierTransactions"), sTx);

      // 3b. Create an automatic companion Purchase Return Transaction event if returnVal > 0
      if (returnVal > 0) {
        const retTx: SupplierTransaction = {
          supplierId,
          date,
          type: "return",
          refNo: `RET-${purchaseData.refNo}`,
          totalAmount: returnVal,
          paymentMethod: "Due Adjusted",
          notes: `Auto adjustment on purchase: ${purchaseData.refNo}. ${notes}`.trim(),
          createdAt: new Date().toISOString()
        };
        await addDoc(collection(db, "supplierTransactions"), retTx);
      }

      // 4. Save Expense Transaction inside "transactions" collection to properly link with BI Reports
      if (paidVal > 0) {
        // Since paidVal is cash outflow at purchase time, record it as a transactional expense
        const txDoc: Transaction = {
          date: new Date(date + "T12:00:00").toISOString(),
          type: "expense",
          category: "Purchases",
          subCategory: supplierNameStr,
          amount: paidVal,
          paymentMethod,
          notes: `Paid on Purchase: ${purchaseData.refNo}. ${notes}`.trim(),
          createdBy: user.uid
        };
        await addDoc(collection(db, "transactions"), txDoc);

        // Deduct from bank if bank payment
        if (paymentMethod !== "Cash") {
          const bank = banks.find(b => b.name === paymentMethod);
          if (bank?.id) {
            await updateDoc(doc(db, "banks", bank.id), {
              balance: increment(-paidVal),
              lastUpdated: new Date().toISOString()
            });
          }
        }
      }

      // Reset fields & clear draft ONLY after save succeeds
      if (user?.uid) {
        await clearPurchaseDraft(user.uid);
      }
      setDraftRestoredNotice(false);
      setFormError(null);
      setSupplierId("");
      setTotalAmount("");
      setPaidAmount("");
      setWrittenReturn("");
      setNotes("");
      setInvoicePhotos([]);
      setInvoicePdfs([]);
      setRefNo("");
      setInrTotalAmount("");
      setInrPaidAmount("");
      setPurchaseItems([]);
      setIsItemsExpanded(false);
      setViewState("list");

      if (onSuccess) onSuccess();
    } catch (err: any) {
      console.error("Failed to save purchase (keeping form data & photos intact):", err);
      const errMsg = err?.message || "ইন্টারনেট বা সার্ভার সমস্যার কারণে সেভ হয়নি। আপনার ছবি ও তথ্য নিরাপদ আছে—আবার Save Purchase ক্লিক করুন।";
      setFormError(errMsg);
    } finally {
      purchaseSaveIntentRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Delete Purchase
  const confirmDeletePurchase = async () => {
    if (!isSuperAdmin || !purchaseToDelete) return;
    const p = purchaseToDelete;
    setPurchaseToDelete(null);
    try {
      if (!p.id) return;
      
      // 1. Delete main purchase document & any chunked HD attachments
      await deleteDoc(doc(db, "purchases", p.id));
      await deletePurchaseAttachments(p.id);

      // Revert Inventory Stock balances and clear stock ledger entries
      if (p.items && p.items.length > 0) {
        for (const item of p.items) {
          const productsRef = collection(db, "products");
          const q = query(productsRef, where("name", "==", item.productName));
          const querySnapshot = await getDocs(q);
          
          if (!querySnapshot.empty) {
            const productDoc = querySnapshot.docs[0];
            const productData = productDoc.data();
            const currentStock = productData.stock || 0;
            const itemQty = parseFloat(item.quantity as any) || 0;
            
            const newStock = Math.max(0, currentStock - itemQty);
            const price = productData.landedCostPrice || productData.lastPurchasePrice || 0;
            const newTotalValue = round2(newStock * price);
            
            await updateDoc(doc(db, "products", productDoc.id), {
              stock: newStock,
              totalPurchaseValue: newTotalValue,
              updatedAt: new Date().toISOString()
            });
          }
        }
        
        // Remove Stock Ledger entries representing this purchase
        const ledgerQuery = query(
          collection(db, "stockLedger"),
          where("refNo", "==", p.refNo)
        );
        const ledgerSnap = await getDocs(ledgerQuery);
        for (const ledgerDoc of ledgerSnap.docs) {
          await deleteDoc(doc(db, "stockLedger", ledgerDoc.id));
        }
      }

      // 2. Revert Supplier total caches and outstanding dues
      const originalNetDue = p.totalAmount - p.paidAmount - (p.writtenReturn || 0);
      await updateDoc(doc(db, "suppliers", p.supplierId), {
        totalAmount: increment(-p.totalAmount),
        purchaseDue: increment(-originalNetDue)
      });

      // 3. Clear companion supplierTransactions logs (both the purchase and the auto return)
      const supplierTxQuery = query(
        collection(db, "supplierTransactions"), 
        where("supplierId", "==", p.supplierId)
      );
      const supplierTxSnap = await getDocs(supplierTxQuery);
      for (const dDoc of supplierTxSnap.docs) {
        const txData = dDoc.data();
        if (txData.refNo === p.refNo || txData.refNo === `RET-${p.refNo}`) {
          await deleteDoc(doc(db, "supplierTransactions", dDoc.id));
        }
      }

      // 4. Clear general finance transactions logs to keep Reports & Audit Ledger correct
      const generalTxQuery = query(
        collection(db, "transactions"),
        where("category", "==", "Purchases")
      );
      const generalTxSnap = await getDocs(generalTxQuery);
      for (const dDoc of generalTxSnap.docs) {
        const txData = dDoc.data();
        // If the transaction is linked to this specific purchase invoice
        if (txData.notes?.includes(p.refNo)) {
          await deleteDoc(doc(db, "transactions", dDoc.id));
        }
      }

      // 5. Revert associated bank balance if paymentMethod was not cash
      if (p.paidAmount > 0 && p.paymentMethod !== "Cash") {
        const bank = banks.find(b => b.name === p.paymentMethod);
        if (bank?.id) {
          await updateDoc(doc(db, "banks", bank.id), {
            balance: increment(p.paidAmount),
            lastUpdated: new Date().toISOString()
          });
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, "purchases");
    }
  };

  // Submit Purchase Return Form (ONLY proceeds when Save Product Return button is explicitly clicked)
  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnSaveIntentRef.current) {
      return;
    }
    returnSaveIntentRef.current = false;
    setFormError(null);

    if (!supplierId) {
      setFormError("দয়া করে প্রথমে Supplier সিলেক্ট করুন।");
      return;
    }

    const amountVal = parseFloat(totalAmount) || 0;
    if (amountVal <= 0) {
      setFormError("Return amount must be greater than 0");
      return;
    }

    setIsSubmitting(true);
    try {
      const selectedSupplier = suppliers.find(s => s.id === supplierId);
      const supplierNameStr = selectedSupplier ? selectedSupplier.name : "Unknown Supplier";

      // 1. Create Supplier Transaction document of type "return"
      const returnTx: SupplierTransaction = {
        supplierId,
        date,
        type: "return",
        refNo: refNo || `RET-${Date.now()}`,
        totalAmount: amountVal,
        paymentMethod: adjustType === "refund" ? paymentMethod : "Due Adjusted",
        notes: (notes + (adjustType === "due" ? " (Automatically adjusted from due)" : "")).trim(),
        createdAt: new Date().toISOString()
      };

      await addDoc(collection(db, "supplierTransactions"), returnTx);

      // 2. Adjust balance (Always subtract the returned amount from the outstanding supplier due balance)
      await updateDoc(doc(db, "suppliers", supplierId), {
        purchaseDue: increment(-amountVal)
      });

      if (adjustType === "refund") {
        // Direct Refund: Create "income" Transaction in "transactions"
        const txDoc: Transaction = {
          date: new Date(date + "T12:00:00").toISOString(),
          type: "income",
          category: "Purchase Return",
          subCategory: supplierNameStr,
          amount: amountVal,
          paymentMethod,
          notes: `Refund for Purchase Return: ${returnTx.refNo}. ${notes}`.trim(),
          createdBy: user.uid
        };
        await addDoc(collection(db, "transactions"), txDoc);

        // Refund goes into bank/cash account
        if (paymentMethod !== "Cash") {
          const bank = banks.find(b => b.name === paymentMethod);
          if (bank?.id) {
            await updateDoc(doc(db, "banks", bank.id), {
              balance: increment(amountVal),
              lastUpdated: new Date().toISOString()
            });
          }
        }
      }

      // Reset fields
      if (user?.uid) {
        await clearPurchaseDraft(user.uid);
      }
      setDraftRestoredNotice(false);
      setFormError(null);
      setSupplierId("");
      setTotalAmount("");
      setNotes("");
      setInvoicePhotos([]);
      setInvoicePdfs([]);
      setRefNo("");
      setViewState("list");

      if (onSuccess) onSuccess();
    } catch (err: any) {
      console.error("Failed to save purchase return:", err);
      setFormError(err?.message || "সেভ করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।");
    } finally {
      returnSaveIntentRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Delete Purchase Return
  const confirmDeleteReturn = async () => {
    if (!isSuperAdmin || !returnToDelete) return;
    const tx = returnToDelete;
    setReturnToDelete(null);
    try {
      if (!tx.id) return;

      // 1. Revert Supplier balance (always adjusted from due)
      await updateDoc(doc(db, "suppliers", tx.supplierId), {
        purchaseDue: increment(tx.totalAmount)
      });

      // 2. Direct Refund: Revert cash/bank balance and delete companion income transaction if it was a refund
      if (tx.paymentMethod && tx.paymentMethod !== "Due Adjusted") {
        if (tx.paymentMethod !== "Cash") {
          const bank = banks.find(b => b.name === tx.paymentMethod);
          if (bank?.id) {
            await updateDoc(doc(db, "banks", bank.id), {
              balance: increment(-tx.totalAmount),
              lastUpdated: new Date().toISOString()
            });
          }
        }

        // Fetch companion transaction and delete it
        const txSnap = await getDocs(collection(db, "transactions"));
        const matchingTxDoc = txSnap.docs.find(d => {
          const data = d.data();
          return data.notes?.includes(tx.refNo) && data.type === "income";
        });
        if (matchingTxDoc) {
          await deleteDoc(doc(db, "transactions", matchingTxDoc.id));
        }
      }

      // Delete the return transaction
      await deleteDoc(doc(db, "supplierTransactions", tx.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, "supplierTransactions");
    }
  };

  // Submit Supplier Due Settlement Payment (ONLY proceeds when Record Due Payment button is explicitly clicked)
  const handleSubmitDuePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dueSaveIntentRef.current) {
      return;
    }
    dueSaveIntentRef.current = false;
    setFormError(null);

    if (!supplierId) {
      setFormError("দয়া করে প্রথমে Supplier সিলেক্ট করুন।");
      return;
    }
    const paidVal = parseFloat(payDueAmount) || 0;
    const lessVal = parseFloat(payLessAmount) || 0;
    const totalDueReduced = paidVal + lessVal;

    if (totalDueReduced <= 0) {
      setFormError("Please enter a payment amount or a less/discount amount.");
      return;
    }

    setIsSubmitting(true);
    try {
      const selectedSup = suppliers.find(s => s.id === supplierId);
      const supName = selectedSup ? selectedSup.name : "Unknown Supplier";

      let appendNotes = "";
      if (paidVal > 0 && lessVal > 0) {
        appendNotes = ` [Paid: ৳${paidVal.toFixed(2)} | Less/Discount: ৳${lessVal.toFixed(2)} | Cleared: ৳${totalDueReduced.toFixed(2)}]`;
      } else if (lessVal > 0 && paidVal === 0) {
        appendNotes = ` [Single Entry Less/Discount: ৳${lessVal.toFixed(2)} Cleared from Due]`;
      }

      // 1. Add expense transaction (only if cash/bank money was actually paid out)
      if (paidVal > 0) {
        const newTx: Transaction = {
          date: new Date(date + "T12:00:00").toISOString(),
          type: "expense",
          category: "Supplier Due Payment",
          amount: paidVal,
          paymentMethod,
          notes: notes.trim() ? `${notes.trim()} (Paid to ${supName})${appendNotes}` : `Supplier Due Settlement for ${supName}${appendNotes}`.trim(),
          createdBy: user.uid,
          subCategory: supName,
          supplierId
        };
        await addDoc(collection(db, "transactions"), newTx);
      }

      // 2. Decrement purchaseDue on supplier (deducts paidVal + lessVal)
      await updateDoc(doc(db, "suppliers", supplierId), {
        purchaseDue: increment(-totalDueReduced)
      });

      // 3. Log in supplierTransactions
      const sTx: SupplierTransaction = {
        supplierId,
        date,
        type: "payment",
        refNo: refNo || `PAY-${Math.floor(100000 + Math.random() * 900000)}`,
        totalAmount: paidVal,
        ...(lessVal > 0 ? { lessAmount: lessVal } : {}),
        ...(payReceiptPhotos.length > 0 ? { receiptPhotos: payReceiptPhotos } : {}),
        paymentMethod: paidVal > 0 ? paymentMethod : "Discount / Less (ছাড়)",
        notes: (notes.trim() ? `${notes.trim()}${appendNotes}` : (paidVal === 0 ? `Supplier Discount / Less Clearance${appendNotes}` : `Supplier Due Payment${appendNotes}`)).trim(),
        createdAt: new Date().toISOString()
      };
      await addDoc(collection(db, "supplierTransactions"), sTx);

      // 4. Update bank balance if not Cash and money was paid
      if (paidVal > 0 && paymentMethod !== "Cash") {
        const bank = banks.find(b => b.name === paymentMethod);
        if (bank?.id) {
          await updateDoc(doc(db, "banks", bank.id), {
            balance: increment(-paidVal),
            lastUpdated: new Date().toISOString()
          });
        }
      }

      if (user?.uid) {
        await clearPurchaseDraft(user.uid);
      }
      setDraftRestoredNotice(false);
      setFormError(null);
      setSupplierId("");
      setPayDueAmount("");
      setPayLessAmount("");
      setNotes("");
      setRefNo("");
      setPayReceiptPhotos([]);
      setViewState("list");
      if (onSuccess) onSuccess();
    } catch (err: any) {
      console.error("Failed to save supplier due payment:", err);
      setFormError(err?.message || "পেমেন্ট সেভ করতে সমস্যা হয়েছে। আপনার ছবি ও তথ্য নিরাপদ আছে—আবার চেষ্টা করুন।");
    } finally {
      dueSaveIntentRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Delete Due Payment Entry
  const confirmDeletePayment = async () => {
    if (!isSuperAdmin || !paymentToDelete) return;
    const tx = paymentToDelete;
    setPaymentToDelete(null);
    try {
      if (!tx.id) return;
      const totalAmountVal = tx.totalAmount || 0;
      const lessAmountVal = (tx as any).lessAmount || 0;
      const totalRevertDue = totalAmountVal + lessAmountVal;

      // 1. Revert Supplier balance (add back both paid and less amount to purchaseDue)
      await updateDoc(doc(db, "suppliers", tx.supplierId), {
        purchaseDue: increment(totalRevertDue)
      });

      // 2. Revert Bank balance if money was paid out and not Cash
      if (totalAmountVal > 0 && tx.paymentMethod && tx.paymentMethod !== "Cash") {
        const bank = banks.find(b => b.name === tx.paymentMethod);
        if (bank?.id) {
          await updateDoc(doc(db, "banks", bank.id), {
            balance: increment(totalAmountVal),
            lastUpdated: new Date().toISOString()
          });
        }
      }

      // 3. Delete matching transaction in transactions collection if present
      if (totalAmountVal > 0) {
        const txSnap = await getDocs(collection(db, "transactions"));
        const matchingTxDoc = txSnap.docs.find(d => {
          const data = d.data();
          return (data.supplierId === tx.supplierId || data.notes?.includes(tx.refNo)) && data.category === "Supplier Due Payment" && Math.abs(data.amount - totalAmountVal) < 0.01;
        });
        if (matchingTxDoc) {
          await deleteDoc(doc(db, "transactions", matchingTxDoc.id));
        }
      }

      // 4. Delete supplierTransaction
      await deleteDoc(doc(db, "supplierTransactions", tx.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, "supplierTransactions");
    }
  };

  const dynamicPurchases = computeDynamicPurchases(purchases, supplierTransactions, suppliers);

  const filteredPurchases = dynamicPurchases.filter((p) => {
    if (!matchesYearMonth(p.date, selectedYear, selectedMonth)) return false;
    const text = (p.supplierName + p.refNo + (p.notes || "")).toLowerCase();
    return text.includes(searchTerm.toLowerCase());
  });

  const purchaseReturns = supplierTransactions.filter(t => t.type === "return" && matchesYearMonth(t.date, selectedYear, selectedMonth));
  const filteredReturns = purchaseReturns.filter((r) => {
    const sName = suppliers.find(s => s.id === r.supplierId)?.name || "Unknown Supplier";
    const text = (sName + r.refNo + (r.notes || "")).toLowerCase();
    return text.includes(searchTerm.toLowerCase());
  });

  const duePaymentsList = supplierTransactions.filter(
    t => t.type === "payment" && matchesYearMonth(t.date, selectedYear, selectedMonth)
  );

  // Export purchases list to CSV (Excel compatible)
  const handleExportCSV = () => {
    const headers = ["Date", "Ref No", "Supplier Name", "Total Amount (৳)", "Paid Amount (৳)", "Due Amount (৳)", "Payment Method", "Notes"];
    const rows = filteredPurchases.map((p) => {
      return [
        p.date ? p.date.replace("T", " ") : "",
        p.refNo,
        p.supplierName,
        p.totalAmount.toFixed(2),
        p.paidAmount.toFixed(2),
        p.dueAmount.toFixed(2),
        p.paymentMethod,
        p.notes || ""
      ];
    });

    const csvContent = "\uFEFF" + [
      headers.join(","),
      ...rows.map(row => row.map(val => `"${String(val).replace(/"/g, '""')}"`).join(","))
    ].join("\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `Purchase_Ledger_${new Date().toISOString().split("T")[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePrintList = () => {
    window.print();
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200 print:bg-white print:p-0">
      {/* Header */}
      <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-100 pb-5 print:hidden">
        <div>
          <h2 className="text-3xl font-black tracking-tight text-slate-900 flex items-center gap-2">
            <ClipboardList className="w-8 h-8 text-slate-700" />
            {viewState === "form" 
              ? (subMenu === "purchases" ? "New Purchase" : subMenu === "returns" ? "New Purchase Return" : "Record Supplier Due Settlement") 
              : (subMenu === "purchases" ? "Purchase List" : subMenu === "returns" ? "Purchase Returns List" : "Supplier Due Payments Ledger")}
          </h2>
          <p className="text-sm font-medium text-slate-500 mt-1">
            {viewState === "form" 
              ? (subMenu === "purchases" ? "Log purchase bills manually without inventory selectors" : subMenu === "returns" ? "Record item or value returns to any supplier" : "Directly pay or clear outstanding supplier due balances") 
              : (subMenu === "purchases" ? "View historical purchase bills and scan uploads" : subMenu === "returns" ? "Track outstanding return value adjustments or direct refunds" : "View historical payments made towards clearing supplier due balances")}
          </p>
        </div>
        {viewState === "list" && (
          <YearMonthFilter
            selectedYear={selectedYear}
            selectedMonth={selectedMonth}
            onYearChange={setSelectedYear}
            onMonthChange={setSelectedMonth}
          />
        )}
      </header>

      {/* Tab Switcher */}
      <div className="flex border-b border-slate-200 print:hidden overflow-x-auto gap-4">
        <button
          type="button"
          onClick={() => {
            setSubMenu("purchases");
            setViewState("list");
          }}
          className={cn(
            "pb-3 px-4 font-bold text-sm transition-all relative cursor-pointer",
            subMenu === "purchases"
              ? "text-blue-600 border-b-2 border-blue-600"
              : "text-slate-400 hover:text-slate-600"
          )}
        >
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <ClipboardList className="w-4 h-4" /> Book Purchases
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSubMenu("returns");
            setViewState("list");
          }}
          className={cn(
            "pb-3 px-4 font-bold text-sm transition-all relative cursor-pointer",
            subMenu === "returns"
              ? "text-blue-600 border-b-2 border-blue-600"
              : "text-slate-400 hover:text-slate-600"
          )}
        >
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <RotateCcw className="w-4 h-4" /> Purchase Returns
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSubMenu("payDue");
            setPayReceiptPhotos([]);
            setViewState("form");
          }}
          className={cn(
            "pb-3 px-4 font-bold text-sm transition-all relative cursor-pointer",
            subMenu === "payDue"
              ? "text-emerald-600 border-b-2 border-emerald-600"
              : "text-slate-400 hover:text-slate-600"
          )}
        >
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <Wallet className="w-4 h-4" /> Supplier Due Payment
          </span>
        </button>
      </div>

      {/* Post-Purchase Barcode Stickers Ready Banner */}
      {lastSavedPurchaseStickers && (
        <div className="bg-emerald-50 border-2 border-emerald-300 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs print:hidden">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-black text-emerald-950">
                ক্রয় ({lastSavedPurchaseStickers.refNo}) সম্পন্ন — {lastSavedPurchaseStickers.items.length}টি পণ্যের বারকোড তৈরি হয়েছে!
              </p>
              <p className="text-xs text-emerald-800">
                পণ্যের গায়ে লাগানোর জন্য বারকোড স্টিকার এখনই প্রিন্ট করতে পারেন অথবা পরবর্তীতে ইনভেন্টরি থেকে প্রিন্ট করুন।
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => printBarcodeLabels(lastSavedPurchaseStickers.items, companyInfo)}
              className="px-4 py-2 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Printer className="w-4 h-4" />
              <span>বারকোড স্টিকার প্রিন্ট</span>
            </button>
            <button
              type="button"
              onClick={() => setLastSavedPurchaseStickers(null)}
              className="px-3 py-2 bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-200 rounded-xl text-xs font-bold cursor-pointer"
            >
              বন্ধ করুন
            </button>
          </div>
        </div>
      )}

      {/* Main Switch */}
      <AnimatePresence mode="wait">
        {viewState === "form" ? (
          subMenu === "purchases" ? (
            <motion.div
              key="purchase-form"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6 max-w-3xl mx-auto"
            >
              <form
                onSubmit={handleSubmitPurchase}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.target as HTMLElement)?.tagName === "INPUT") {
                    e.preventDefault();
                  }
                }}
                className="space-y-6"
              >
                {draftRestoredNotice && (
                  <div className="flex items-center justify-between gap-2 rounded-2xl bg-indigo-50 border border-indigo-200 px-3.5 py-2.5 text-xs font-bold text-indigo-800">
                    <span>অসম্পূর্ণ পারচেজ ড্রাফট ও ছবি স্বয়ংক্রিয়ভাবে পুনরুদ্ধার করা হয়েছে — সব তথ্য দিয়ে Save Purchase চাপুন।</span>
                    <button
                      type="button"
                      onClick={() => setDraftRestoredNotice(false)}
                      className="text-indigo-500 hover:text-indigo-800 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  
                  {/* Left Fields */}
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">
                        Supplier <span className="text-red-500">*</span>
                      </label>
                      <select
                        required
                        value={supplierId}
                        onChange={(e) => {
                          setSupplierId(e.target.value);
                          setInrTotalAmount("");
                          setInrPaidAmount("");
                        }}
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium text-gray-900"
                      >
                        <option value="">Select Supplier...</option>
                        {sortSuppliersByCode(suppliers).map(s => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.code}) - Due: ৳{(s.purchaseDue || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Purchase Date</label>
                      <input
                        type="date"
                        required
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Invoice/Ref No</label>
                      <input
                        type="text"
                        required
                        value={refNo}
                        onChange={(e) => setRefNo(e.target.value)}
                        placeholder="e.g. PUR-12345"
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Payment Method</label>
                      <div className="grid grid-cols-2 gap-3 mb-2">
                        <button
                          type="button"
                          onClick={() => setPaymentMethod("Cash")}
                          className={cn(
                            "flex items-center justify-center gap-1.5 p-3 rounded-xl border transition-all text-xs font-bold",
                            paymentMethod === "Cash" ? "border-gray-900 bg-gray-900 text-white" : "border-gray-200 text-gray-400 hover:border-gray-300"
                          )}
                        >
                          <Wallet className="w-3.5 h-3.5" /> Cash
                        </button>
                        <button
                          type="button"
                          onClick={() => setPaymentMethod(banks[0]?.name || "Bank")}
                          className={cn(
                            "flex items-center justify-center gap-1.5 p-3 rounded-xl border transition-all text-xs font-bold",
                            paymentMethod !== "Cash" ? "border-gray-900 bg-gray-900 text-white" : "border-gray-200 text-gray-400 hover:border-gray-300"
                          )}
                        >
                          <Landmark className="w-3.5 h-3.5" /> Bank
                        </button>
                      </div>

                      {paymentMethod !== "Cash" && banks.length > 0 && (
                        <select
                          value={paymentMethod}
                          onChange={(e) => setPaymentMethod(e.target.value)}
                          className="w-full p-2.5 bg-gray-50 rounded-xl border border-gray-200 text-xs font-medium focus:outline-none"
                        >
                          {banks.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
                        </select>
                      )}
                    </div>
                  </div>

                  {/* Right Fields */}
                  <div className="space-y-4">
                    {isIndianSupplier && (
                      <div className="p-4 bg-amber-50/50 border border-amber-200 rounded-3xl space-y-3 animate-in fade-in slide-in-from-top-4 duration-300">
                        <div className="flex items-center gap-2 text-amber-900 font-bold text-xs uppercase tracking-wider">
                          <span className="p-1 px-1.5 bg-amber-100 rounded text-[10px]">INR ⇄ BDT</span>
                          Indian Supplier Currency Exchange
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <div className="col-span-1">
                            <label className="block text-[9px] font-black uppercase text-amber-700 mb-1">Rate (₹100 = ৳)</label>
                            <input
                              type="number"
                              step="0.01"
                              value={exchangeRate}
                              onChange={(e) => handleExchangeRateChange(e.target.value)}
                              placeholder="143"
                              className="w-full p-2 bg-white rounded-xl border border-amber-200 text-xs font-bold text-amber-900 focus:outline-[#f59e0b]"
                            />
                          </div>
                          <div className="col-span-2">
                            <label className="block text-[9px] font-black uppercase text-amber-700 mb-1">Gross Purchase (₹ INR)</label>
                            <input
                              type="number"
                              step="0.01"
                              value={inrTotalAmount}
                              onChange={(e) => handleInrTotalChange(e.target.value)}
                              placeholder="₹0.00"
                              className="w-full p-2 bg-white rounded-xl border border-amber-200 text-xs font-bold text-amber-900 focus:outline-[#f59e0b]"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <div className="col-span-1">
                          </div>
                          <div className="col-span-2">
                            <label className="block text-[9px] font-black uppercase text-amber-700 mb-1">Paid Amount (₹ INR)</label>
                            <input
                              type="number"
                              step="0.01"
                              value={inrPaidAmount}
                              onChange={(e) => handleInrPaidChange(e.target.value)}
                              placeholder="₹0.00"
                              className="w-full p-2 bg-white rounded-xl border border-amber-200 text-xs font-bold text-[#10b981] focus:outline-[#10b981]"
                            />
                          </div>
                        </div>

                        <div className="text-[10px] text-amber-800 font-bold leading-normal pt-1.5 flex flex-col gap-1 bg-white/70 p-2.5 rounded-xl border border-amber-100/50">
                          <div className="flex justify-between">
                            <span>Calculated: ৳{(parseFloat(exchangeRate) > 0 ? ((parseFloat(inrTotalAmount) || 0) / parseFloat(exchangeRate)) * 100 : 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            <span>Paid: ৳{(parseFloat(exchangeRate) > 0 ? ((parseFloat(inrPaidAmount) || 0) / parseFloat(exchangeRate)) * 100 : 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                          </div>
                          <span className="text-[9px] text-amber-600 font-medium block border-t border-amber-100 pt-1 mt-0.5 text-center font-mono">
                            Formula: (INR / Rate) × 100
                          </span>
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">
                        Total Purchase Amount (৳) <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        required
                        value={totalAmount}
                        onChange={(e) => setTotalAmount(e.target.value)}
                        placeholder="0.00"
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Paid Amount (৳)</label>
                      <input
                        type="number"
                        step="0.01"
                        value={paidAmount}
                        onChange={(e) => setPaidAmount(e.target.value)}
                        placeholder="0.00"
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold text-sm text-green-600"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1 flex items-center justify-between">
                        <span>Purchase Return / Written Amount (৳)</span>
                        {writtenReturn && (
                          <span className="text-xs text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full font-bold">Auto Subtract</span>
                        )}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={writtenReturn}
                        onChange={(e) => setWrittenReturn(e.target.value)}
                        placeholder="0.00"
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold text-sm text-amber-600"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Calculate Due Amount (৳)</label>
                      <div className="p-3 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-mono font-bold text-red-600 flex justify-between items-center">
                        <span>৳ {dueAmount.toFixed(2)}</span>
                        {parseFloat(writtenReturn) > 0 && (
                          <span className="text-xs font-sans text-gray-500 font-semibold">
                            (Total: {totalAmount || 0} - Paid: {paidAmount || 0} - Return: {writtenReturn})
                          </span>
                        )}
                      </div>
                    </div>

                    <PurchaseAttachmentUploader
                      photos={invoicePhotos}
                      pdfs={invoicePdfs}
                      disabled={isSubmitting}
                      onChange={({ photos, pdfs }) => {
                        setInvoicePhotos(photos);
                        setInvoicePdfs(pdfs);
                      }}
                    />
                  </div>
                </div>

                {/* Expandable Itemized Purchase Section (Optional) */}
                <div className="border border-slate-200 rounded-3xl overflow-hidden bg-slate-50/50 shadow-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setIsItemsExpanded(!isItemsExpanded);
                      if (purchaseItems.length === 0) {
                        handleAddRow();
                      }
                    }}
                    className="w-full flex items-center justify-between p-4 bg-slate-100 hover:bg-slate-200/60 transition-colors text-left"
                  >
                    <div className="flex items-center gap-2">
                      <ClipboardList className="w-5 h-5 text-gray-600" />
                      <div>
                        <span className="font-extrabold text-sm text-slate-800">Add Purchase Items (Optional)</span>
                        <p className="text-[11px] text-gray-500 font-medium">Add row-by-row item details to automatically track stock and update inventory reports.</p>
                      </div>
                    </div>
                    <ChevronDown className={cn("w-5 h-5 text-gray-500 transition-transform duration-250", isItemsExpanded ? "rotate-180" : "")} />
                  </button>

                  <AnimatePresence>
                    {isItemsExpanded && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="p-4 border-t border-slate-200 overflow-hidden space-y-4"
                      >
                        <datalist id="purchase-top-categories-list">
                          {topPurchaseCategories.map((cat) => (
                            <option key={cat.name} value={cat.name} />
                          ))}
                        </datalist>
                        <datalist id="purchase-existing-products-list">
                          {products.map((prod) => (
                            <option key={prod.id || prod.name} value={prod.name} />
                          ))}
                        </datalist>

                        {purchaseItems.length === 0 ? (
                          <div className="text-center py-6">
                            <span className="text-xs text-slate-500">No items added yet. Click Add Row below to insert products.</span>
                          </div>
                        ) : (
                          <div className="space-y-4 max-h-[540px] overflow-y-auto pr-1">
                            {purchaseItems.map((item, index) => {
                              const pricing = calculatePurchaseItemPricing({
                                quantity: Number(item.quantity) || 0,
                                unitPrice: Number(item.unitPrice) || 0,
                                transportType: item.transportCostType || "amount",
                                transportValue: Number(item.transportCostValue) || 0,
                                profitType: item.profitType || "percent",
                                profitValue: Number(item.profitValue) || 0,
                              });
                              return (
                              <div key={index} className="p-4 bg-white rounded-2xl border border-slate-200 relative shadow-xs space-y-3">
                                {/* Row 1: Core Product Info */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5 items-end">
                                  <div className="space-y-1 lg:col-span-2">
                                    <label className="text-[10px] uppercase font-black tracking-wider text-slate-400">Product Name *</label>
                                    <input
                                      type="text"
                                      list="purchase-existing-products-list"
                                      required={isItemsExpanded}
                                      value={item.productName}
                                      onChange={(e) => handleRowChange(index, "productName", e.target.value)}
                                      placeholder="Cotton Fabric, Premium Shirt..."
                                      className="w-full p-2.5 text-xs font-bold rounded-xl border border-gray-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                    />
                                  </div>

                                  <div className="space-y-1">
                                    <label className="text-[10px] uppercase font-black tracking-wider text-slate-400">Category *</label>
                                    <input
                                      type="text"
                                      list="purchase-top-categories-list"
                                      required={isItemsExpanded}
                                      value={item.category}
                                      onChange={(e) => handleRowChange(index, "category", e.target.value)}
                                      placeholder="Fabric, Garment"
                                      className="w-full p-2.5 text-xs rounded-xl border border-gray-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                    />
                                  </div>

                                  <div className="space-y-1">
                                    <label className="text-[10px] uppercase font-black tracking-wider text-slate-400">Sub Category</label>
                                    <input
                                      type="text"
                                      value={item.subCategory}
                                      onChange={(e) => handleRowChange(index, "subCategory", e.target.value)}
                                      placeholder="Color / Size"
                                      className="w-full p-2.5 text-xs rounded-xl border border-gray-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                    />
                                  </div>

                                  <div className="space-y-1">
                                    <label className="text-[10px] uppercase font-black tracking-wider text-slate-400">Unit *</label>
                                    <select
                                      value={item.unit}
                                      onChange={(e) => handleRowChange(index, "unit", e.target.value)}
                                      className="w-full p-2.5 text-xs rounded-xl border border-gray-200 focus:outline-none focus:ring-1 focus:ring-blue-500 bg-white font-semibold"
                                    >
                                      <optgroup label="Fabric Business">
                                        <option value="Yard">Yard (গজ)</option>
                                        <option value="Meter">Meter (মিটার)</option>
                                        <option value="Roll">Roll (রোল)</option>
                                      </optgroup>
                                      <optgroup label="Garments & Ready-Made">
                                        <option value="Piece">Piece (পিস)</option>
                                        <option value="Pair">Pair (জোড়া)</option>
                                        <option value="Dozen">Dozen (ডজন)</option>
                                      </optgroup>
                                    </select>
                                  </div>

                                  <div className="space-y-1">
                                    <label className="text-[10px] uppercase font-black tracking-wider text-slate-400">Qty *</label>
                                    <input
                                      type="number"
                                      min="0.01"
                                      step="0.01"
                                      required={isItemsExpanded}
                                      value={item.quantity}
                                      onChange={(e) => handleRowChange(index, "quantity", e.target.value)}
                                      placeholder="0"
                                      className="w-full p-2.5 text-xs font-bold font-mono rounded-xl border border-gray-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                    />
                                  </div>

                                  <div className="space-y-1 flex items-end gap-1.5">
                                    <div className="flex-1">
                                      <label className="text-[10px] uppercase font-black tracking-wider text-slate-400">ক্রয় দর (Base) *</label>
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        required={isItemsExpanded}
                                        value={item.unitPrice}
                                        onChange={(e) => handleRowChange(index, "unitPrice", e.target.value)}
                                        placeholder="0.00"
                                        className="w-full p-2.5 text-xs font-bold font-mono rounded-xl border border-gray-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveRow(index)}
                                      className="w-8 h-9 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 flex items-center justify-center text-red-500 transition-colors cursor-pointer shrink-0"
                                      title="Remove item"
                                    >
                                      <X className="w-4 h-4" />
                                    </button>
                                  </div>
                                </div>

                                {/* Row 2: Transport Cost (৳ or %), Profit Margin (৳ or %), Auto Selling Price & Barcode */}
                                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2.5 border-t border-slate-100 bg-slate-50/70 p-2.5 rounded-xl">
                                  {/* Transport Cost */}
                                  <div className="md:col-span-3 space-y-1">
                                    <div className="flex items-center justify-between">
                                      <label className="text-[10px] font-black text-sky-800 uppercase flex items-center gap-1">
                                        <Truck className="w-3 h-3" /> ট্রান্সপোর্ট / ইউনিট
                                      </label>
                                      <div className="inline-flex rounded-md border border-slate-200 bg-white overflow-hidden">
                                        <button
                                          type="button"
                                          onClick={() => handleRowChange(index, "transportCostType", "amount" as PricingAdjustmentMode)}
                                          className={cn(
                                            "px-1.5 py-0.5 text-[10px] font-bold cursor-pointer",
                                            (item.transportCostType || "amount") === "amount" ? "bg-sky-600 text-white" : "text-slate-600 hover:bg-slate-100"
                                          )}
                                        >৳</button>
                                        <button
                                          type="button"
                                          onClick={() => handleRowChange(index, "transportCostType", "percent" as PricingAdjustmentMode)}
                                          className={cn(
                                            "px-1.5 py-0.5 text-[10px] font-bold cursor-pointer",
                                            item.transportCostType === "percent" ? "bg-sky-600 text-white" : "text-slate-600 hover:bg-slate-100"
                                          )}
                                        >%</button>
                                      </div>
                                    </div>
                                    <input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      value={item.transportCostValue ?? ""}
                                      onChange={(e) => handleRowChange(index, "transportCostValue", e.target.value)}
                                      placeholder={(item.transportCostType || "amount") === "percent" ? "যেমন: 5 %" : "যেমন: 20 ৳"}
                                      className="w-full p-2 text-xs font-bold font-mono rounded-lg border border-sky-200 bg-white focus:outline-none focus:ring-1 focus:ring-sky-500"
                                    />
                                    <span className="text-[10px] font-mono text-slate-500 block">
                                      +৳{pricing.transportPerUnit.toFixed(2)}/unit (মোট ৳{pricing.transportTotal.toFixed(2)})
                                    </span>
                                  </div>

                                  {/* Profit Margin */}
                                  <div className="md:col-span-3 space-y-1">
                                    <div className="flex items-center justify-between">
                                      <label className="text-[10px] font-black text-emerald-800 uppercase flex items-center gap-1">
                                        <TrendingUp className="w-3 h-3" /> প্রফিট / লাভ
                                      </label>
                                      <div className="inline-flex rounded-md border border-slate-200 bg-white overflow-hidden">
                                        <button
                                          type="button"
                                          onClick={() => handleRowChange(index, "profitType", "amount" as PricingAdjustmentMode)}
                                          className={cn(
                                            "px-1.5 py-0.5 text-[10px] font-bold cursor-pointer",
                                            item.profitType === "amount" ? "bg-emerald-600 text-white" : "text-slate-600 hover:bg-slate-100"
                                          )}
                                        >৳</button>
                                        <button
                                          type="button"
                                          onClick={() => handleRowChange(index, "profitType", "percent" as PricingAdjustmentMode)}
                                          className={cn(
                                            "px-1.5 py-0.5 text-[10px] font-bold cursor-pointer",
                                            (item.profitType || "percent") === "percent" ? "bg-emerald-600 text-white" : "text-slate-600 hover:bg-slate-100"
                                          )}
                                        >%</button>
                                      </div>
                                    </div>
                                    <input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      value={item.profitValue ?? ""}
                                      onChange={(e) => handleRowChange(index, "profitValue", e.target.value)}
                                      placeholder={(item.profitType || "percent") === "percent" ? "যেমন: 20 %" : "যেমন: 50 ৳"}
                                      className="w-full p-2 text-xs font-bold font-mono rounded-lg border border-emerald-200 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                                    />
                                    <span className="text-[10px] font-mono text-emerald-700 font-bold block">
                                      লাভ: +৳{pricing.profitPerUnit.toFixed(2)}/unit (মোট ৳{pricing.profitTotal.toFixed(2)})
                                    </span>
                                  </div>

                                  {/* Landed Cost & Auto Selling Price */}
                                  <div className="md:col-span-3 space-y-1">
                                    <label className="text-[10px] font-black text-indigo-800 uppercase block">
                                      বিক্রয় দর ({item.unit}) — অটো/এডিট
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      value={pricing.sellingPrice}
                                      onChange={(e) => handleDirectSellingPriceChange(index, e.target.value)}
                                      className="w-full p-2 text-xs font-black font-mono text-indigo-900 rounded-lg border border-indigo-200 bg-indigo-50/40 focus:bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                                    />
                                    <span className="text-[10px] font-mono text-slate-600 block">
                                      আসল খরচ: <strong className="text-slate-900">৳{pricing.landedUnitCost.toFixed(2)}</strong>
                                    </span>
                                  </div>

                                  {/* Auto-Generated Price-Alphabet Barcode */}
                                  <div className="md:col-span-3 space-y-1">
                                    <div className="flex items-center justify-between">
                                      <label className="text-[10px] font-black text-slate-600 uppercase flex items-center gap-1">
                                        <QrCode className="w-3 h-3" /> অটো বারকোড (আলফাবেট)
                                      </label>
                                      <button
                                        type="button"
                                        onClick={() => handleRegenerateRowBarcode(index)}
                                        className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-0.5 cursor-pointer"
                                        title="দাম অনুযায়ী আলফাবেট বারকোড তৈরি করুন"
                                      >
                                        <RefreshCw className="w-3 h-3" /> নতুন
                                      </button>
                                    </div>
                                    <input
                                      type="text"
                                      value={item.barcode || ""}
                                      onChange={(e) => handleRowChange(index, "barcode", e.target.value)}
                                      placeholder="দাম দিলে অটো কোড হবে"
                                      className="w-full p-2 text-xs font-mono font-bold tracking-wider uppercase rounded-lg border border-slate-200 bg-white"
                                    />
                                    {pricing.sellingPrice > 0 && (
                                      <div className="text-[10px] font-mono text-indigo-700 font-bold">
                                        ৳{pricing.sellingPrice} → {encodePriceToAlphabetCode(pricing.sellingPrice)}
                                      </div>
                                    )}
                                    {item.barcode && (
                                      <div className="pt-0.5 flex items-center justify-between gap-2">
                                        <BarcodeDisplay code={item.barcode} height={24} showText={true} className="px-1.5 py-0.5" />
                                        <button
                                          type="button"
                                          onClick={() =>
                                            printBarcodeLabels(
                                              [
                                                {
                                                  barcode: item.barcode || "",
                                                  productName: item.productName || "Product",
                                                  category: item.category,
                                                  subCategory: item.subCategory,
                                                  unit: item.unit,
                                                  sellingPrice: pricing.sellingPrice,
                                                  copies: Math.max(1, Math.min(20, Math.round(Number(item.quantity) || 1))),
                                                },
                                              ],
                                              companyInfo
                                            )
                                          }
                                          className="text-[10px] font-bold px-2 py-1 rounded-lg bg-slate-900 text-white hover:bg-black cursor-pointer shrink-0"
                                        >
                                          প্রিন্ট
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                            })}
                          </div>
                        )}

                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-3 border-t border-slate-200/60">
                          <button
                            type="button"
                            onClick={handleAddRow}
                            className="bg-white hover:bg-slate-50 text-slate-700 font-bold py-2.5 px-4 rounded-xl border border-slate-200 transition-colors shadow-xs flex items-center gap-1.5 text-xs cursor-pointer self-start"
                          >
                            <Plus className="w-4 h-4 text-slate-500" />
                            Add Item Row
                          </button>

                          {purchaseItems.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2.5 bg-white p-3 rounded-2xl border border-slate-200 shadow-xs text-xs">
                              <div>
                                <span className="text-[10px] font-black uppercase text-slate-400 block">ক্রয় (Base)</span>
                                <span className="font-mono font-extrabold text-slate-800">৳{itemsTotalSum.toFixed(2)}</span>
                              </div>
                              <span className="text-slate-300">+</span>
                              <div>
                                <span className="text-[10px] font-black uppercase text-sky-600 block">ট্রান্সপোর্ট</span>
                                <span className="font-mono font-extrabold text-sky-700">৳{itemsTransportSum.toFixed(2)}</span>
                              </div>
                              <span className="text-slate-300">=</span>
                              <div>
                                <span className="text-[10px] font-black uppercase text-slate-500 block">আসল খরচ (Landed)</span>
                                <span className="font-mono font-black text-slate-900">৳{itemsLandedSum.toFixed(2)}</span>
                              </div>
                              <div className="h-6 w-px bg-slate-200 mx-1 hidden sm:block" />
                              <div>
                                <span className="text-[10px] font-black uppercase text-indigo-600 block">সম্ভাব্য বিক্রয়</span>
                                <span className="font-mono font-black text-indigo-700">৳{itemsExpectedSellingSum.toFixed(2)}</span>
                              </div>
                              <div>
                                <span className="text-[10px] font-black uppercase text-emerald-600 block">সম্ভাব্য লাভ</span>
                                <span className="font-mono font-black text-emerald-700">৳{itemsExpectedProfitSum.toFixed(2)}</span>
                              </div>
                              <div className="flex items-center gap-1.5 ml-auto">
                                <button
                                  type="button"
                                  onClick={handleApplyItemsTotal}
                                  className="bg-[#00c0ef] hover:bg-[#00acd6] text-white text-[10px] font-black uppercase tracking-wider py-1.5 px-2.5 rounded-lg transition-colors cursor-pointer"
                                  title="Use base supplier total as Bill Total"
                                >
                                  Use Base
                                </button>
                                {itemsTransportSum > 0 && (
                                  <button
                                    type="button"
                                    onClick={handleApplyLandedTotal}
                                    className="bg-slate-900 hover:bg-black text-white text-[10px] font-black uppercase tracking-wider py-1.5 px-2.5 rounded-lg transition-colors cursor-pointer"
                                    title="Use Base + Transport as Bill Total"
                                  >
                                    Use +Transport
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Purchase Notes</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Purchased raw materials, boxes, bags, etc."
                    className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs resize-none"
                  />
                </div>

                {formError && (
                  <div className="flex items-start gap-2 rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-xs font-bold text-red-700">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{formError}</span>
                  </div>
                )}

                {/* Action buttons */}
                <div className="flex items-center justify-center gap-4 pt-4 border-t border-gray-100">
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    onClick={() => {
                      purchaseSaveIntentRef.current = true;
                    }}
                    className="bg-[#00a65a] hover:bg-[#008d4c] text-white font-semibold py-3 px-10 rounded-xl transition-all shadow-md cursor-pointer disabled:opacity-50 text-sm font-bold"
                  >
                    {isSubmitting ? "Saving..." : "Save Purchase"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (user?.uid) {
                        void clearPurchaseDraft(user.uid);
                      }
                      setDraftRestoredNotice(false);
                      setFormError(null);
                      setInvoicePhotos([]);
                      setInvoicePdfs([]);
                      setPurchaseItems([]);
                      setIsItemsExpanded(false);
                      setViewState("list");
                    }}
                    className="bg-slate-200 hover:bg-slate-300 text-gray-700 font-semibold py-3 px-10 rounded-xl transition-all cursor-pointer text-sm font-bold"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </motion.div>
          ) : subMenu === "returns" ? (
            <motion.div
              key="purchase-return-form-view"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6 max-w-3xl mx-auto"
            >
              <form
                onSubmit={handleSubmitReturn}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.target as HTMLElement)?.tagName === "INPUT") {
                    e.preventDefault();
                  }
                }}
                className="space-y-6"
              >
                <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                  <RotateCcw className="w-5 h-5 text-amber-500" />
                  <h3 className="font-bold text-lg text-slate-950">Record Supplier Purchase Return</h3>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  
                  {/* Left Fields */}
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">
                        Supplier <span className="text-red-500">*</span>
                      </label>
                      <select
                        required
                        value={supplierId}
                        onChange={(e) => setSupplierId(e.target.value)}
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium text-gray-900"
                      >
                        <option value="">Select Supplier...</option>
                        {sortSuppliersByCode(suppliers).map(s => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.code}) - Due: ৳{(s.purchaseDue || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Return Date</label>
                      <input
                        type="date"
                        required
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm text-gray-900 font-medium"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Return Ref No</label>
                      <input
                        type="text"
                        required
                        value={refNo}
                        onChange={(e) => setRefNo(e.target.value)}
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono text-sm text-gray-900 font-medium"
                      />
                    </div>
                  </div>

                  {/* Right Fields */}
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">
                        Return Value Amount (৳) <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        required
                        value={totalAmount}
                        onChange={(e) => setTotalAmount(e.target.value)}
                        placeholder="0.00"
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 font-bold text-sm text-amber-600"
                      />
                      {suppliers.find(s => s.id === supplierId) && adjustType === "due" && (
                        <div className="mt-2.5 p-3 bg-sky-50 rounded-2xl border border-sky-100 text-xs text-sky-800 flex flex-col gap-1">
                          <div className="flex justify-between">
                            <span>Current Outstanding Due:</span>
                            <span className="font-bold">৳{(suppliers.find(s => s.id === supplierId)?.purchaseDue || 0).toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between text-amber-600">
                            <span>Return Worth (Subtracting):</span>
                            <span className="font-bold">- ৳{(parseFloat(totalAmount) || 0).toFixed(2)}</span>
                          </div>
                          <hr className="border-sky-200/50 my-1" />
                          <div className="flex justify-between font-bold text-emerald-700">
                            <span>Estimated Remaining Due:</span>
                            <span>৳{Math.max(0, (suppliers.find(s => s.id === supplierId)?.purchaseDue || 0) - (parseFloat(totalAmount) || 0)).toFixed(2)}</span>
                          </div>
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Adjustment Action</label>
                      <div className="grid grid-cols-2 gap-3 mb-2">
                        <button
                          type="button"
                          onClick={() => setAdjustType("due")}
                          className={cn(
                            "flex flex-col items-center justify-center p-3 rounded-xl border transition-all text-xs font-bold gap-1 text-center cursor-pointer",
                            adjustType === "due" ? "border-sky-500 bg-sky-50 text-sky-700 shadow-xs" : "border-gray-200 text-gray-400 hover:border-gray-300"
                          )}
                        >
                          <Check className="w-4 h-4" />
                          <span>Adjust From Due</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setAdjustType("refund")}
                          className={cn(
                            "flex flex-col items-center justify-center p-3 rounded-xl border transition-all text-xs font-bold gap-1 text-center cursor-pointer",
                            adjustType === "refund" ? "border-emerald-600 bg-emerald-50 text-emerald-700 shadow-xs" : "border-gray-200 text-gray-400 hover:border-gray-300"
                          )}
                        >
                          <Wallet className="w-4 h-4" />
                          <span>Account Refund</span>
                        </button>
                      </div>
                    </div>

                    {adjustType === "refund" && (
                      <div>
                        <label className="block text-sm font-semibold text-gray-700 mb-1">Refund Account Selector</label>
                        <div className="grid grid-cols-2 gap-3 mb-2">
                          <button
                            type="button"
                            onClick={() => setPaymentMethod("Cash")}
                            className={cn(
                              "flex items-center justify-center gap-1.5 p-3 rounded-xl border transition-all text-xs font-bold cursor-pointer",
                              paymentMethod === "Cash" ? "border-gray-900 bg-gray-900 text-white" : "border-gray-200 text-gray-400 hover:border-gray-300"
                            )}
                          >
                            <Wallet className="w-3.5 h-3.5" /> Cash
                          </button>
                          <button
                            type="button"
                            onClick={() => setPaymentMethod(banks[0]?.name || "Bank")}
                            className={cn(
                              "flex items-center justify-center gap-1.5 p-3 rounded-xl border transition-all text-xs font-bold cursor-pointer",
                              paymentMethod !== "Cash" ? "border-gray-900 bg-gray-900 text-white" : "border-gray-200 text-gray-400 hover:border-gray-300"
                            )}
                          >
                            <Landmark className="w-3.5 h-3.5" /> Bank
                          </button>
                        </div>

                        {paymentMethod !== "Cash" && banks.length > 0 && (
                          <select
                            value={paymentMethod}
                            onChange={(e) => setPaymentMethod(e.target.value)}
                            className="w-full p-2.5 bg-gray-50 rounded-xl border border-gray-200 text-xs font-medium focus:outline-none"
                          >
                            {banks.map(b => <option key={b.id} value={b.name}>{b.name}</option>)}
                          </select>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Return Reason / Damage Specifications</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Provide clear reasons for this product return"
                    className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs resize-none"
                  />
                </div>

                {formError && (
                  <div className="flex items-start gap-2 rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-xs font-bold text-red-700">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{formError}</span>
                  </div>
                )}

                {/* Return Form Action buttons */}
                <div className="flex items-center justify-center gap-4 pt-4 border-t border-gray-100">
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    onClick={() => {
                      returnSaveIntentRef.current = true;
                    }}
                    className="bg-amber-600 hover:bg-amber-600 text-white font-bold py-3 px-10 rounded-xl transition-all shadow-md cursor-pointer disabled:opacity-50 text-sm"
                  >
                    {isSubmitting ? "Saving Return..." : "Save Product Return"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (user?.uid) {
                        void clearPurchaseDraft(user.uid);
                      }
                      setDraftRestoredNotice(false);
                      setFormError(null);
                      setViewState("list");
                    }}
                    className="bg-slate-200 hover:bg-slate-300 text-gray-700 font-semibold py-3 px-10 rounded-xl transition-all cursor-pointer text-sm font-bold"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </motion.div>
          ) : (
            <motion.div
              key="due-payment-form"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6 max-w-3xl mx-auto"
            >
              <form
                onSubmit={handleSubmitDuePayment}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.target as HTMLElement)?.tagName === "INPUT") {
                    e.preventDefault();
                  }
                }}
                className="space-y-6"
              >
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <Wallet className="w-5 h-5 text-emerald-600" />
                    <h3 className="font-bold text-lg text-slate-950">Record Supplier Due Settlement Payment</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewState("list")}
                    className="text-xs font-bold text-slate-500 hover:text-slate-800 bg-slate-100 px-3 py-1.5 rounded-xl transition-all cursor-pointer"
                  >
                    View Payment Logs
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Left Fields */}
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">
                        Supplier <span className="text-red-500">*</span>
                      </label>
                      <select
                        required
                        value={supplierId}
                        onChange={(e) => {
                          setSupplierId(e.target.value);
                          const selected = suppliers.find(s => s.id === e.target.value);
                          if (selected && (selected.purchaseDue || 0) > 0) {
                            setPayDueAmount(selected.purchaseDue.toFixed(2));
                          } else {
                            setPayDueAmount("");
                          }
                        }}
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-sm font-medium text-gray-900"
                      >
                        <option value="">Select Supplier to Settle Due...</option>
                        {sortSuppliersByCode(suppliers).map(s => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.code}) - Due: ৳{(s.purchaseDue || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Payment Date</label>
                      <input
                        type="date"
                        required
                        value={date}
                        onChange={(e) => setDate(e.target.value)}
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-sm text-gray-900 font-medium"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Reference / Voucher No</label>
                      <input
                        type="text"
                        required
                        value={refNo}
                        onChange={(e) => setRefNo(e.target.value)}
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono text-sm text-gray-900 font-medium"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Payment Source / Method</label>
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value)}
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-sm font-medium text-gray-900"
                      >
                        <option value="Cash">Cash in Hand</option>
                        {banks.map(b => (
                          <option key={b.id} value={b.name}>
                            {b.name} (Balance: ৳{b.balance.toLocaleString()})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Right Fields */}
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-xs font-semibold text-gray-700">
                            Paid Amount (৳) <span className="text-gray-400 font-normal text-[10px]">(Optional)</span>
                          </label>
                          {selectedSupplierObj && (selectedSupplierObj.purchaseDue || 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayDueAmount((selectedSupplierObj.purchaseDue || 0).toFixed(2));
                                setPayLessAmount("");
                              }}
                              className="text-[10px] font-bold text-emerald-600 hover:text-emerald-800 underline cursor-pointer"
                            >
                              Pay Full
                            </button>
                          )}
                        </div>
                        <input
                          type="number"
                          step="0.01"
                          value={payDueAmount}
                          onChange={(e) => setPayDueAmount(e.target.value)}
                          placeholder="0.00 (or leave 0 for Less only)"
                          className="w-full p-2.5 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-bold text-sm text-emerald-700 font-mono"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-xs font-semibold text-gray-700">
                            Add Less / Discount (৳ ছাড়)
                          </label>
                          {selectedSupplierObj && (selectedSupplierObj.purchaseDue || 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayLessAmount((selectedSupplierObj.purchaseDue || 0).toFixed(2));
                                setPayDueAmount("0");
                              }}
                              className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 underline cursor-pointer"
                            >
                              Less Full Due
                            </button>
                          )}
                        </div>
                        <input
                          type="number"
                          step="0.01"
                          value={payLessAmount}
                          onChange={(e) => setPayLessAmount(e.target.value)}
                          placeholder="0.00 (Single entry Less allowed)"
                          className="w-full p-2.5 rounded-2xl border border-indigo-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-bold text-sm text-indigo-700 font-mono bg-indigo-50/20"
                        />
                      </div>
                    </div>

                    {selectedSupplierObj && (
                      <div className="p-4 bg-emerald-50/70 border border-emerald-100 rounded-2xl text-xs space-y-2">
                        <div className="flex justify-between text-slate-600">
                          <span>Current Outstanding Due:</span>
                          <span className="font-bold font-mono text-red-600">৳{(selectedSupplierObj.purchaseDue || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                        </div>
                        <div className="flex justify-between text-slate-600">
                          <span>Paid Outflow Amount:</span>
                          <span className="font-bold font-mono text-emerald-700">- ৳{(parseFloat(payDueAmount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                        </div>
                        {(parseFloat(payLessAmount) || 0) > 0 && (
                          <div className="flex justify-between text-indigo-700 font-medium">
                            <span>Add Less / Discount (ছাড়):</span>
                            <span className="font-bold font-mono">- ৳{(parseFloat(payLessAmount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                          </div>
                        )}
                        <hr className="border-emerald-200/60" />
                        <div className="flex justify-between text-slate-800 font-bold">
                          <span>Total Due Cleared:</span>
                          <span className="font-mono text-indigo-700 font-black">
                            ৳{((parseFloat(payDueAmount) || 0) + (parseFloat(payLessAmount) || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                            {(parseFloat(payDueAmount) || 0) === 0 && (parseFloat(payLessAmount) || 0) > 0 && (
                              <span className="text-[10px] font-sans text-indigo-600 font-normal ml-1.5">(Single Entry Less)</span>
                            )}
                          </span>
                        </div>
                        <div className="flex justify-between font-bold text-slate-900 text-sm">
                          <span>Estimated Remaining Due:</span>
                          <span className="font-mono text-slate-900">
                            ৳{Math.max(0, (selectedSupplierObj.purchaseDue || 0) - (parseFloat(payDueAmount) || 0) - (parseFloat(payLessAmount) || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Reference Notes / Comments</label>
                      <textarea
                        rows={3}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Add details about cheque no, online transfer ref, discount clearance, or receipt notes..."
                        className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-sm text-gray-900 font-medium"
                      />
                    </div>
                  </div>
                </div>

                {/* Multiple Receipt / Deposit Slip Photos */}
                <ReceiptPhotoUploader
                  photos={payReceiptPhotos}
                  onChange={setPayReceiptPhotos}
                />

                {formError && (
                  <div className="flex items-start gap-2 rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-xs font-bold text-red-700">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{formError}</span>
                  </div>
                )}

                <div className="flex items-center justify-center gap-4 pt-4 border-t border-gray-100">
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    onClick={() => {
                      dueSaveIntentRef.current = true;
                    }}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 px-10 rounded-xl transition-all shadow-md cursor-pointer disabled:opacity-50 text-sm flex items-center gap-2"
                  >
                    <Wallet className="w-4 h-4" />
                    <span>{isSubmitting ? "Recording..." : "Record Due Payment"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (user?.uid) {
                        void clearPurchaseDraft(user.uid);
                      }
                      setDraftRestoredNotice(false);
                      setFormError(null);
                      setPayReceiptPhotos([]);
                      setViewState("list");
                    }}
                    className="bg-slate-200 hover:bg-slate-300 text-gray-700 font-semibold py-3 px-10 rounded-xl transition-all cursor-pointer text-sm"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </motion.div>
          )
        ) : (
          subMenu === "purchases" ? (
            <motion.div
              key="purchase-list-view"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="space-y-6"
            >
              {/* Box Header Controls */}
              <div className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6">
                  <h2 className="text-xl font-bold text-gray-900">Historical Purchases Ledger</h2>
                  <button
                    type="button"
                    onClick={() => {
                      setFormError(null);
                      setDraftRestoredNotice(false);
                      setSupplierId("");
                      setTotalAmount("");
                      setPaidAmount("");
                      setWrittenReturn("");
                      setNotes("");
                      setInvoicePhotos([]);
                      setInvoicePdfs([]);
                      setRefNo("");
                      setViewState("form");
                    }}
                    className="bg-[#00c0ef] hover:bg-[#00acd6] text-white font-bold py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center gap-2 text-sm cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> New Manual Purchase
                  </button>
                </div>

                {/* Filters & Grid Buttons */}
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-4">
                  <div className="flex items-center gap-2 text-sm text-gray-600">
                    <span>Show</span>
                    <select
                      value={entriesLimit}
                      onChange={(e) => setEntriesLimit(parseInt(e.target.value))}
                      className="border border-gray-200 rounded-lg p-1.5 bg-gray-50 text-xs font-bold"
                    >
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                      <option value={150}>150</option>
                      <option value={200}>200</option>
                      <option value={250}>250</option>
                    </select>
                    <span>entries</span>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={handleExportCSV}
                      className="bg-emerald-600 hover:bg-[#008d4ccc] text-white text-xs font-semibold py-1.5 px-3 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer border border-[#00a65a]"
                    >
                      <Download className="w-4 h-4" /> Export Excel
                    </button>
                    <button
                      type="button"
                      onClick={handlePrintList}
                      className="bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold py-1.5 px-3 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer border border-sky-600"
                    >
                      <Printer className="w-4 h-4" /> Print / Save PDF
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-sm text-gray-600 font-medium">Search:</span>
                    <div className="relative">
                      <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Supplier / Ref..."
                        className="border border-gray-200 rounded-lg py-1.5 pl-3 pr-8 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 w-48 bg-gray-50"
                      />
                      <Search className="w-4 h-4 text-gray-400 absolute right-2.5 top-2.5" />
                    </div>
                  </div>
                </div>

                {/* Purchase Table */}
                <div className="overflow-x-auto rounded-xl border border-gray-200">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#3182ce] text-white uppercase text-[11px] tracking-wider font-bold">
                        <th className="p-3.5">Date</th>
                        <th className="p-3.5">Invoice/Ref No</th>
                        <th className="p-3.5">Supplier Name</th>
                        <th className="p-3.5 text-right font-bold">Total Amount</th>
                        <th className="p-3.5 text-right flex-nowrap">Paid</th>
                        <th className="p-3.5 text-right font-bold">Due Amount</th>
                        <th className="p-3.5">Payment Method</th>
                        <th className="p-3.5 text-center">Invoice Photo / PDF</th>
                        <th className="p-3.5 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-sm text-gray-700">
                      {loading ? (
                        <tr>
                          <td colSpan={9} className="p-10 text-center text-gray-400">Loading purchases...</td>
                        </tr>
                      ) : filteredPurchases.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="p-6 text-center text-gray-400">No purchases found.</td>
                        </tr>
                      ) : (
                        filteredPurchases.slice(0, entriesLimit).map((p) => (
                          <tr key={p.id} className="hover:bg-slate-50 transition-colors">
                            <td className="p-3.5 font-medium whitespace-nowrap">{p.date}</td>
                            <td className="p-3.5 font-bold font-mono text-gray-500">{p.refNo}</td>
                            <td className="p-3.5 font-semibold text-gray-900">{p.supplierName}</td>
                            <td className="p-3.5 text-right font-bold text-gray-900">
                              {formatCurrency(p.totalAmount)}
                            </td>
                            <td className="p-3.5 text-right font-medium text-green-600">
                              {formatCurrency(p.paidAmount)}
                            </td>
                            <td className="p-3.5 text-right font-semibold text-red-600 font-mono">
                              {formatCurrency(p.dueAmount)}
                            </td>
                            <td className="p-3.5">
                              <span className="bg-slate-100 px-2.5 py-0.5 rounded text-xs font-semibold text-gray-600">
                                {p.paymentMethod}
                              </span>
                            </td>
                            <td className="p-3.5 text-center">
                              {(() => {
                                const inlinePhotos = getPurchasePhotos(p);
                                const inlinePdfs = getLegacyInlinePdfs(p);
                                const photoCount = Math.max(inlinePhotos.length, p.hdPhotoCount || 0);
                                const pdfCount = Math.max(inlinePdfs.length, p.pdfCount || 0);
                                if (photoCount === 0 && pdfCount === 0) {
                                  return <span className="text-xs text-gray-400">No File</span>;
                                }
                                return (
                                  <div className="inline-flex items-center justify-center gap-1.5 flex-wrap">
                                    {photoCount > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => openPurchaseModal(p)}
                                        className="inline-flex items-center gap-1 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2 py-1 text-[11px] text-blue-700 font-bold cursor-pointer"
                                      >
                                        <Image className="w-3 h-3" />
                                        {photoCount > 1 ? `${photoCount} HD Photos` : "HD Photo"}
                                      </button>
                                    )}
                                    {pdfCount > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => openPurchaseModal(p)}
                                        className="inline-flex items-center gap-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 px-2 py-1 text-[11px] text-rose-700 font-bold cursor-pointer"
                                      >
                                        <FileText className="w-3 h-3" />
                                        {pdfCount > 1 ? `${pdfCount} PDFs` : "PDF"}
                                      </button>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="p-3.5 text-center space-x-2 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openPurchaseModal(p)}
                                title="Details"
                                className="text-blue-500 hover:text-blue-700 inline-block p-1 hover:bg-blue-50 rounded cursor-pointer"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              {isSuperAdmin && (
                                <button
                                  type="button"
                                  onClick={() => setPurchaseToDelete(p)}
                                  title="Delete"
                                  className="text-red-600 hover:text-red-700 inline-block p-1 hover:bg-red-50 rounded cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </motion.div>
          ) : subMenu === "returns" ? (
            <motion.div
              key="purchase-return-list-view"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="space-y-6"
            >
              {/* Box Header Controls */}
              <div className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6">
                  <div>
                    <h2 className="text-xl font-bold text-gray-900">Historical Purchase Returns Ledger</h2>
                    <p className="text-xs text-slate-500 mt-1">Logs of supplier items returned, adjusted from dues, or direct account refunds.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFormError(null);
                      setSupplierId("");
                      setTotalAmount("");
                      setNotes("");
                      setRefNo("");
                      setViewState("form");
                    }}
                    className="bg-amber-500 hover:bg-amber-600 text-white font-bold py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center gap-2 text-sm cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> Log New Return
                  </button>
                </div>

                {/* Filters & Grid Buttons */}
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-4">
                  <div className="flex items-center gap-2 text-sm text-gray-600">
                    <span>Show</span>
                    <select
                      value={entriesLimit}
                      onChange={(e) => setEntriesLimit(parseInt(e.target.value))}
                      className="border border-gray-200 rounded-lg p-1.5 bg-gray-50 text-xs font-bold"
                    >
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                      <option value={150}>150</option>
                      <option value={200}>200</option>
                      <option value={250}>250</option>
                    </select>
                    <span>entries</span>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        const headers = ["Return Date", "Ref No", "Supplier Name", "Returned Value (৳)", "Adjustment Mode", "Notes"];
                        const rows = filteredReturns.map((r) => {
                          const sName = suppliers.find(s => s.id === r.supplierId)?.name || "Unknown Supplier";
                          return [
                            r.date,
                            r.refNo,
                            sName,
                            r.totalAmount.toFixed(2),
                            r.paymentMethod || "Due Adjusted",
                            r.notes || ""
                          ];
                        });

                        const csvContent = "\uFEFF" + [
                          headers.join(","),
                          ...rows.map(row => row.map(val => `"${String(val).replace(/"/g, '""')}"`).join(","))
                        ].join("\n");

                        const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
                        const url = URL.createObjectURL(blob);
                        const link = document.createElement("a");
                        link.href = url;
                        link.setAttribute("download", `Purchase_Returns_Ledger_${new Date().toISOString().split("T")[0]}.csv`);
                        document.body.appendChild(link);
                        link.click();
                        document.body.removeChild(link);
                      }}
                      className="bg-[#00a65a] hover:bg-[#008d4ccc] text-white text-xs font-semibold py-1.5 px-3 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer border border-[#00a65a]"
                    >
                      <Download className="w-4 h-4" /> Export Excel
                    </button>
                    <button
                      type="button"
                      onClick={handlePrintList}
                      className="bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold py-1.5 px-3 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer border border-sky-600"
                    >
                      <Printer className="w-4 h-4" /> Print / Save PDF
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-sm text-gray-600 font-medium">Search:</span>
                    <div className="relative">
                      <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Ref / Notes..."
                        className="border border-gray-200 rounded-lg py-1.5 pl-3 pr-8 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 w-48 bg-gray-50"
                      />
                      <Search className="w-4 h-4 text-gray-400 absolute right-2.5 top-2.5" />
                    </div>
                  </div>
                </div>

                {/* Return Table */}
                <div className="overflow-x-auto rounded-xl border border-gray-200">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#3182ce] text-white uppercase text-[11px] tracking-wider font-bold">
                        <th className="p-3.5">Date</th>
                        <th className="p-3.5">Return Ref No</th>
                        <th className="p-3.5">Supplier Name</th>
                        <th className="p-3.5 text-right font-bold">Return Value</th>
                        <th className="p-3.5">Adjustment Mode</th>
                        <th className="p-3.5 flex-1">Reason Notes</th>
                        <th className="p-3.5 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-sm text-gray-700">
                      {loading ? (
                        <tr>
                          <td colSpan={7} className="p-10 text-center text-gray-400">Loading purchase returns...</td>
                        </tr>
                      ) : filteredReturns.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="p-6 text-center text-gray-400">No returns found.</td>
                        </tr>
                      ) : (
                        filteredReturns.slice(0, entriesLimit).map((r) => {
                          const sName = suppliers.find(s => s.id === r.supplierId)?.name || "Unknown Supplier";
                          return (
                            <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                              <td className="p-3.5 font-medium whitespace-nowrap">{r.date}</td>
                              <td className="p-3.5 font-bold font-mono text-gray-500">{r.refNo}</td>
                              <td className="p-3.5 font-semibold text-gray-900">{sName}</td>
                              <td className="p-3.5 text-right font-bold text-amber-600 font-mono">
                                {formatCurrency(r.totalAmount)}
                              </td>
                              <td className="p-3.5">
                                <span className={cn(
                                  "px-2.5 py-1 rounded text-xs font-bold",
                                  r.paymentMethod === "Due Adjusted" ? "bg-sky-50 text-sky-700 border border-sky-200" : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                )}>
                                  {r.paymentMethod || "Due Adjusted"}
                                </span>
                              </td>
                              <td className="p-3.5 italic text-gray-500 max-w-xs truncate" title={r.notes}>
                                {r.notes || "-"}
                              </td>
                              <td className="p-3.5 text-center">
                                {isSuperAdmin ? (
                                  <button
                                    type="button"
                                    onClick={() => setReturnToDelete(r)}
                                    title="Delete"
                                    className="text-red-500 hover:text-red-700 inline-block p-1 hover:bg-red-50 rounded cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                ) : (
                                  <span className="text-xs text-gray-300">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="due-payments-list-view"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="space-y-6"
            >
              {/* Summary Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="p-5 bg-gradient-to-br from-emerald-600 to-teal-700 text-white rounded-3xl shadow-sm kpi-card">
                  <span className="text-xs uppercase font-extrabold text-emerald-100 tracking-wider block">Total Due Settled ({selectedYear})</span>
                  <span className="kpi-value font-black font-mono mt-1 block">
                    ৳{duePaymentsList.reduce((acc, p) => acc + (p.totalAmount || 0), 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </span>
                  <span className="text-xs text-emerald-100 font-medium mt-1 block">Selected period due payments sum</span>
                </div>
                <div className="p-5 bg-gradient-to-br from-amber-500 to-orange-600 text-white rounded-3xl shadow-sm kpi-card">
                  <span className="text-xs uppercase font-extrabold text-amber-100 tracking-wider block">Suppliers With Due Balance</span>
                  <span className="kpi-value font-black font-mono mt-1 block">
                    {suppliers.filter(s => (s.purchaseDue || 0) > 0).length} Suppliers
                  </span>
                  <span className="text-xs text-amber-100 font-medium mt-1 block">Pending outstanding accounts</span>
                </div>
                <div className="p-5 bg-gradient-to-br from-rose-500 to-pink-600 text-white rounded-3xl shadow-sm kpi-card sm:col-span-2 lg:col-span-1">
                  <span className="text-xs uppercase font-extrabold text-rose-100 tracking-wider block">Total Outstanding Due</span>
                  <span className="kpi-value font-black font-mono mt-1 block">
                    ৳{suppliers.reduce((acc, s) => acc + (s.purchaseDue || 0), 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </span>
                  <span className="text-xs text-rose-100 font-medium mt-1 block">Across all active suppliers</span>
                </div>
              </div>

              {/* Table Card */}
              <div className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6">
                  <h2 className="text-xl font-bold text-gray-900">Supplier Due Settlement Payment Ledger</h2>
                  <button
                    type="button"
                    onClick={() => {
                      setFormError(null);
                      setSupplierId("");
                      setPayDueAmount("");
                      setPayLessAmount("");
                      setNotes("");
                      setRefNo("");
                      setPayReceiptPhotos([]);
                      setViewState("form");
                    }}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center gap-2 text-sm cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> Record New Due Payment
                  </button>
                </div>

                {/* Filters */}
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-4">
                  <div className="flex items-center gap-2 text-sm text-gray-600">
                    <span>Show</span>
                    <select
                      value={entriesLimit}
                      onChange={(e) => setEntriesLimit(parseInt(e.target.value))}
                      className="border border-gray-200 rounded-lg p-1.5 bg-gray-50 text-xs font-bold"
                    >
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                      <option value={150}>150</option>
                      <option value={200}>200</option>
                      <option value={250}>250</option>
                    </select>
                    <span>entries</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-sm text-gray-600 font-medium">Search:</span>
                    <div className="relative">
                      <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Ref / Supplier / Notes..."
                        className="border border-gray-200 rounded-lg py-1.5 pl-3 pr-8 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-500 w-48 bg-gray-50"
                      />
                      <Search className="w-4 h-4 text-gray-400 absolute right-2.5 top-2.5" />
                    </div>
                  </div>
                </div>

                {/* Table */}
                <div className="overflow-x-auto rounded-xl border border-gray-200">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-emerald-700 text-white uppercase text-[11px] tracking-wider font-bold">
                        <th className="p-3.5">Date</th>
                        <th className="p-3.5">Payment Ref No</th>
                        <th className="p-3.5">Supplier Name</th>
                        <th className="p-3.5">Payment Method</th>
                        <th className="p-3.5 text-right font-bold">Paid Outflow</th>
                        <th className="p-3.5 text-right font-bold">Less (ছাড়)</th>
                        <th className="p-3.5 text-right font-bold">Total Cleared</th>
                        <th className="p-3.5 text-center">Receipt / Slip</th>
                        <th className="p-3.5 flex-1">Notes</th>
                        <th className="p-3.5 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-sm text-gray-700">
                      {loading ? (
                        <tr>
                          <td colSpan={10} className="p-10 text-center text-gray-400">Loading due payments...</td>
                        </tr>
                      ) : duePaymentsList.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="p-6 text-center text-gray-400">No due settlement payments recorded for selected period.</td>
                        </tr>
                      ) : (
                        duePaymentsList
                          .filter(p => {
                            const sName = suppliers.find(s => s.id === p.supplierId)?.name || "Unknown Supplier";
                            const text = (sName + p.refNo + (p.notes || "") + (p.paymentMethod || "")).toLowerCase();
                            return text.includes(searchTerm.toLowerCase());
                          })
                          .slice(0, entriesLimit)
                          .map((p) => {
                            const sName = suppliers.find(s => s.id === p.supplierId)?.name || "Unknown Supplier";
                            const paidAmt = p.totalAmount || 0;
                            const lessAmt = (p as any).lessAmount || 0;
                            const clearedAmt = paidAmt + lessAmt;
                            const slipCount = p.receiptPhotos?.length || 0;
                            return (
                              <tr key={p.id} className="hover:bg-slate-50 transition-colors">
                                <td className="p-3.5 font-medium whitespace-nowrap">{p.date}</td>
                                <td className="p-3.5 font-bold font-mono text-gray-500">{p.refNo}</td>
                                <td className="p-3.5 font-semibold text-gray-900">{sName}</td>
                                <td className="p-3.5">
                                  <span className={cn(
                                    "px-2.5 py-1 rounded text-xs font-bold border",
                                    paidAmt > 0 ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-indigo-50 text-indigo-800 border-indigo-200"
                                  )}>
                                    {p.paymentMethod || "Cash"}
                                  </span>
                                </td>
                                <td className="p-3.5 text-right font-bold text-emerald-700 font-mono">
                                  {paidAmt > 0 ? `৳${paidAmt.toLocaleString('en-US', { minimumFractionDigits: 2 })}` : <span className="text-gray-300 font-normal">৳0.00</span>}
                                </td>
                                <td className="p-3.5 text-right font-bold text-indigo-700 font-mono">
                                  {lessAmt > 0 ? `৳${lessAmt.toLocaleString('en-US', { minimumFractionDigits: 2 })}` : <span className="text-gray-300 font-normal">-</span>}
                                </td>
                                <td className="p-3.5 text-right font-black text-slate-900 font-mono">
                                  ৳{clearedAmt.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                                </td>
                                <td className="p-3.5 text-center">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedPaymentForSlip(p)}
                                    className={cn(
                                      "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold border transition-colors cursor-pointer",
                                      slipCount > 0
                                        ? "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100"
                                        : "bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100"
                                    )}
                                  >
                                    <Camera className="w-3.5 h-3.5" />
                                    <span>{slipCount > 0 ? `${slipCount} স্লিপ` : "স্লিপ যোগ"}</span>
                                    {p.slipVerified && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                                  </button>
                                </td>
                                <td className="p-3.5 italic text-gray-500 max-w-xs truncate" title={p.notes}>
                                  {p.notes || "-"}
                                </td>
                                <td className="p-3.5 text-center">
                                  <div className="flex items-center justify-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedPaymentForSlip(p)}
                                      title="View Payment & Verify Slip"
                                      className="text-emerald-600 hover:text-emerald-800 inline-block p-1.5 hover:bg-emerald-50 rounded-lg cursor-pointer"
                                    >
                                      <Eye className="w-4 h-4" />
                                    </button>
                                    {isSuperAdmin && (
                                      <button
                                        type="button"
                                        onClick={() => setPaymentToDelete(p)}
                                        title="Delete Payment Entry"
                                        className="text-red-500 hover:text-red-700 inline-block p-1.5 hover:bg-red-50 rounded-lg cursor-pointer"
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </motion.div>
          )
        )}
      </AnimatePresence>

      {/* Invoice Details with Image Viewer Modal */}
      <AnimatePresence>
        {selectedPurchase && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/50 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden border border-gray-100"
            >
              <div className="bg-[#00c0ef] text-white py-4 px-6 flex items-center justify-between shrink-0">
                <h3 className="text-lg font-bold">Purchase Order Overview</h3>
                <button
                  type="button"
                  onClick={() => setSelectedPurchase(null)}
                  className="text-white/80 hover:text-white transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5 pointer-events-auto" />
                </button>
              </div>

              <div className="p-6 space-y-4 overflow-y-auto flex-1">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <span className="text-[10px] text-gray-400 uppercase font-black tracking-widest block">Supplier Name</span>
                    <span className="text-sm font-bold text-gray-900">{selectedPurchase.supplierName}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-400 uppercase font-black tracking-widest block">Reference No</span>
                    <span className="text-sm font-bold font-mono text-gray-900">{selectedPurchase.refNo}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-400 uppercase font-black tracking-widest block">Purchase Date</span>
                    <span className="text-sm font-semibold text-gray-800">{selectedPurchase.date}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-400 uppercase font-black tracking-widest block">Payment Method</span>
                    <span className="text-sm font-semibold text-gray-800">{selectedPurchase.paymentMethod}</span>
                  </div>
                </div>

                <div className="border-t border-b border-gray-100 py-3 grid grid-cols-3 gap-2 text-center">
                  <div className="p-2 bg-slate-50 rounded-xl">
                    <span className="text-[9px] font-black text-gray-400 block">TOTAL</span>
                    <span className="text-sm font-extrabold text-gray-900">৳{selectedPurchase.totalAmount.toFixed(2)}</span>
                  </div>
                  <div className="p-2 bg-green-50 rounded-xl">
                    <span className="text-[9px] font-black text-green-700 block">PAID</span>
                    <span className="text-sm font-extrabold text-green-700">৳{selectedPurchase.paidAmount.toFixed(2)}</span>
                  </div>
                  <div className="p-2 bg-red-50 rounded-xl">
                    <span className="text-[9px] font-black text-red-700 block">DUE</span>
                    <span className="text-sm font-extrabold text-red-700">৳{selectedPurchase.dueAmount.toFixed(2)}</span>
                  </div>
                </div>

                {selectedPurchase.items && selectedPurchase.items.length > 0 && (
                  <div className="border border-slate-100 rounded-2xl bg-slate-50/50 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-gray-500 font-extrabold uppercase tracking-wider block">
                        Purchased Products, Pricing &amp; Barcodes
                      </span>
                      {selectedPurchase.items.some((it) => it.barcode) && (
                        <button
                          type="button"
                          onClick={() =>
                            printBarcodeLabels(
                              selectedPurchase.items!
                                .filter((it) => it.barcode)
                                .map((it) => ({
                                  barcode: it.barcode || "",
                                  productName: it.productName,
                                  category: it.category,
                                  subCategory: it.subCategory,
                                  unit: it.unit,
                                  sellingPrice: it.sellingPrice ?? it.landedUnitCost ?? it.unitPrice,
                                  copies: Math.max(1, Math.min(20, Math.round(Number(it.quantity) || 1))),
                                })),
                              companyInfo
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-900 hover:bg-black text-white px-2.5 py-1 text-[10px] font-bold cursor-pointer"
                        >
                          <Printer className="w-3 h-3" /> Print Barcodes
                        </button>
                      )}
                    </div>
                    <div className="max-h-[260px] overflow-y-auto space-y-2 pr-1">
                      {selectedPurchase.items.map((item, idx) => (
                        <div key={idx} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs p-2.5 bg-white rounded-xl border border-slate-100 shadow-2xs">
                          <div className="space-y-1">
                            <span className="font-bold text-gray-900 block">{item.productName}</span>
                            <div className="flex flex-wrap gap-1.5 text-[10px] text-gray-500 font-semibold">
                              <span>{item.category}</span>
                              {item.subCategory && <span>• {item.subCategory}</span>}
                              {(item.transportPerUnit || 0) > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 font-mono">
                                  ট্রান্সপোর্ট +৳{(item.transportPerUnit || 0).toFixed(2)}
                                </span>
                              )}
                              {item.sellingPrice && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-mono font-bold">
                                  বিক্রয়: ৳{item.sellingPrice.toFixed(2)}/{item.unit}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-3 self-end sm:self-center">
                            {item.barcode && (
                              <BarcodeDisplay code={item.barcode} height={24} className="px-1.5 py-0.5" />
                            )}
                            <div className="text-right space-y-0.5">
                              <span className="font-bold text-gray-900 block font-mono">৳ {item.totalAmount.toFixed(2)}</span>
                              <span className="text-[10px] text-gray-500 font-semibold block font-mono">
                                {item.quantity} {item.unit} @ ৳ {item.unitPrice}
                              </span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {selectedPurchase.notes && (
                  <div>
                    <span className="text-[10px] text-gray-400 uppercase font-black tracking-widest block">Notes</span>
                    <p className="text-xs text-gray-600 bg-gray-50 p-2.5 rounded-xl italic mt-0.5">"{selectedPurchase.notes}"</p>
                  </div>
                )}

                {/* Attached HD Invoice Photos & Multi-PDF Section */}
                <div className="border border-slate-200 rounded-2xl p-3.5 bg-slate-50/50 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-gray-500 uppercase font-black tracking-widest">
                      HD Invoice Photos ({modalPhotos.length}) &amp; PDFs ({modalPdfs.length})
                    </span>
                    {selectedPurchase.id && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!isEditingAttachments) {
                            setEditPhotos(modalPhotos);
                            setEditPdfs(modalPdfs);
                          }
                          setIsEditingAttachments(!isEditingAttachments);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-700 cursor-pointer"
                      >
                        <Upload className="w-3 h-3 text-sky-600" />
                        {isEditingAttachments ? "Cancel Edit" : "Add / Edit Files"}
                      </button>
                    )}
                  </div>

                  {isEditingAttachments ? (
                    <div className="space-y-2.5">
                      <PurchaseAttachmentUploader
                        compact
                        photos={editPhotos}
                        pdfs={editPdfs}
                        loadingAttachments={loadingModalAttachments}
                        disabled={isSavingAttachments}
                        onChange={({ photos, pdfs }) => {
                          setEditPhotos(photos);
                          setEditPdfs(pdfs);
                        }}
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={isSavingAttachments}
                          onClick={handleSaveExistingAttachments}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {isSavingAttachments ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Check className="w-3.5 h-3.5" />
                          )}
                          <span>{isSavingAttachments ? "Saving..." : "Save Attachments"}</span>
                        </button>
                      </div>
                    </div>
                  ) : loadingModalAttachments ? (
                    <div className="flex items-center justify-center gap-2 py-6 bg-white rounded-xl border border-slate-200 text-xs font-bold text-slate-500">
                      <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
                      <span>Loading HD invoice photos &amp; PDFs...</span>
                    </div>
                  ) : modalPhotos.length === 0 && modalPdfs.length === 0 ? (
                    <div className="text-center py-4 bg-white rounded-xl border border-dashed border-slate-200">
                      <span className="text-xs text-gray-400 font-medium italic">
                        No invoice photo or PDF attached. Click "Add / Edit Files" to attach up to 20 HD photos &amp; 10 PDFs.
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {modalPhotos.length > 0 && (
                        <div className={cn("grid gap-2.5", modalPhotos.length === 1 ? "grid-cols-1" : modalPhotos.length <= 4 ? "grid-cols-2" : "grid-cols-3 sm:grid-cols-4")}>
                          {modalPhotos.map((src, idx) => (
                            <div
                              key={`${idx}-${src.slice(-16)}`}
                              className="group relative border border-gray-200 rounded-2xl overflow-hidden bg-white flex items-center justify-center aspect-square max-h-[210px]"
                            >
                              <img
                                src={src}
                                alt={`HD Invoice scan #${idx + 1}`}
                                referrerPolicy="no-referrer"
                                onClick={() => setZoomedPhotoIdx(idx)}
                                className="object-cover w-full h-full cursor-zoom-in"
                              />
                              <span className="absolute top-1.5 left-1.5 rounded-md bg-slate-900/75 text-white px-1.5 py-0.5 text-[10px] font-bold">
                                #{idx + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() => setZoomedPhotoIdx(idx)}
                                className="absolute bottom-1.5 right-1.5 rounded-lg bg-slate-900/75 text-white px-2 py-1 text-[10px] font-bold inline-flex items-center gap-1 opacity-90 hover:opacity-100 cursor-pointer"
                              >
                                <ZoomIn className="w-3 h-3" /> Zoom
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {modalPdfs.length > 0 && (
                        <div className="space-y-2">
                          {modalPdfs.map((pdf, idx) => {
                            const blobUrl = modalPdfBlobUrls.get(pdf.id);
                            const isPreviewing = modalPreviewPdf?.id === pdf.id;
                            const byteSize = pdf.sizeBytes || estimateDataUrlBytes(pdf.dataUrl);
                            return (
                              <div key={pdf.id} className="space-y-2">
                                <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-white px-3 py-2.5">
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <div className="w-8 h-8 rounded-lg bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
                                      <FileText className="w-4 h-4 text-rose-600" />
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-slate-800 truncate">
                                        {idx + 1}. {pdf.name || `invoice_${idx + 1}.pdf`}
                                      </p>
                                      <p className="text-[10px] font-semibold text-slate-400">
                                        Attached Invoice PDF • {formatBytesCompact(byteSize)}
                                      </p>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {blobUrl && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => setModalPreviewPdf(isPreviewing ? null : pdf)}
                                          className="inline-flex items-center gap-1 rounded-lg bg-slate-100 hover:bg-slate-200 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 cursor-pointer"
                                        >
                                          <Eye className="w-3.5 h-3.5" />
                                          {isPreviewing ? "Hide PDF" : "View PDF"}
                                        </button>
                                        <a
                                          href={blobUrl}
                                          download={pdf.name || `invoice_${selectedPurchase.refNo}_${idx + 1}.pdf`}
                                          className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white px-2.5 py-1.5 text-[11px] font-bold"
                                        >
                                          <Download className="w-3.5 h-3.5" /> Download
                                        </a>
                                      </>
                                    )}
                                  </div>
                                </div>

                                {isPreviewing && blobUrl && (
                                  <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-100 h-[340px]">
                                    <iframe
                                      src={blobUrl}
                                      title={pdf.name || "Invoice PDF"}
                                      className="w-full h-full"
                                    />
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="bg-slate-50 px-6 py-4 flex items-center justify-between gap-3 shrink-0 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isExportingPoPdf}
                  onClick={() => handleDownloadPurchaseOrderPdf(selectedPurchase)}
                  className="inline-flex items-center gap-1.5 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs uppercase px-4 py-2.5 rounded-xl transition-all cursor-pointer disabled:opacity-50"
                >
                  {isExportingPoPdf ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>Save PO PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPurchase(null)}
                  className="bg-gray-900 hover:bg-gray-800 text-white font-bold text-xs uppercase px-5 py-2.5 rounded-xl block transition-all cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {/* HD Lightbox for zoomed invoice photos inside Overview Modal */}
        {zoomedPhotoIdx !== null && modalPhotos[zoomedPhotoIdx] && (
          <div
            onClick={() => setZoomedPhotoIdx(null)}
            className="fixed inset-0 z-[70] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-3xl w-full bg-white rounded-2xl p-3 shadow-2xl space-y-2.5"
            >
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-extrabold text-slate-700">
                  HD Invoice Photo #{zoomedPhotoIdx + 1} of {modalPhotos.length}
                </span>
                <div className="flex items-center gap-2">
                  <a
                    href={modalPhotos[zoomedPhotoIdx]}
                    download={`invoice_hd_${selectedPurchase?.refNo || "photo"}_${zoomedPhotoIdx + 1}.jpg`}
                    className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white px-2.5 py-1 text-[11px] font-bold"
                  >
                    <Download className="w-3.5 h-3.5" /> Save HD
                  </a>
                  <button
                    type="button"
                    onClick={() => setZoomedPhotoIdx(null)}
                    className="rounded-lg bg-slate-900 text-white p-1.5 hover:bg-red-600 transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="relative flex items-center justify-center bg-slate-50 rounded-xl overflow-hidden">
                <img
                  src={modalPhotos[zoomedPhotoIdx]}
                  alt={`Zoomed HD Invoice #${zoomedPhotoIdx + 1}`}
                  className="w-full max-h-[78vh] object-contain"
                />
                {modalPhotos.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setZoomedPhotoIdx((zoomedPhotoIdx - 1 + modalPhotos.length) % modalPhotos.length)
                      }
                      className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-slate-900/75 hover:bg-slate-900 text-white p-2 shadow-lg cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomedPhotoIdx((zoomedPhotoIdx + 1) % modalPhotos.length)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-slate-900/75 hover:bg-slate-900 text-white p-2 shadow-lg cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Custom Purchase Delete Modal */}
        {purchaseToDelete && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-[32px] max-w-md w-full p-8 shadow-2xl border border-gray-100 animate-in zoom-in-95 duration-200">
              <div className="w-12 h-12 bg-red-50 rounded-2xl flex items-center justify-center text-red-600 mb-6">
                <Trash2 className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">Delete Purchase?</h3>
              <p className="text-sm text-gray-500 mb-6">
                Are you sure you want to delete this purchase entry? This will delete all companion ledger records and reverse calculations.
              </p>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setPurchaseToDelete(null)}
                  className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmDeletePurchase}
                  className="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition-all shadow-lg active:scale-95"
                >
                  Yes, Delete
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Custom Purchase Return Delete Modal */}
        {returnToDelete && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-[32px] max-w-md w-full p-8 shadow-2xl border border-gray-100 animate-in zoom-in-95 duration-200">
              <div className="w-12 h-12 bg-red-50 rounded-2xl flex items-center justify-center text-red-600 mb-6">
                <Trash2 className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">Delete Purchase Return?</h3>
              <p className="text-sm text-gray-500 mb-6">
                Are you sure you want to delete this purchase return entry? This will reverse all ledger calculations and bank/supplier balances.
              </p>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setReturnToDelete(null)}
                  className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmDeleteReturn}
                  className="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition-all shadow-lg active:scale-95"
                >
                  Yes, Delete
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Custom Supplier Due Payment Delete Modal */}
        {paymentToDelete && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-[32px] max-w-md w-full p-8 shadow-2xl border border-gray-100 animate-in zoom-in-95 duration-200">
              <div className="w-12 h-12 bg-red-50 rounded-2xl flex items-center justify-center text-red-600 mb-6">
                <Trash2 className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">Delete Due Payment Entry?</h3>
              <p className="text-sm text-gray-500 mb-6">
                Are you sure you want to delete this payment record? This will add the paid amount back to the supplier's outstanding due balance and reverse bank balance adjustments.
              </p>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setPaymentToDelete(null)}
                  className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmDeletePayment}
                  className="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition-all shadow-lg active:scale-95"
                >
                  Yes, Delete
                </button>
              </div>
            </div>
          </div>
        )}
      </AnimatePresence>

      {/* Supplier Payment & Receipt Slip Verification Modal */}
      {selectedPaymentForSlip && (
        <SupplierPaymentSlipModal
          payment={
            supplierTransactions.find((t) => t.id === selectedPaymentForSlip.id) ||
            selectedPaymentForSlip
          }
          supplier={suppliers.find((s) => s.id === selectedPaymentForSlip.supplierId) || null}
          currentUser={user}
          onClose={() => setSelectedPaymentForSlip(null)}
          onUpdated={(updated) => setSelectedPaymentForSlip(updated)}
        />
      )}
    </div>
  );
}
