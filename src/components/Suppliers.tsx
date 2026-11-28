import React, { useState, useEffect } from "react";
import { User } from "firebase/auth";
import { collection, onSnapshot, addDoc, deleteDoc, doc, query, orderBy, where, getDocs, increment } from "firebase/firestore";
import { db, OperationType, handleFirestoreError, updateDoc } from "@/src/lib/firebase";
import { Supplier, SupplierTransaction, UserRole, Bank, Transaction } from "@/src/types";
import { cn, formatCurrency, sortSuppliersByCode } from "@/src/lib/utils";
import { 
  Users, Plus, Trash2, CreditCard, History, Wallet, UserCircle, Landmark, X, Eye, Pencil, 
  Search, ArrowDownRight, ArrowUpRight, Check, CheckSquare, ClipboardList, Shield, ChevronDown,
  Printer, ArrowLeft, Receipt, Download, FileText, FileSpreadsheet, Camera, CheckCircle2
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { exportHtmlToPdf } from "@/src/lib/pdfExport";
import { isSuperAdminUser } from "@/src/lib/activityLogger";
import ReceiptPhotoUploader from "@/src/components/ReceiptPhotoUploader";
import SupplierPaymentSlipModal from "@/src/components/SupplierPaymentSlipModal";

export default function Suppliers({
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
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [transactions, setTransactions] = useState<SupplierTransaction[]>([]);

  // Corporate identity parameters
  const [companyName, setCompanyName] = useState("Modern Cloth Store");
  const [companyTagline, setCompanyTagline] = useState("Since : 1983 - POS & Inventory");
  const [companyLogoUrl, setCompanyLogoUrl] = useState("");
  const [companyPhone, setCompanyPhone] = useState("+880 1234 567890");
  const [companyEmail, setCompanyEmail] = useState("info@modernmanager.com");
  const [companyAddress, setCompanyAddress] = useState("Dhaka, Bangladesh");

  useEffect(() => {
    const unsubBranding = onSnapshot(doc(db, "settings", "company"), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setCompanyName(data.companyName || "Modern Cloth Store");
        setCompanyTagline(data.companyTagline || "Since : 1983 - POS & Inventory");
        setCompanyLogoUrl(data.companyLogoUrl || "");
        setCompanyPhone(data.companyPhone || "+880 1234 567890");
        setCompanyEmail(data.companyEmail || "info@modernmanager.com");
        setCompanyAddress(data.companyAddress || "Dhaka, Bangladesh");
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, "settings/company");
    });
    return () => unsubBranding();
  }, []);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [loading, setLoading] = useState(true);

  // Form State for Supplier Create/Update
  const [viewState, setViewState] = useState<"list" | "form" | "profile">(mode === "new" ? "form" : "list");
  
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [openingBalance, setOpeningBalance] = useState("");
  const [country, setCountry] = useState("Bangladesh");
  const [advanceAmount, setAdvanceAmount] = useState("");
  const [address, setAddress] = useState("");
  const [status, setStatus] = useState<"active" | "inactive">("active");

  // Search State
  const [searchTerm, setSearchTerm] = useState("");
  const [entriesLimit, setEntriesLimit] = useState(10);

  // Selected Profile state
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
  const [profileTab, setProfileTab] = useState<"all" | "purchases" | "payments" | "returns">("all");

  // Dynamic Modals States
  const [activeModal, setActiveModal] = useState<"payDue" | "payReturn" | "addPurchase" | "addReturn" | null>(null);
  const [modalSupplier, setModalSupplier] = useState<Supplier | null>(null);

  // Modal Form Inputs
  const [modalDate, setModalDate] = useState(new Date().toISOString().split("T")[0]);
  const [modalAmount, setModalAmount] = useState("");
  const [modalPaidAmount, setModalPaidAmount] = useState("");
  const [modalPaymentMethod, setModalPaymentMethod] = useState("Cash");
  const [modalRefNo, setModalRefNo] = useState("");
  const [modalNotes, setModalNotes] = useState("");
  const [modalReceiptPhotos, setModalReceiptPhotos] = useState<string[]>([]);
  const [submittingModal, setSubmittingModal] = useState(false);
  const [invoiceTransaction, setInvoiceTransaction] = useState<SupplierTransaction | null>(null);
  const [slipModalPayment, setSlipModalPayment] = useState<SupplierTransaction | null>(null);

  // States for Currency Exchange inside Supplier Add Purchase modal
  const [modalExchangeRate, setModalExchangeRate] = useState("140");
  const [modalInrTotalAmount, setModalInrTotalAmount] = useState("");
  const [modalInrPaidAmount, setModalInrPaidAmount] = useState("");
  const [modalLessAmount, setModalLessAmount] = useState("");
  const [modalInrLessAmount, setModalInrLessAmount] = useState("");

  const handleModalExchangeRateChange = (rateVal: string) => {
    setModalExchangeRate(rateVal);
    const rateFloat = parseFloat(rateVal) || 0;
    
    if (rateFloat > 0) {
      if (modalInrTotalAmount) {
        const computedBDT = (parseFloat(modalInrTotalAmount) * rateFloat) / 100;
        setModalAmount(computedBDT > 0 ? computedBDT.toFixed(2) : "");
      }
      if (modalPaidAmount) {
        const computedINR = (parseFloat(modalPaidAmount) * 100) / rateFloat;
        setModalInrPaidAmount(computedINR > 0 ? computedINR.toFixed(2) : "");
      } else if (modalInrPaidAmount) {
        const computedBDT = (parseFloat(modalInrPaidAmount) * rateFloat) / 100;
        setModalPaidAmount(computedBDT > 0 ? computedBDT.toFixed(2) : "");
      }
      if (modalLessAmount) {
        const computedLessINR = (parseFloat(modalLessAmount) * 100) / rateFloat;
        setModalInrLessAmount(computedLessINR > 0 ? computedLessINR.toFixed(2) : "");
      } else if (modalInrLessAmount) {
        const computedLessBDT = (parseFloat(modalInrLessAmount) * rateFloat) / 100;
        setModalLessAmount(computedLessBDT > 0 ? computedLessBDT.toFixed(2) : "");
      }
    }
  };

  const handleModalInrTotalChange = (inrVal: string) => {
    setModalInrTotalAmount(inrVal);
    const inrFloat = parseFloat(inrVal) || 0;
    const rateFloat = parseFloat(modalExchangeRate) || 140;
    if (rateFloat > 0) {
      const computedBDT = (inrFloat * rateFloat) / 100;
      setModalAmount(computedBDT > 0 ? computedBDT.toFixed(2) : "");
    }
  };

  const handleModalBdtPaidChange = (bdtVal: string) => {
    setModalPaidAmount(bdtVal);
    const bdtFloat = parseFloat(bdtVal) || 0;
    const rateFloat = parseFloat(modalExchangeRate) || 140;
    if (rateFloat > 0) {
      const computedINR = (bdtFloat * 100) / rateFloat;
      setModalInrPaidAmount(computedINR > 0 ? computedINR.toFixed(2) : "");
    }
  };

  const handleModalInrPaidChange = (inrVal: string) => {
    setModalInrPaidAmount(inrVal);
    const inrFloat = parseFloat(inrVal) || 0;
    const rateFloat = parseFloat(modalExchangeRate) || 140;
    if (rateFloat > 0) {
      const computedBDT = (inrFloat * rateFloat) / 100;
      setModalPaidAmount(computedBDT > 0 ? computedBDT.toFixed(2) : "");
    }
  };

  const handleModalBdtLessChange = (bdtVal: string) => {
    setModalLessAmount(bdtVal);
    const bdtFloat = parseFloat(bdtVal) || 0;
    const rateFloat = parseFloat(modalExchangeRate) || 140;
    if (rateFloat > 0) {
      const computedINR = (bdtFloat * 100) / rateFloat;
      setModalInrLessAmount(computedINR > 0 ? computedINR.toFixed(2) : "");
    }
  };

  const handleModalInrLessChange = (inrVal: string) => {
    setModalInrLessAmount(inrVal);
    const inrFloat = parseFloat(inrVal) || 0;
    const rateFloat = parseFloat(modalExchangeRate) || 140;
    if (rateFloat > 0) {
      const computedBDT = (inrFloat * rateFloat) / 100;
      setModalLessAmount(computedBDT > 0 ? computedBDT.toFixed(2) : "");
    }
  };

  // Deletion Confirmation States
  const [supplierToDelete, setSupplierToDelete] = useState<string | null>(null);
  const [txToDelete, setTxToDelete] = useState<{ id: string; tx: SupplierTransaction } | null>(null);
  const [modalAdjustDue, setModalAdjustDue] = useState(true);

  const confirmDeleteSupplier = async () => {
    if (!isSuperAdmin || !supplierToDelete) return;
    const id = supplierToDelete;
    setSupplierToDelete(null);
    try {
      const targetSup = suppliers.find(s => s.id === id);

      // 1. Delete all supplierTransactions for this supplier
      const sTxSnap = await getDocs(query(collection(db, "supplierTransactions"), where("supplierId", "==", id)));
      for (const d of sTxSnap.docs) {
        await deleteDoc(doc(db, "supplierTransactions", d.id));
      }

      // 2. Delete all purchases for this supplier and revert stock
      const purSnap = await getDocs(query(collection(db, "purchases"), where("supplierId", "==", id)));
      for (const pDoc of purSnap.docs) {
        const pData = pDoc.data() as any;
        if (pData.items && pData.items.length > 0) {
          for (const item of pData.items) {
            const productsRef = collection(db, "products");
            const qP = query(productsRef, where("name", "==", item.productName));
            const prodSnap = await getDocs(qP);
            if (!prodSnap.empty) {
              const productDoc = prodSnap.docs[0];
              const productData = productDoc.data();
              const currentStock = productData.stock || 0;
              const itemQty = parseFloat(item.quantity as any) || 0;
              const newStock = Math.max(0, currentStock - itemQty);
              const price = productData.lastPurchasePrice || 0;
              await updateDoc(doc(db, "products", productDoc.id), {
                stock: newStock,
                totalPurchaseValue: newStock * price,
                updatedAt: new Date().toISOString()
              });
            }
          }
          const ledgerQuery = query(collection(db, "stockLedger"), where("refNo", "==", pData.refNo));
          const ledgerSnap = await getDocs(ledgerQuery);
          for (const lDoc of ledgerSnap.docs) {
            await deleteDoc(doc(db, "stockLedger", lDoc.id));
          }
        }
        await deleteDoc(doc(db, "purchases", pDoc.id));
      }

      // 3. Delete financial transactions related to this supplier
      const txSnap = await getDocs(collection(db, "transactions"));
      for (const tDoc of txSnap.docs) {
        const tData = tDoc.data();
        if (
          tData.supplierId === id ||
          (targetSup && tData.subCategory === targetSup.name) ||
          (targetSup && tData.notes?.toLowerCase().includes(targetSup.name.toLowerCase()))
        ) {
          await deleteDoc(doc(db, "transactions", tDoc.id));
        }
      }

      // 4. Delete the supplier document
      await deleteDoc(doc(db, "suppliers", id));
      if (selectedSupplier?.id === id) {
        setSelectedSupplier(null);
        setViewState("list");
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, "suppliers");
    }
  };

  const confirmDeleteTransaction = async () => {
    if (!isSuperAdmin || !txToDelete) return;
    const { id: txId, tx: sTx } = txToDelete;
    setTxToDelete(null);
    try {
      const supplierId = sTx.supplierId;
      
      if (sTx.type === "payment") {
        const lessVal = (sTx as any).lessAmount || 0;
        const totalClearedVal = sTx.totalAmount + lessVal;

        // Revert outstanding due: increment back (total amount paid + less granted)
        await updateDoc(doc(db, "suppliers", supplierId), {
          purchaseDue: increment(totalClearedVal)
        });

        // Revert bank balances
        const isRefund = sTx.notes?.includes("Return Refund Received");
        if (sTx.paymentMethod && sTx.paymentMethod !== "Cash") {
          const bank = banks.find(b => b.name === sTx.paymentMethod);
          if (bank?.id) {
            await updateDoc(doc(db, "banks", bank.id), {
              balance: increment(isRefund ? -sTx.totalAmount : sTx.totalAmount),
              lastUpdated: new Date().toISOString()
            });
          }
        }

        // Delete matching transaction in transactions collection
        const txSnap = await getDocs(collection(db, "transactions"));
        const matchingTxDoc = txSnap.docs.find(d => {
          const data = d.data();
          return (data.supplierId === sTx.supplierId || data.notes?.includes(sTx.refNo)) && (data.category === "Supplier Due Payment" || data.category === "Supplier Payment") && Math.abs(data.amount - sTx.totalAmount) < 0.01;
        });
        if (matchingTxDoc) {
          await deleteDoc(doc(db, "transactions", matchingTxDoc.id));
        }
      } else if (sTx.type === "purchase") {
        const paidVal = sTx.paidAmount || 0;
        const dueVal = sTx.dueAmount ?? (sTx.totalAmount - paidVal);

        // Revert totals: subtract from total spend and outstanding dues
        await updateDoc(doc(db, "suppliers", supplierId), {
          totalAmount: increment(-sTx.totalAmount),
          purchaseDue: increment(-dueVal)
        });

        // Revert bank/cash payment
        if (paidVal > 0 && sTx.paymentMethod && sTx.paymentMethod !== "Cash") {
          const bank = banks.find(b => b.name === sTx.paymentMethod);
          if (bank?.id) {
            await updateDoc(doc(db, "banks", bank.id), {
              balance: increment(paidVal),
              lastUpdated: new Date().toISOString()
            });
          }
        }

        // Find matching purchase doc and delete it + revert stock
        const purSnap = await getDocs(query(collection(db, "purchases"), where("refNo", "==", sTx.refNo)));
        for (const pDoc of purSnap.docs) {
          const pData = pDoc.data() as any;
          if (pData.items && pData.items.length > 0) {
            for (const item of pData.items) {
              const productsRef = collection(db, "products");
              const qP = query(productsRef, where("name", "==", item.productName));
              const prodSnap = await getDocs(qP);
              if (!prodSnap.empty) {
                const productDoc = prodSnap.docs[0];
                const productData = productDoc.data();
                const currentStock = productData.stock || 0;
                const itemQty = parseFloat(item.quantity as any) || 0;
                const newStock = Math.max(0, currentStock - itemQty);
                const price = productData.lastPurchasePrice || 0;
                await updateDoc(doc(db, "products", productDoc.id), {
                  stock: newStock,
                  totalPurchaseValue: newStock * price,
                  updatedAt: new Date().toISOString()
                });
              }
            }
            const ledgerQuery = query(collection(db, "stockLedger"), where("refNo", "==", pData.refNo));
            const ledgerSnap = await getDocs(ledgerQuery);
            for (const lDoc of ledgerSnap.docs) {
              await deleteDoc(doc(db, "stockLedger", lDoc.id));
            }
          }
          await deleteDoc(doc(db, "purchases", pDoc.id));
        }

        // Delete companion finance transactions
        const txSnap = await getDocs(collection(db, "transactions"));
        const matchingTxDoc = txSnap.docs.find(d => {
          const data = d.data();
          return data.category === "Purchases" && data.notes?.includes(sTx.refNo);
        });
        if (matchingTxDoc) {
          await deleteDoc(doc(db, "transactions", matchingTxDoc.id));
        }
      } else if (sTx.type === "return") {
        // Put the due back (purchase returns are always automatically adjusted from due)
        await updateDoc(doc(db, "suppliers", supplierId), {
          purchaseDue: increment(sTx.totalAmount)
        });

        // Direct Refund: Revert bank and delete companion income transaction
        if (sTx.paymentMethod && sTx.paymentMethod !== "Due Adjusted") {
          if (sTx.paymentMethod !== "Cash") {
            const bank = banks.find(b => b.name === sTx.paymentMethod);
            if (bank?.id) {
              await updateDoc(doc(db, "banks", bank.id), {
                balance: increment(-sTx.totalAmount),
                lastUpdated: new Date().toISOString()
              });
            }
          }

          const txSnap = await getDocs(collection(db, "transactions"));
          const matchingTxDoc = txSnap.docs.find(d => {
            const data = d.data();
            return data.notes?.includes(sTx.refNo) && data.type === "income";
          });
          if (matchingTxDoc) {
            await deleteDoc(doc(db, "transactions", matchingTxDoc.id));
          }
        }
      }

      // Delete the actual doc
      await deleteDoc(doc(db, "supplierTransactions", txId));

      // Synchronize in profile state
      if (selectedSupplier?.id === supplierId) {
        const updatedSupplier = suppliers.find(s => s.id === supplierId);
        if (updatedSupplier) {
          setSelectedSupplier(updatedSupplier);
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, "supplierTransactions");
    }
  };

  // Load Initial Data
  useEffect(() => {
    // 1. Snapshot for suppliers
    const unsubSuppliers = onSnapshot(collection(db, "suppliers"), (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as Supplier));
      setSuppliers(sortSuppliersByCode(list));
      setLoading(false);
    }, (error) => handleFirestoreError(error, OperationType.LIST, "suppliers"));

    // 2. Snapshot for banks
    const unsubBanks = onSnapshot(collection(db, "banks"), (snap) => {
      setBanks(snap.docs.map(d => ({ id: d.id, ...d.data() } as Bank)));
    }, (error) => handleFirestoreError(error, OperationType.LIST, "banks"));

    // 3. Snapshot for transactions
    const qTransactions = query(collection(db, "supplierTransactions"), orderBy("date", "desc"));
    const unsubTransactions = onSnapshot(qTransactions, (snap) => {
      setTransactions(snap.docs.map(d => ({ id: d.id, ...d.data() } as SupplierTransaction)));
    }, (error) => handleFirestoreError(error, OperationType.LIST, "supplierTransactions"));

    return () => {
      unsubSuppliers();
      unsubBanks();
      unsubTransactions();
    };
  }, []);

  // Sync selected supplier in real-time when suppliers change
  useEffect(() => {
    if (selectedSupplier) {
      const match = suppliers.find(s => s.id === selectedSupplier.id);
      if (match) {
        setSelectedSupplier(match);
      }
    }
  }, [suppliers, selectedSupplier?.id]);

  // Set form fields when editing or clearing
  useEffect(() => {
    if (editingSupplier) {
      setName(editingSupplier.name);
      setMobile(editingSupplier.mobile || "");
      setEmail(editingSupplier.email || "");
      setPhone(editingSupplier.phone || "");
      setOpeningBalance(editingSupplier.openingBalance.toString());
      setCountry(editingSupplier.country);
      setAdvanceAmount(editingSupplier.advanceAmount.toString());
      setAddress(editingSupplier.address || "");
      setStatus(editingSupplier.status);
    } else {
      setName("");
      setMobile("");
      setEmail("");
      setPhone("");
      setOpeningBalance("0");
      setCountry("Bangladesh");
      setAdvanceAmount("0");
      setAddress("");
      setStatus("active");
    }
  }, [editingSupplier]);

  // Generate Unique Supplier Code (IND001 / IND01 for India, BD001 / BD01 for Bangladesh)
  const getNextSupplierCode = (targetCountry = country) => {
    const isIndia = targetCountry === "India";
    const prefix = isIndia ? "IND" : targetCountry === "Bangladesh" ? "BD" : "SUP";

    // Find all matching suppliers for this prefix/country
    let maxDigits = 2;
    const matchingCodes = suppliers
      .filter((s) => {
        if (!s.code) return false;
        const codeUpper = s.code.toUpperCase();
        if (isIndia) {
          return codeUpper.startsWith("IND") || s.country === "India";
        } else if (targetCountry === "Bangladesh") {
          return codeUpper.startsWith("BD") || s.country === "Bangladesh";
        }
        return codeUpper.startsWith(prefix);
      })
      .map((s) => {
        const cleaned = s.code.toUpperCase().replace(/^(IND|BD|SUP)/i, "").trim();
        if (cleaned.length > maxDigits) {
          maxDigits = cleaned.length;
        }
        const num = parseInt(cleaned, 10);
        return isNaN(num) ? 0 : num;
      })
      .filter((num) => num > 0);

    const maxNum = matchingCodes.length > 0 ? Math.max(...matchingCodes) : 0;
    const nextNum = maxNum + 1;
    const padLength = Math.max(maxDigits, nextNum >= 100 ? 3 : 2);
    return `${prefix}${String(nextNum).padStart(padLength, "0")}`;
  };

  // Submit Supplier Add/Update Form
  const handleSubmitSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    try {
      const codeStr = editingSupplier ? editingSupplier.code : getNextSupplierCode();
      const sData = {
        name,
        code: codeStr,
        mobile: mobile.trim() || "",
        email: email.trim() || "",
        phone: phone.trim() || "",
        openingBalance: parseFloat(openingBalance) || 0,
        country,
        advanceAmount: parseFloat(advanceAmount) || 0,
        address: address.trim() || "",
        status,
        totalAmount: editingSupplier ? editingSupplier.totalAmount : 0, // dynamic or saved total
        purchaseDue: editingSupplier ? editingSupplier.purchaseDue : (parseFloat(openingBalance) || 0),
        createdAt: editingSupplier ? editingSupplier.createdAt : new Date().toISOString()
      };

      if (editingSupplier?.id) {
        // Update
        await updateDoc(doc(db, "suppliers", editingSupplier.id), sData);
      } else {
        // Create
        await addDoc(collection(db, "suppliers"), sData);
      }

      setViewState("list");
      setEditingSupplier(null);
      if (onSuccess) onSuccess();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, "suppliers");
    }
  };

  // Supplier management utilities

  // Calculate specific metrics for a supplier based on transactions + opening balance
  const getSupplierFinances = (supplier: Supplier) => {
    if (!supplier) {
      return {
        openingBalance: 0,
        totalPurchases: 0,
        grossPurchases: 0,
        totalReturns: 0,
        totalPayments: 0,
        remainingDue: 0,
        openingBalanceINR: 0,
        totalPurchasesINR: 0,
        totalReturnsINR: 0,
        totalPaymentsINR: 0,
        remainingDueINR: 0
      };
    }

    const isIndian = supplier.country === "India";
    const sTransactions = transactions.filter(t => t.supplierId === supplier.id);
    
    let totalPurchases = 0;
    let totalPurchasesINR = 0;

    let totalReturns = 0;
    let totalReturnsINR = 0;

    let directPayments = 0;
    let directPaymentsINR = 0;

    let purchaseDownpayments = 0;
    let purchaseDownpaymentsINR = 0;

    let totalLess = 0;
    let totalLessINR = 0;

    sTransactions.forEach(t => {
      const bdtAmount = t.totalAmount || 0;
      const bdtPaid = t.paidAmount || 0;
      let bdtLess = (t as any).lessAmount || 0;
      if (!bdtLess && t.notes) {
        const lessMatch = t.notes.match(/Less(?:\/Discount)?:\s*(?:৳|BDT)?\s*([\d.]+)/i);
        if (lessMatch) bdtLess = parseFloat(lessMatch[1]) || 0;
      }
      
      let rate = 140; // standard default rate: ₹100 = ৳140 (1 INR = ৳1.40)
      let totalINR = 0;
      let paidINR = 0;
      let lessINR = 0;

      if (isIndian) {
        const notes = t.notes || "";
        const rateMatch = notes.match(/(?:Rate|Exchange Rate):\s*₹?100\s*=\s*(?:৳|BDT)?\s*([\d.]+)/i);
        if (rateMatch) {
          rate = parseFloat(rateMatch[1]) || 140;
        }
        
        const totalMatch = notes.match(/INR Total:\s*₹?\s*([\d.]+)/i);
        if (totalMatch) {
          totalINR = parseFloat(totalMatch[1]) || 0;
        } else {
          totalINR = rate > 0 ? (bdtAmount * 100) / rate : 0;
        }

        const paidMatch = notes.match(/INR Paid:\s*₹?\s*([\d.]+)/i);
        if (paidMatch) {
          paidINR = parseFloat(paidMatch[1]) || 0;
        } else {
          paidINR = rate > 0 ? (bdtPaid * 100) / rate : 0;
        }

        const inrLessMatch = notes.match(/INR Less:\s*₹?\s*([\d.]+)/i);
        if (inrLessMatch) {
          lessINR = parseFloat(inrLessMatch[1]) || 0;
        } else if (bdtLess > 0) {
          lessINR = rate > 0 ? (bdtLess * 100) / rate : 0;
        }
      }

      if (t.type === "purchase") {
        totalPurchases += bdtAmount;
        totalPurchasesINR += totalINR;
        purchaseDownpayments += bdtPaid;
        purchaseDownpaymentsINR += paidINR;
      } else if (t.type === "return") {
        totalReturns += bdtAmount;
        totalReturnsINR += totalINR;
      } else if (t.type === "payment") {
        directPayments += bdtAmount;
        totalLess += bdtLess;
        totalLessINR += lessINR;

        if (isIndian) {
          const notes = t.notes || "";
          const paymentMatch = notes.match(/(?:INR Paid|INR Total):\s*₹?\s*([\d.]+)/i);
          if (paymentMatch) {
            directPaymentsINR += parseFloat(paymentMatch[1]) || 0;
          } else {
            const rateMatch = notes.match(/(?:Rate|Exchange Rate):\s*₹?100\s*=\s*(?:৳|BDT)?\s*([\d.]+)/i);
            const currentRate = rateMatch ? (parseFloat(rateMatch[1]) || 140) : 140;
            directPaymentsINR += currentRate > 0 ? (bdtAmount * 100) / currentRate : 0;
          }
        }
      }
    });

    const totalPayments = directPayments + purchaseDownpayments;
    const totalPaymentsINR = directPaymentsINR + purchaseDownpaymentsINR;

    const opBal = supplier.openingBalance || 0;
    const opBalINR = isIndian ? (opBal * 100) / 140 : 0;

    const remainingDue = opBal + totalPurchases - (totalPayments + totalLess) - totalReturns;
    const remainingDueINR = opBalINR + totalPurchasesINR - (totalPaymentsINR + totalLessINR) - totalReturnsINR;

    return {
      openingBalance: opBal,
      totalPurchases, // Raw total purchases (exclusive of opening balance)
      grossPurchases: totalPurchases + opBal,
      totalReturns,
      totalPayments,
      totalLess,
      remainingDue,
      openingBalanceINR: opBalINR,
      totalPurchasesINR,
      grossPurchasesINR: totalPurchasesINR + opBalINR,
      totalReturnsINR,
      totalPaymentsINR,
      totalLessINR,
      remainingDueINR
    };
  };

  // Trigger modal operations and populate default inputs
  const openModal = (type: "payDue" | "payReturn" | "addPurchase" | "addReturn", s: Supplier) => {
    setModalSupplier(s);
    setModalDate(new Date().toISOString().split("T")[0]);
    setModalRefNo(`TX-${Math.floor(100000 + Math.random() * 900000)}`);
    setModalNotes("");
    setModalReceiptPhotos([]);
    setModalPaymentMethod("Cash");
    setModalExchangeRate("140");
    setModalInrTotalAmount("");
    setModalInrPaidAmount("");
    setModalLessAmount("");
    setModalInrLessAmount("");

    const finances = getSupplierFinances(s);
    setModalAdjustDue(true);

    if (type === "payDue") {
      const dueVal = Math.max(0, finances.remainingDue);
      setModalAmount(dueVal.toFixed(2));
      if (s.country === "India") {
        const inrVal = (dueVal * 100) / 140;
        setModalInrPaidAmount(inrVal.toFixed(2));
      }
    } else if (type === "payReturn") {
      setModalAmount(finances.totalReturns.toFixed(2));
    } else {
      setModalAmount("");
    }
    setModalPaidAmount("");
    setActiveModal(type);
  };

  // Handle all transactions submission
  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalSupplier || !modalSupplier.id) return;

    const amountVal = parseFloat(modalAmount) || 0;
    const lessVal = parseFloat(modalLessAmount) || 0;
    const totalDueReduced = amountVal + lessVal;

    if (activeModal === "payDue") {
      if (totalDueReduced <= 0) {
        alert("Please enter a payment amount or a less/discount amount.");
        return;
      }
    } else {
      if (amountVal <= 0) {
        alert("Please enter a valid amount.");
        return;
      }
    }

    setSubmittingModal(true);

    try {
      const refTx: SupplierTransaction = {
        supplierId: modalSupplier.id,
        date: modalDate,
        type: "payment", // fallback
        refNo: modalRefNo,
        totalAmount: amountVal,
        ...(lessVal > 0 ? { lessAmount: lessVal } : {}),
        paymentMethod: amountVal > 0 ? modalPaymentMethod : "Discount / Less (ছাড়)",
        notes: modalNotes,
        createdAt: new Date().toISOString()
      };

      if (activeModal === "payDue") {
        refTx.type = "payment";
        let appendNotes = "";
        if (modalSupplier.country === "India" && parseFloat(modalExchangeRate) > 0) {
          const inrPaid = parseFloat(modalInrPaidAmount) || (parseFloat(modalExchangeRate) > 0 ? (amountVal * 100) / parseFloat(modalExchangeRate) : 0);
          const inrLess = parseFloat(modalInrLessAmount) || (parseFloat(modalExchangeRate) > 0 ? (lessVal * 100) / parseFloat(modalExchangeRate) : 0);
          appendNotes += ` [Rate: ₹100 = ৳${modalExchangeRate}${amountVal > 0 ? ` | INR Paid: ₹${inrPaid.toFixed(2)}` : ""}${lessVal > 0 ? ` | INR Less: ₹${inrLess.toFixed(2)}` : ""}]`;
        }

        if (amountVal > 0 && lessVal > 0) {
          appendNotes += ` [Paid: ৳${amountVal.toFixed(2)} | Less/Discount: ৳${lessVal.toFixed(2)} | Total Cleared: ৳${totalDueReduced.toFixed(2)}]`;
        } else if (lessVal > 0 && amountVal === 0) {
          appendNotes += ` [Single Entry Less/Discount: ৳${lessVal.toFixed(2)} Cleared from Due]`;
        }

        refTx.notes = (modalNotes + appendNotes).trim();
        if (modalReceiptPhotos.length > 0) {
          refTx.receiptPhotos = modalReceiptPhotos;
        }

        // Deduct from bank if not Cash and matches a real bank (only real paidAmount)
        if (amountVal > 0 && modalPaymentMethod !== "Cash") {
          const bank = banks.find(b => b.name === modalPaymentMethod);
          if (bank?.id) {
            await updateDoc(doc(db, "banks", bank.id), {
              balance: increment(-amountVal),
              lastUpdated: new Date().toISOString()
            });
          }
        }
        await addDoc(collection(db, "supplierTransactions"), refTx);

        // Record companion financial transaction for general ledger (only real paidAmount is expense)
        if (amountVal > 0) {
          const companionTx: Transaction = {
            date: new Date(modalDate + "T12:00:00").toISOString(),
            type: "expense",
            category: "Supplier Due Payment",
            amount: amountVal,
            paymentMethod: modalPaymentMethod,
            notes: `Supplier Due Payment to ${modalSupplier.name}. Ref: ${modalRefNo}${appendNotes}`.trim(),
            createdBy: user.uid,
            subCategory: modalSupplier.name,
            supplierId: modalSupplier.id
          };
          await addDoc(collection(db, "transactions"), companionTx);
        }

        // Update supplier document due property: deduct BOTH paid amount and less amount
        await updateDoc(doc(db, "suppliers", modalSupplier.id), {
          purchaseDue: increment(-totalDueReduced)
        });

      } else if (activeModal === "payReturn") {
        refTx.type = "payment"; // Pays the refund back
        refTx.notes = `Return Refund Received: ${modalNotes}`;
        
        // Income is received, so increase cash/bank
        if (modalPaymentMethod !== "Cash") {
          const bank = banks.find(b => b.name === modalPaymentMethod);
          if (bank?.id) {
            await updateDoc(doc(db, "banks", bank.id), {
              balance: increment(amountVal),
              lastUpdated: new Date().toISOString()
            });
          }
        }
        await addDoc(collection(db, "supplierTransactions"), refTx);

        // Deduct due
        await updateDoc(doc(db, "suppliers", modalSupplier.id), {
          purchaseDue: increment(-amountVal)
        });

      } else if (activeModal === "addPurchase") {
        // Recording a total-amount based purchase bill
        const paidVal = parseFloat(modalPaidAmount) || 0;
        const dueVal = amountVal - paidVal;

        let appendNotes = "";
        if (modalSupplier.country === "India" && parseFloat(modalExchangeRate) > 0) {
          appendNotes = ` [Rate: ₹100 = ৳${modalExchangeRate} | INR Total: ₹${parseFloat(modalInrTotalAmount || "0").toFixed(2)} | INR Paid: ₹${parseFloat(modalInrPaidAmount || "0").toFixed(2)}]`;
        }

        const purchaseTx: SupplierTransaction = {
          supplierId: modalSupplier.id,
          date: modalDate,
          type: "purchase",
          refNo: modalRefNo,
          totalAmount: amountVal,
          paidAmount: paidVal,
          dueAmount: dueVal,
          paymentMethod: modalPaymentMethod,
          notes: (modalNotes + appendNotes).trim(),
          createdAt: new Date().toISOString()
        };

        await addDoc(collection(db, "supplierTransactions"), purchaseTx);

        // If paidVal > 0, deduct from Cash/Bank
        if (paidVal > 0 && modalPaymentMethod !== "Cash") {
          const bank = banks.find(b => b.name === modalPaymentMethod);
          if (bank?.id) {
            await updateDoc(doc(db, "banks", bank.id), {
              balance: increment(-paidVal),
              lastUpdated: new Date().toISOString()
            });
          }
        }

        // Update supplier totals caches
        await updateDoc(doc(db, "suppliers", modalSupplier.id), {
          totalAmount: increment(amountVal),
          purchaseDue: increment(dueVal)
        });

      } else if (activeModal === "addReturn") {
        // Recording a return (always automatically adjusted and subtracted from due)
        const returnTx: SupplierTransaction = {
          supplierId: modalSupplier.id,
          date: modalDate,
          type: "return",
          refNo: modalRefNo,
          totalAmount: amountVal,
          notes: modalNotes + " (Automatically adjusted from due)",
          createdAt: new Date().toISOString()
        };

        await addDoc(collection(db, "supplierTransactions"), returnTx);

        // Subtract from due
        await updateDoc(doc(db, "suppliers", modalSupplier.id), {
          purchaseDue: increment(-amountVal)
        });
      }

      // Sync the selected supplier view in profile if active
      if (selectedSupplier?.id === modalSupplier.id) {
        const updatedSupplier = suppliers.find(s => s.id === modalSupplier.id);
        if (updatedSupplier) {
          setSelectedSupplier(updatedSupplier);
        }
      }

      setActiveModal(null);
      setModalSupplier(null);
      setModalReceiptPhotos([]);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, "supplierTransactions");
    } finally {
      setSubmittingModal(false);
    }
  };

  // Transactions reverted and updated correctly

  // Flags generator
  const getCountryFlag = (countryCode: string) => {
    switch (countryCode.toLowerCase()) {
      case "bangladesh":
        return "🇧🇩";
      case "india":
        return "🇮🇳";
      default:
        return "🏳️";
    }
  };

  // Filter and search
  const filteredSuppliers = sortSuppliersByCode(suppliers).filter((s) => {
    const text = (s.name + s.code + (s.mobile || "") + s.country).toLowerCase();
    return text.includes(searchTerm.toLowerCase());
  });

  // Export suppliers list to CSV (Excel compatible)
  const handleExportCSV = () => {
    const headers = ["Supplier Code", "Supplier Name", "Country", "Total Purchases (৳)", "Purchase Due (৳)", "Deposit Amount (৳)", "Status"];
    const rows = filteredSuppliers.map((s) => {
      const finances = getSupplierFinances(s);
      return [
        s.code,
        s.name,
        s.country,
        finances.totalPurchases.toFixed(2),
        finances.remainingDue.toFixed(2),
        s.advanceAmount.toFixed(2),
        s.status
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
    link.setAttribute("download", `Suppliers_Ledger_${new Date().toISOString().split("T")[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePrintList = () => {
    window.print();
  };

  const [isExportingPdf, setIsExportingPdf] = useState(false);

  // Export Individual Supplier Profile Statement to PDF
  const handleExportProfilePDF = async () => {
    if (!selectedSupplier) return;
    setIsExportingPdf(true);
    try {
      const finances = getSupplierFinances(selectedSupplier);
      const supPurchases = transactions.filter(t => t.supplierId === selectedSupplier.id && t.type === "purchase");
      const supPayments = transactions.filter(t => t.supplierId === selectedSupplier.id && t.type === "payment");
      const supReturns = transactions.filter(t => t.supplierId === selectedSupplier.id && t.type === "return");

      const totalPurchasesTotal = supPurchases.reduce((acc, t) => acc + (t.totalAmount || 0), 0);
      const totalPurchasesPaid = supPurchases.reduce((acc, t) => acc + (t.paidAmount || 0), 0);
      const totalPurchasesDue = supPurchases.reduce((acc, t) => acc + (t.dueAmount ?? ((t.totalAmount || 0) - (t.paidAmount || 0))), 0);
      const totalPaymentsTotal = supPayments.reduce((acc, t) => acc + (t.totalAmount || 0), 0);
      const totalReturnsTotal = supReturns.reduce((acc, t) => acc + (t.totalAmount || 0), 0);

      const htmlContent = `
        <div style="font-family: 'Inter', sans-serif; color: #0f172a; padding: 12px; max-width: 800px; margin: 0 auto;">
          <!-- Header -->
          <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #2563eb; padding-bottom: 12px; margin-bottom: 16px;">
            <div>
              <h1 style="font-size: 22px; font-weight: 800; color: #1e3a8a; margin: 0;">${companyName}</h1>
              <p style="font-size: 11px; color: #64748b; margin: 2px 0;">${companyTagline}</p>
              <p style="font-size: 10px; color: #475569; margin: 2px 0;">${companyAddress} | Tel: ${companyPhone} | Email: ${companyEmail}</p>
            </div>
            <div style="text-align: right;">
              <h2 style="font-size: 15px; font-weight: 800; color: #0f172a; margin: 0; text-transform: uppercase;">SUPPLIER LEDGER STATEMENT</h2>
              <p style="font-size: 10px; color: #64748b; margin: 4px 0 0 0;">Statement Date: ${new Date().toLocaleDateString('en-GB')}</p>
            </div>
          </div>

          <!-- Supplier Overview Box -->
          <div style="background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; margin-bottom: 16px;">
            <h3 style="font-size: 13px; font-weight: 700; color: #1e293b; margin: 0 0 8px 0; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px;">
              Supplier Details: ${selectedSupplier.name} (${selectedSupplier.code})
            </h3>
            <table style="width: 100%; font-size: 10px; border: none; background: transparent;">
              <tr>
                <td style="border: none; padding: 3px 0; width: 50%;"><strong>Mobile:</strong> ${selectedSupplier.mobile || 'N/A'}</td>
                <td style="border: none; padding: 3px 0; width: 50%;"><strong>Email:</strong> ${selectedSupplier.email || 'N/A'}</td>
              </tr>
              <tr>
                <td style="border: none; padding: 3px 0;"><strong>Country:</strong> ${selectedSupplier.country}</td>
                <td style="border: none; padding: 3px 0;"><strong>Address:</strong> ${selectedSupplier.address || 'N/A'}</td>
              </tr>
            </table>
          </div>

          <!-- Financial Summary Overview Grid -->
          <h4 style="font-size: 11px; font-weight: 700; color: #334155; margin: 0 0 6px 0; text-transform: uppercase;">Financial Summary Overview</h4>
          <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 10px;">
            <thead>
              <tr style="background-color: #1e293b; color: #ffffff;">
                <th style="padding: 6px; text-align: left; background-color: #1e293b; color: #ffffff;">Opening Balance</th>
                <th style="padding: 6px; text-align: right; background-color: #1e293b; color: #ffffff;">Gross Purchases</th>
                <th style="padding: 6px; text-align: right; background-color: #1e293b; color: #ffffff;">Total Payments</th>
                <th style="padding: 6px; text-align: right; background-color: #1e293b; color: #ffffff;">Purchase Returns</th>
                <th style="padding: 6px; text-align: right; background-color: #1e293b; color: #ffffff;">Net Remaining Due</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style="padding: 6px; border: 1px solid #cbd5e1;">৳${finances.openingBalance.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: right; font-weight: 600;">৳${finances.grossPurchases.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: right; font-weight: 600; color: #15803d;">৳${finances.totalPayments.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: right; font-weight: 600; color: #b45309;">৳${finances.totalReturns.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: right; font-weight: 800; color: #b91c1c;">৳${finances.remainingDue.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
              </tr>
            </tbody>
          </table>

          <!-- 1. Purchases Section -->
          <h4 style="font-size: 11px; font-weight: 700; color: #334155; margin: 12px 0 6px 0; text-transform: uppercase;">1. Purchases Historical Ledger (${supPurchases.length})</h4>
          <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 9px;">
            <thead>
              <tr style="background-color: #0f172a; color: #ffffff;">
                <th style="padding: 5px; background-color: #0f172a; color: #ffffff;">Date</th>
                <th style="padding: 5px; background-color: #0f172a; color: #ffffff;">Ref No</th>
                <th style="padding: 5px; text-align: right; background-color: #0f172a; color: #ffffff;">Total Amount (৳)</th>
                <th style="padding: 5px; text-align: right; background-color: #0f172a; color: #ffffff;">Paid Amount (৳)</th>
                <th style="padding: 5px; text-align: right; background-color: #0f172a; color: #ffffff;">Pending Due (৳)</th>
                <th style="padding: 5px; background-color: #0f172a; color: #ffffff;">Notes</th>
              </tr>
            </thead>
            <tbody>
              ${supPurchases.length === 0 ? '<tr><td colspan="6" style="padding: 6px; text-align: center; color: #94a3b8;">No purchase bills logged</td></tr>' :
                supPurchases.map(p => `
                  <tr>
                    <td style="padding: 5px; border: 1px solid #cbd5e1;">${p.date}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1; font-family: monospace;">${p.refNo}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1; text-align: right; font-weight: 600;">৳${(p.totalAmount || 0).toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1; text-align: right;">৳${(p.paidAmount || 0).toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1; text-align: right; color: #b91c1c; font-weight: 600;">৳${(p.dueAmount || 0).toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1; color: #64748b;">${p.notes || '-'}</td>
                  </tr>
                `).join('')
              }
            </tbody>
            <tfoot>
              <tr style="background-color: #f1f5f9; font-weight: 700; border-top: 2px solid #94a3b8;">
                <td colspan="2" style="padding: 6px; border: 1px solid #cbd5e1; text-transform: uppercase;">Purchases Ledger Total (${supPurchases.length})</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: right; color: #1e3a8a; font-weight: 800;">৳${totalPurchasesTotal.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: right; color: #15803d; font-weight: 800;">৳${totalPurchasesPaid.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: right; color: #b91c1c; font-weight: 800;">৳${totalPurchasesDue.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; color: #64748b;">Total Purchases</td>
              </tr>
            </tfoot>
          </table>

          <!-- 2. Payments Section -->
          <h4 style="font-size: 11px; font-weight: 700; color: #334155; margin: 12px 0 6px 0; text-transform: uppercase;">2. Payment Outflow Logs (${supPayments.length})</h4>
          <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 9px;">
            <thead>
              <tr style="background-color: #0f172a; color: #ffffff;">
                <th style="padding: 5px; background-color: #0f172a; color: #ffffff;">Date</th>
                <th style="padding: 5px; background-color: #0f172a; color: #ffffff;">Voucher/Ref No</th>
                <th style="padding: 5px; background-color: #0f172a; color: #ffffff;">Payment Method</th>
                <th style="padding: 5px; text-align: right; background-color: #0f172a; color: #ffffff;">Paid Amount (৳)</th>
                <th style="padding: 5px; background-color: #0f172a; color: #ffffff;">Notes</th>
              </tr>
            </thead>
            <tbody>
              ${supPayments.length === 0 ? '<tr><td colspan="5" style="padding: 6px; text-align: center; color: #94a3b8;">No payment outflow logs recorded</td></tr>' :
                supPayments.map(p => `
                  <tr>
                    <td style="padding: 5px; border: 1px solid #cbd5e1;">${p.date}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1; font-family: monospace;">${p.refNo}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1;">${p.paymentMethod || 'Cash'}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1; text-align: right; font-weight: 700; color: #15803d;">৳${(p.totalAmount || 0).toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1; color: #64748b;">${p.notes || '-'}</td>
                  </tr>
                `).join('')
              }
            </tbody>
            <tfoot>
              <tr style="background-color: #f1f5f9; font-weight: 700; border-top: 2px solid #94a3b8;">
                <td colspan="3" style="padding: 6px; border: 1px solid #cbd5e1; text-transform: uppercase;">Payments Outflow Total (${supPayments.length})</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: right; color: #15803d; font-weight: 800;">৳${totalPaymentsTotal.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; color: #64748b;">Total Paid</td>
              </tr>
            </tfoot>
          </table>

          <!-- 3. Product Returns Section -->
          <h4 style="font-size: 11px; font-weight: 700; color: #334155; margin: 12px 0 6px 0; text-transform: uppercase;">3. Product Returns History (${supReturns.length})</h4>
          <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 9px;">
            <thead>
              <tr style="background-color: #0f172a; color: #ffffff;">
                <th style="padding: 5px; background-color: #0f172a; color: #ffffff;">Date</th>
                <th style="padding: 5px; background-color: #0f172a; color: #ffffff;">Return Ref No</th>
                <th style="padding: 5px; background-color: #0f172a; color: #ffffff;">Adjustment Method</th>
                <th style="padding: 5px; text-align: right; background-color: #0f172a; color: #ffffff;">Return Value (৳)</th>
                <th style="padding: 5px; background-color: #0f172a; color: #ffffff;">Notes</th>
              </tr>
            </thead>
            <tbody>
              ${supReturns.length === 0 ? '<tr><td colspan="5" style="padding: 6px; text-align: center; color: #94a3b8;">No product returns recorded</td></tr>' :
                supReturns.map(r => `
                  <tr>
                    <td style="padding: 5px; border: 1px solid #cbd5e1;">${r.date}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1; font-family: monospace;">${r.refNo}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1;">${r.paymentMethod || 'Due Adjusted'}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1; text-align: right; font-weight: 700; color: #b45309;">৳${(r.totalAmount || 0).toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                    <td style="padding: 5px; border: 1px solid #cbd5e1; color: #64748b;">${r.notes || '-'}</td>
                  </tr>
                `).join('')
              }
            </tbody>
            <tfoot>
              <tr style="background-color: #f1f5f9; font-weight: 700; border-top: 2px solid #94a3b8;">
                <td colspan="3" style="padding: 6px; border: 1px solid #cbd5e1; text-transform: uppercase;">Product Returns Total (${supReturns.length})</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: right; color: #b45309; font-weight: 800;">৳${totalReturnsTotal.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; color: #64748b;">Total Returns</td>
              </tr>
            </tfoot>
          </table>

          <!-- 4. Grand Reconciliation Box -->
          <div style="background-color: #0f172a; color: #ffffff; border-radius: 8px; padding: 12px; margin-top: 16px;">
            <h3 style="font-size: 12px; font-weight: 800; color: #38bdf8; margin: 0 0 6px 0; text-transform: uppercase;">ALL TOTAL GRAND BALANCE RECONCILIATION</h3>
            <table style="width: 100%; border-collapse: collapse; font-size: 10px; color: #ffffff;">
              <tr>
                <td style="padding: 4px 0;">1. Opening Balance Amount:</td>
                <td style="padding: 4px 0; text-align: right; font-weight: 600;">+ ৳${finances.openingBalance.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
              </tr>
              <tr>
                <td style="padding: 4px 0;">2. Gross Purchases Total:</td>
                <td style="padding: 4px 0; text-align: right; font-weight: 600;">+ ৳${totalPurchasesTotal.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
              </tr>
              <tr>
                <td style="padding: 4px 0;">3. Total Payments Paid Out:</td>
                <td style="padding: 4px 0; text-align: right; font-weight: 600; color: #4ade80;">- ৳${totalPaymentsTotal.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
              </tr>
              <tr>
                <td style="padding: 4px 0;">4. Total Returns Credited:</td>
                <td style="padding: 4px 0; text-align: right; font-weight: 600; color: #fbbf24;">- ৳${totalReturnsTotal.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
              </tr>
              <tr style="border-top: 1px solid #334155; font-size: 11px; font-weight: 800;">
                <td style="padding: 6px 0; color: #38bdf8;">NET REMAINING OUTSTANDING DUE:</td>
                <td style="padding: 6px 0; text-align: right; color: #f87171; font-size: 12px;">৳${finances.remainingDue.toLocaleString('en-US', {minimumFractionDigits: 2})}</td>
              </tr>
            </table>
          </div>

          <!-- Footer -->
          <div style="margin-top: 20px; text-align: center; border-top: 1px solid #e2e8f0; padding-top: 8px; font-size: 9px; color: #94a3b8;">
            Generated by ${companyName} Automated Management System • Confidential Supplier Profile Statement
          </div>
        </div>
      `;

      await exportHtmlToPdf(htmlContent, `Supplier_Statement_${selectedSupplier.name.replace(/\s+/g, '_')}_${selectedSupplier.code}.pdf`);
    } catch (err) {
      console.error("PDF generation failed:", err);
      alert("Failed to export PDF statement. Please try again.");
    } finally {
      setIsExportingPdf(false);
    }
  };

  // Export Individual Supplier Profile & Ledgers to Excel (CSV format)
  const handleExportProfileExcel = () => {
    if (!selectedSupplier) return;
    const finances = getSupplierFinances(selectedSupplier);
    const supPurchases = transactions.filter(t => t.supplierId === selectedSupplier.id && t.type === "purchase");
    const supPayments = transactions.filter(t => t.supplierId === selectedSupplier.id && t.type === "payment");
    const supReturns = transactions.filter(t => t.supplierId === selectedSupplier.id && t.type === "return");

    const totalPurchasesTotal = supPurchases.reduce((acc, t) => acc + (t.totalAmount || 0), 0);
    const totalPurchasesPaid = supPurchases.reduce((acc, t) => acc + (t.paidAmount || 0), 0);
    const totalPurchasesDue = supPurchases.reduce((acc, t) => acc + (t.dueAmount ?? ((t.totalAmount || 0) - (t.paidAmount || 0))), 0);
    const totalPaymentsTotal = supPayments.reduce((acc, t) => acc + (t.totalAmount || 0), 0);
    const totalReturnsTotal = supReturns.reduce((acc, t) => acc + (t.totalAmount || 0), 0);

    const lines: string[] = [];

    // Header & Profile Info
    lines.push(`"${companyName.replace(/"/g, '""')}" - SUPPLIER PROFILE STATEMENT`);
    lines.push(`"Statement Date:", "${new Date().toLocaleDateString('en-GB')}"`);
    lines.push("");
    lines.push('"--- SUPPLIER INFORMATION ---"');
    lines.push(`"Supplier Code:", "${selectedSupplier.code}"`);
    lines.push(`"Supplier Name:", "${selectedSupplier.name}"`);
    lines.push(`"Mobile:", "${selectedSupplier.mobile || ''}"`);
    lines.push(`"Email:", "${selectedSupplier.email || ''}"`);
    lines.push(`"Country:", "${selectedSupplier.country}"`);
    lines.push(`"Address:", "${(selectedSupplier.address || '').replace(/"/g, '""')}"`);
    lines.push("");

    // Financial Summary
    lines.push('"--- FINANCIAL SUMMARY OVERVIEW ---"');
    lines.push('"Opening Balance","Gross Purchases","Total Payments","Total Returns","Net Remaining Due"');
    lines.push(`"${finances.openingBalance.toFixed(2)}","${finances.grossPurchases.toFixed(2)}","${finances.totalPayments.toFixed(2)}","${finances.totalReturns.toFixed(2)}","${finances.remainingDue.toFixed(2)}"`);
    lines.push("");

    // Purchases
    lines.push('"--- 1. PURCHASES HISTORICAL LEDGER ---"');
    lines.push('"Date","Ref No","Type","Total Amount (৳)","Paid Amount (৳)","Pending Due (৳)","Notes"');
    if (supPurchases.length === 0) {
      lines.push('"No purchases logged"');
    } else {
      supPurchases.forEach(p => {
        lines.push(`"${p.date}","${p.refNo}","${p.type}","${(p.totalAmount || 0).toFixed(2)}","${(p.paidAmount || 0).toFixed(2)}","${(p.dueAmount || 0).toFixed(2)}","${(p.notes || '').replace(/"/g, '""')}"`);
      });
      lines.push(`"TOTAL PURCHASES (${supPurchases.length} Items)","","","${totalPurchasesTotal.toFixed(2)}","${totalPurchasesPaid.toFixed(2)}","${totalPurchasesDue.toFixed(2)}","Total Purchases Liability"`);
    }
    lines.push("");

    // Payments
    lines.push('"--- 2. PAYMENT OUTFLOW LOGS ---"');
    lines.push('"Date","Voucher/Ref No","Payment Method","Paid Amount (৳)","Notes"');
    if (supPayments.length === 0) {
      lines.push('"No payment outflow logs recorded"');
    } else {
      supPayments.forEach(p => {
        lines.push(`"${p.date}","${p.refNo}","${p.paymentMethod || 'Cash'}","${(p.totalAmount || 0).toFixed(2)}","${(p.notes || '').replace(/"/g, '""')}"`);
      });
      lines.push(`"TOTAL PAYMENTS (${supPayments.length} Logs)","","","${totalPaymentsTotal.toFixed(2)}","Total Outflow Paid"`);
    }
    lines.push("");

    // Returns
    lines.push('"--- 3. PRODUCT RETURNS HISTORY ---"');
    lines.push('"Date","Return Ref No","Adjustment Method","Return Value (৳)","Notes"');
    if (supReturns.length === 0) {
      lines.push('"No product returns recorded"');
    } else {
      supReturns.forEach(r => {
        lines.push(`"${r.date}","${r.refNo}","${r.paymentMethod || 'Due Adjusted'}","${(r.totalAmount || 0).toFixed(2)}","${(r.notes || '').replace(/"/g, '""')}"`);
      });
      lines.push(`"TOTAL RETURNS (${supReturns.length} Records)","","","${totalReturnsTotal.toFixed(2)}","Total Returns Value"`);
    }
    lines.push("");

    // Grand All Total Reconciliation
    lines.push('"--- 4. ALL TOTAL GRAND BALANCE RECONCILIATION ---"');
    lines.push(`"1. Opening Balance Amount:", "${finances.openingBalance.toFixed(2)}"`);
    lines.push(`"2. (+) Gross Purchases Total:", "${totalPurchasesTotal.toFixed(2)}"`);
    lines.push(`"3. (-) Total Payments Paid Out:", "${totalPaymentsTotal.toFixed(2)}"`);
    lines.push(`"4. (-) Total Product Returns:", "${totalReturnsTotal.toFixed(2)}"`);
    lines.push(`"5. (=) NET REMAINING OUTSTANDING DUE:", "${finances.remainingDue.toFixed(2)}"`);

    const csvContent = "\uFEFF" + lines.join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `Supplier_Statement_${selectedSupplier.name.replace(/\s+/g, '_')}_${selectedSupplier.code}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Calculate aggregate metrics across ALL suppliers
  const aggregateFinances = (() => {
    let opening = 0;
    let purchases = 0;
    let payments = 0;
    let returns = 0;
    let due = 0;
    
    suppliers.forEach((s) => {
      const f = getSupplierFinances(s);
      opening += f.openingBalance || 0;
      purchases += f.totalPurchases || 0;
      payments += f.totalPayments || 0;
      returns += f.totalReturns || 0;
      due += f.remainingDue || 0;
    });

    return { opening, purchases, payments, returns, due };
  })();

  return (
    <div className="space-y-6 animate-in fade-in duration-200 print:bg-white print:p-0">
      {/* Dynamic Header */}
      <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-100 pb-5 print:hidden">
        <div>
          <h2 className="text-3xl font-black tracking-tight text-slate-900 flex items-center gap-2">
            <Users className="w-8 h-8 text-slate-700" />
            {viewState === "form" ? "Suppliers Form" : viewState === "profile" ? "Supplier Profile" : "Suppliers List"}
          </h2>
          <p className="text-sm font-medium text-slate-500 mt-1">
            {viewState === "form" ? "Add/Update Suppliers details and balance settings." : viewState === "profile" ? `Ledger and interactions for ${selectedSupplier?.name}` : "View & manage your supplier transactions and ledgers."}
          </p>
        </div>
      </header>

      {/* Main Switch */}
      <AnimatePresence mode="wait">
        {viewState === "form" && (
          <motion.div
            key="supplier-form"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -15 }}
            className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6 max-w-4xl mx-auto"
          >
            <form onSubmit={handleSubmitSupplier} className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                
                {/* Left Side fields */}
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">
                      Supplier Name <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. সততা এন্টারপ্রাইজ"
                      className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium text-gray-900 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">Mobile</label>
                    <input
                      type="text"
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      placeholder="e.g. +8801700000000"
                      className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">Email</label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="e.g. info@supplier.com"
                      className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">Phone</label>
                    <input
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">Opening Balance</label>
                    <input
                      type="number"
                      value={openingBalance}
                      onChange={(e) => setOpeningBalance(e.target.value)}
                      placeholder="0.00"
                      className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    />
                  </div>
                </div>

                {/* Right Side Fields */}
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">Country</label>
                    <select
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    >
                      <option value="Bangladesh">Bangladesh</option>
                      <option value="India">India</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">Advance Amount</label>
                    <input
                      type="number"
                      value={advanceAmount}
                      onChange={(e) => setAdvanceAmount(e.target.value)}
                      placeholder="0.00"
                      className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">Total Amount</label>
                    <input
                      type="text"
                      disabled
                      value={editingSupplier ? editingSupplier.totalAmount.toFixed(2) : "0.00"}
                      className="w-full p-3 rounded-2xl border border-gray-200 bg-gray-50 text-gray-400 text-sm cursor-not-allowed"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">Address</label>
                    <textarea
                      rows={4}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Full business address"
                      className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm resize-none"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">Status</label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as "active" | "inactive")}
                      className="w-full p-3 rounded-2xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-center gap-4 pt-4 border-t border-gray-100">
                <button
                  type="submit"
                  className="bg-[#00a65a] hover:bg-[#008d4c] text-white font-semibold py-3 px-10 rounded-xl transition-all shadow-md shadow-green-100"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewState("list");
                    setEditingSupplier(null);
                  }}
                  className="bg-[#f39c12] hover:bg-[#e08e0b] text-white font-semibold py-3 px-10 rounded-xl transition-all shadow-md shadow-orange-100"
                >
                  Leave / Close
                </button>
              </div>
            </form>
          </motion.div>
        )}

        {viewState === "list" && (
          <motion.div
            key="supplier-list-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="space-y-6 animate-in fade-in duration-300"
          >
            {/* Aggregate Summary Cards Section */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 print:hidden">
              <div className="p-4 rounded-3xl bg-indigo-50/70 border border-indigo-150 shadow-sm">
                <p className="text-[10px] uppercase font-extrabold text-indigo-700 tracking-wider">Total Opening Balance</p>
                <h3 className="text-xl font-black mt-1.5 text-indigo-950">{formatCurrency(aggregateFinances.opening)}</h3>
                <p className="text-[10px] text-gray-500 mt-1">Initial ledger opening sum</p>
              </div>

              <div className="p-4 rounded-3xl bg-blue-50/70 border border-blue-150 shadow-sm">
                <p className="text-[10px] uppercase font-extrabold text-blue-700 tracking-wider">Total Purchases</p>
                <h3 className="text-xl font-black mt-1.5 text-blue-950">{formatCurrency(aggregateFinances.purchases)}</h3>
                <p className="text-[10px] text-gray-500 mt-1">Excl. opening balance</p>
              </div>

              <div className="p-4 rounded-3xl bg-green-50/70 border border-green-150 shadow-sm">
                <p className="text-[10px] uppercase font-extrabold text-emerald-700 tracking-wider">Total Paid Payments</p>
                <h3 className="text-xl font-black mt-1.5 text-emerald-950">{formatCurrency(aggregateFinances.payments)}</h3>
                <p className="text-[10px] text-gray-500 mt-1">Direct & downpayments total</p>
              </div>

              <div className="p-4 rounded-3xl bg-yellow-50/70 border border-yellow-150 shadow-sm">
                <p className="text-[10px] uppercase font-extrabold text-amber-800 tracking-wider">Total Returns</p>
                <h3 className="text-xl font-black mt-1.5 text-amber-950">{formatCurrency(aggregateFinances.returns)}</h3>
                <p className="text-[10px] text-gray-500 mt-1">Returned items ledger amount</p>
              </div>

              <div className="p-4 rounded-3xl bg-red-50/70 border border-red-150 shadow-sm">
                <p className="text-[10px] uppercase font-extrabold text-red-700 tracking-wider">Total Due Amount</p>
                <h3 className="text-xl font-black mt-1.5 text-red-950">{formatCurrency(aggregateFinances.due)}</h3>
                <p className="text-[10px] text-gray-500 mt-1">Opening + Purchases - Paid - Returns</p>
              </div>
            </div>

            {/* Box Header Controls */}
            <div className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6 print:shadow-none print:border-none print:p-0">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6 print:hidden">
                <h2 className="text-xl font-bold text-gray-900">Suppliers List</h2>
                <button
                  type="button"
                  onClick={() => {
                    setEditingSupplier(null);
                    setViewState("form");
                  }}
                  className="bg-[#00c0ef] hover:bg-[#00acd6] text-white font-bold py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center gap-2 text-sm cursor-pointer"
                >
                  <Plus className="w-4 h-4" /> New Supplier
                </button>
              </div>

              {/* Filters & Grid Buttons */}
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-4 print:hidden">
                <div className="flex items-center gap-2 text-sm text-gray-600">
                  <span>Show</span>
                  <select
                    value={entriesLimit}
                    onChange={(e) => setEntriesLimit(parseInt(e.target.value))}
                    className="border border-gray-200 rounded-lg p-1.5 bg-gray-50 text-xs font-bold outline-none"
                  >
                    <option value={5}>5</option>
                    <option value={10}>10</option>
                    <option value={20}>20</option>
                    <option value={50}>50</option>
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
                    className="bg-sky-600 hover:bg-sky-750 text-white text-xs font-semibold py-1.5 px-3 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer border border-sky-650"
                  >
                    <Printer className="w-4 h-4" /> Print / Save PDF
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-sm text-gray-600 font-medium my-auto">Search:</span>
                  <div className="relative">
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="border border-gray-200 rounded-xl py-1.5 pl-3 pr-8 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 w-48 md:w-60 bg-gray-50"
                    />
                    <Search className="w-4 h-4 text-gray-400 absolute right-2.5 top-2.5" />
                  </div>
                </div>
              </div>

              {/* Responsive Table */}
              <div className="overflow-x-auto rounded-xl border border-gray-200 print:border-none">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#3182ce] text-white uppercase text-[11px] tracking-wider font-bold">
                      <th className="p-3.5 w-12 text-center print:hidden">
                        <input type="checkbox" className="rounded text-blue-600 focus:ring-blue-500" />
                      </th>
                      <th className="p-3.5">Supplier ID</th>
                      <th className="p-3.5">Supplier Name</th>
                      <th className="p-3.5">Country</th>
                      <th className="p-3.5 text-right text-nowrap">Total Purchases (৳)</th>
                      <th className="p-3.5 text-right text-nowrap">Purchase Due (৳)</th>
                      <th className="p-3.5 text-right text-nowrap">Deposit Amount (৳)</th>
                      <th className="p-3.5">Status</th>
                      <th className="p-3.5 text-center print:hidden">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-sm text-gray-700">
                    {loading ? (
                      <tr>
                        <td colSpan={9} className="p-10 text-center text-gray-400">
                          Loading suppliers...
                        </td>
                      </tr>
                    ) : filteredSuppliers.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="p-6 text-center text-gray-400">
                          No suppliers found. Click "+ New Supplier" to add one.
                        </td>
                      </tr>
                    ) : (
                      filteredSuppliers.slice(0, entriesLimit).map((s) => {
                        const finances = getSupplierFinances(s);
                        return (
                          <tr key={s.id} className="hover:bg-slate-50 transition-colors">
                            <td className="p-3.5 text-center print:hidden">
                              <input type="checkbox" className="rounded text-blue-600 focus:ring-blue-500" />
                            </td>
                            <td className="p-3.5 font-bold text-gray-500 font-mono">{s.code}</td>
                            <td className="p-3.5 font-semibold text-gray-900">{s.name}</td>
                            <td className="p-3.5 font-medium">
                              <span className="mr-1.5 print:hidden">{getCountryFlag(s.country)}</span>
                              {s.country}
                            </td>
                            <td className="p-3.5 text-right font-medium font-mono">
                              {formatCurrency(finances.totalPurchases)}
                            </td>
                            <td className="p-3.5 text-right font-mono">
                              <span className={cn(
                                "font-bold px-2 py-0.5 rounded text-xs",
                                finances.remainingDue > 0 ? "text-red-650 bg-red-50/70" : "text-green-600 bg-green-50"
                              )}>
                                {formatCurrency(finances.remainingDue)}
                              </span>
                            </td>
                            <td className="p-3.5 text-right font-medium font-mono">
                              {formatCurrency(s.advanceAmount)}
                            </td>
                            <td className="p-3.5">
                              <span className={cn(
                                "text-[10px] font-extrabold uppercase px-2.5 py-1 rounded inline-block text-white print:text-black print:bg-transparent print:border print:border-slate-300 print:text-[8px] print:p-0.5",
                                s.status === "active" ? "bg-[#00a65a]" : "bg-red-500"
                              )}>
                                {s.status}
                              </span>
                            </td>
                            <td className="p-3.5 text-center print:hidden">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openModal("payDue", s)}
                                  title="Pay Outstanding Due"
                                  className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 transition-all cursor-pointer shadow-xs"
                                >
                                  <Wallet className="w-3.5 h-3.5" />
                                  <span>Pay Due</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedSupplier(s);
                                    setViewState("profile");
                                  }}
                                  title="View Details"
                                  className="p-1.5 text-blue-600 hover:text-blue-850 hover:bg-blue-50/70 rounded-lg transition-all cursor-pointer"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSupplier(s);
                                    setViewState("form");
                                  }}
                                  title="Edit"
                                  className="p-1.5 text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50/70 rounded-lg transition-all cursor-pointer"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                {isSuperAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => setSupplierToDelete(s.id!)}
                                    title="Delete"
                                    className="p-1.5 text-rose-600 hover:text-rose-850 hover:bg-rose-50 rounded-lg transition-all cursor-pointer"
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
        )}

        {viewState === "profile" && selectedSupplier && (
          <motion.div
            key="supplier-profile-view"
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            className="space-y-6"
          >
            {/* Top Profile Card */}
            <div className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 pb-6 border-b border-gray-100">
                <div className="flex items-center gap-4">
                  <div className="w-16 h-16 bg-blue-100 text-blue-700 rounded-3xl flex items-center justify-center font-bold text-2xl shadow-sm">
                    {selectedSupplier.name.substring(0, 2)}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl font-bold text-gray-900">{selectedSupplier.name}</h2>
                      <span className="text-xs bg-slate-100 text-gray-500 font-mono px-2 py-0.5 rounded font-semibold">{selectedSupplier.code}</span>
                    </div>
                    <p className="text-sm text-gray-500 mt-0.5">
                      {selectedSupplier.mobile || "No Mobile"} • {selectedSupplier.email || "No Email"}
                    </p>
                    <p className="text-xs text-gray-400 mt-1">
                      {getCountryFlag(selectedSupplier.country)} {selectedSupplier.country} • {selectedSupplier.address || "No Address Added"}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={handleExportProfilePDF}
                    disabled={isExportingPdf}
                    className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold py-2 px-3.5 rounded-xl flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
                    title="Export Supplier Profile & Ledger Statement to PDF"
                  >
                    <FileText className="w-4 h-4" />
                    <span>{isExportingPdf ? "Exporting PDF..." : "PDF Statement"}</span>
                  </button>
                  <button
                    onClick={handleExportProfileExcel}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold py-2 px-3.5 rounded-xl flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
                    title="Export Supplier Profile & Ledgers to Excel (CSV)"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>Excel Statement</span>
                  </button>
                  <button
                    onClick={() => window.print()}
                    className="bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold py-2 px-3.5 rounded-xl flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer print:hidden"
                    title="Print Statement"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Print</span>
                  </button>
                  <button
                    onClick={() => openModal("addPurchase", selectedSupplier)}
                    className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold py-2 px-3.5 rounded-xl flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> Log Purchase
                  </button>
                  <button
                    onClick={() => openModal("addReturn", selectedSupplier)}
                    className="bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold py-2 px-3.5 rounded-xl flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
                  >
                    <ArrowDownRight className="w-4 h-4" /> Record Return
                  </button>
                  <button
                    onClick={() => openModal("payDue", selectedSupplier)}
                    className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold py-2 px-3.5 rounded-xl flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
                  >
                    <Wallet className="w-4 h-4" /> Pay Outstanding
                  </button>
                  <button
                    onClick={() => setViewState("list")}
                    className="bg-slate-200 hover:bg-slate-300 text-gray-700 text-xs font-bold py-2 px-3.5 rounded-xl transition-colors cursor-pointer"
                  >
                    Back to List
                  </button>
                </div>
              </div>

              {/* Dynamic balances grid */}
              {(() => {
                const finances = getSupplierFinances(selectedSupplier);
                const isIndian = selectedSupplier.country === "India";
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mt-6">
                    <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-120 shadow-sm">
                      <p className="text-[10px] uppercase font-extrabold text-indigo-700 tracking-wider">Opening Balance</p>
                      <h3 className="text-xl font-black mt-1.5 text-indigo-950">
                        {formatCurrency(finances.openingBalance)}
                        {isIndian && (
                          <span className="block text-xs font-bold text-indigo-600 mt-0.5 font-mono">
                            ₹{finances.openingBalanceINR.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} INR
                          </span>
                        )}
                      </h3>
                      <p className="text-[10px] text-gray-455 mt-1">Opening ledger balance</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-120 shadow-sm">
                      <p className="text-[10px] uppercase font-extrabold text-blue-700 tracking-wider">Total Purchase</p>
                      <h3 className="text-xl font-black mt-1.5 text-blue-950">
                        {formatCurrency(finances.grossPurchases)}
                        {isIndian && (
                          <span className="block text-xs font-bold text-blue-600 mt-0.5 font-mono">
                            ₹{finances.grossPurchasesINR.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} INR
                          </span>
                        )}
                      </h3>
                      <p className="text-[10px] text-gray-455 mt-1">Opening + Purchases</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-green-50/70 border border-green-120 shadow-sm">
                      <p className="text-[10px] uppercase font-extrabold text-[#00a65a] tracking-wider">Total Payments</p>
                      <h3 className="text-xl font-black mt-1.5 text-[#00a65a]">
                        {formatCurrency(finances.totalPayments)}
                        {isIndian && (
                          <span className="block text-xs font-bold text-emerald-600 mt-0.5 font-mono">
                            ₹{finances.totalPaymentsINR.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} INR
                          </span>
                        )}
                      </h3>
                      <p className="text-[10px] text-gray-455 mt-1">Direct + Downpayments</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-yellow-50/70 border border-yellow-120 shadow-sm">
                      <p className="text-[10px] uppercase font-extrabold text-amber-700 tracking-wider">Purchase Returns</p>
                      <h3 className="text-xl font-black mt-1.5 text-amber-950">
                        {formatCurrency(finances.totalReturns)}
                        {isIndian && (
                          <span className="block text-xs font-bold text-amber-600 mt-0.5 font-mono">
                            ₹{finances.totalReturnsINR.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} INR
                          </span>
                        )}
                      </h3>
                      <p className="text-[10px] text-gray-455 mt-1">Returned or adjusted</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-red-50/70 border border-red-120 shadow-sm">
                      <p className="text-[10px] uppercase font-extrabold text-red-650 tracking-wider">Total Due Amount</p>
                      <h3 className="text-xl font-black mt-1.5 text-red-650">
                        {formatCurrency(finances.remainingDue)}
                        {isIndian && (
                          <span className="block text-xs font-bold text-rose-600 mt-0.5 font-mono">
                            ₹{finances.remainingDueINR.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} INR
                          </span>
                        )}
                      </h3>
                      <p className="text-[10px] text-gray-455 mt-1">Net pending due balance</p>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Profile Transaction Tabs and Logs */}
            <div className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6 space-y-8">
              {/* Header Bar with Tabs and Export */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-gray-100 pb-3 gap-3">
                {(() => {
                  const supPurchases = transactions.filter(t => t.supplierId === selectedSupplier.id && t.type === "purchase");
                  const supPayments = transactions.filter(t => t.supplierId === selectedSupplier.id && t.type === "payment");
                  const supReturns = transactions.filter(t => t.supplierId === selectedSupplier.id && t.type === "return");

                  return (
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => setProfileTab("all")}
                        className={cn(
                          "px-3 py-1.5 text-xs font-extrabold rounded-xl transition-all cursor-pointer flex items-center gap-1.5",
                          profileTab === "all"
                            ? "bg-blue-600 text-white shadow-xs"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        )}
                      >
                        <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                        3-in-1 Statement
                      </button>
                      <button
                        onClick={() => setProfileTab("purchases")}
                        className={cn(
                          "px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center gap-1.5",
                          profileTab === "purchases"
                            ? "bg-blue-600 text-white shadow-xs"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        )}
                      >
                        Purchases Ledger ({supPurchases.length})
                      </button>
                      <button
                        onClick={() => setProfileTab("payments")}
                        className={cn(
                          "px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center gap-1.5",
                          profileTab === "payments"
                            ? "bg-blue-600 text-white shadow-xs"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        )}
                      >
                        Payment Outflow ({supPayments.length})
                      </button>
                      <button
                        onClick={() => setProfileTab("returns")}
                        className={cn(
                          "px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer flex items-center gap-1.5",
                          profileTab === "returns"
                            ? "bg-blue-600 text-white shadow-xs"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        )}
                      >
                        Product Returns ({supReturns.length})
                      </button>
                    </div>
                  );
                })()}

                <div className="flex items-center gap-2">
                  <button
                    onClick={handleExportProfilePDF}
                    disabled={isExportingPdf}
                    className="text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 disabled:opacity-50 border border-red-200 px-3 py-1.5 rounded-xl flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                    title="Download Complete Statement PDF"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>{isExportingPdf ? "Generating..." : "Download PDF"}</span>
                  </button>
                  <button
                    onClick={handleExportProfileExcel}
                    className="text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-xl flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                    title="Download Complete Statement Excel (CSV)"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Download Excel</span>
                  </button>
                </div>
              </div>

              {/* Transactions Data Calculations */}
              {(() => {
                const supPurchases = transactions.filter(t => t.supplierId === selectedSupplier.id && t.type === "purchase");
                const supPayments = transactions.filter(t => t.supplierId === selectedSupplier.id && t.type === "payment");
                const supReturns = transactions.filter(t => t.supplierId === selectedSupplier.id && t.type === "return");

                const totalPurchasesTotal = supPurchases.reduce((acc, t) => acc + (t.totalAmount || 0), 0);
                const totalPurchasesPaid = supPurchases.reduce((acc, t) => acc + (t.paidAmount || 0), 0);
                const totalPurchasesDue = supPurchases.reduce((acc, t) => acc + (t.dueAmount ?? ((t.totalAmount || 0) - (t.paidAmount || 0))), 0);

                const totalPaymentsTotal = supPayments.reduce((acc, t) => acc + (t.totalAmount || 0), 0);
                const totalReturnsTotal = supReturns.reduce((acc, t) => acc + (t.totalAmount || 0), 0);

                const finances = getSupplierFinances(selectedSupplier);

                const showPurchases = profileTab === "all" || profileTab === "purchases";
                const showPayments = profileTab === "all" || profileTab === "payments";
                const showReturns = profileTab === "all" || profileTab === "returns";

                return (
                  <div className="space-y-8">
                    {/* SECTION 1: PURCHASES LEDGER */}
                    {showPurchases && (
                      <div className="bg-slate-50/50 rounded-2xl border border-slate-200/80 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-black uppercase tracking-wider text-blue-900 flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-blue-600"></span>
                            1. Purchases Historical Ledger ({supPurchases.length})
                          </h4>
                          <span className="text-[11px] font-extrabold text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-lg">
                            Total: {formatCurrency(totalPurchasesTotal)}
                          </span>
                        </div>

                        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="bg-slate-100 text-slate-700 uppercase text-[10px] font-extrabold tracking-wider border-b border-slate-200">
                                <th className="p-3">Date</th>
                                <th className="p-3">Ref No</th>
                                <th className="p-3">Type</th>
                                <th className="p-3 text-right">Total Amount (৳)</th>
                                <th className="p-3 text-right">Paid Amount (৳)</th>
                                <th className="p-3 text-right">Pending Due (৳)</th>
                                <th className="p-3">Notes</th>
                                <th className="p-3 text-center">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 text-xs text-gray-700">
                              {supPurchases.length === 0 ? (
                                <tr>
                                  <td colSpan={8} className="p-6 text-center text-gray-400 font-medium">No purchase bills logged yet.</td>
                                </tr>
                              ) : (
                                supPurchases.map((t) => (
                                  <tr key={t.id} className="hover:bg-slate-50 transition-colors">
                                    <td className="p-3 font-semibold text-gray-500">{t.date}</td>
                                    <td className="p-3 font-bold font-mono text-gray-800">{t.refNo}</td>
                                    <td className="p-3 uppercase">
                                      <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-blue-100 text-blue-700">
                                        {t.type}
                                      </span>
                                    </td>
                                    <td className="p-3 text-right font-bold text-gray-900">{formatCurrency(t.totalAmount)}</td>
                                    <td className="p-3 text-right font-medium text-emerald-700">{t.paidAmount ? formatCurrency(t.paidAmount) : "—"}</td>
                                    <td className="p-3 text-right text-red-600 font-bold">{t.dueAmount ? formatCurrency(t.dueAmount) : "0"}</td>
                                    <td className="p-3 text-gray-500 italic max-w-xs truncate">{t.notes || "—"}</td>
                                    <td className="p-3 text-center">
                                      <div className="flex items-center justify-center gap-2">
                                        <button
                                          onClick={() => setInvoiceTransaction(t)}
                                          title="View Invoice"
                                          className="p-1 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                                        >
                                          <Receipt className="w-4 h-4" />
                                        </button>
                                        {isSuperAdmin && (
                                          <button
                                            onClick={() => setTxToDelete({ id: t.id!, tx: t })}
                                            title="Delete Record"
                                            className="p-1 text-red-600 hover:text-red-800 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                          >
                                            <Trash2 className="w-4 h-4" />
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                            <tfoot className="bg-slate-100/90 font-bold text-xs border-t-2 border-slate-300">
                              <tr>
                                <td colSpan={3} className="p-3 text-slate-800 uppercase font-black text-[11px] tracking-wide">
                                  Purchases Ledger Total ({supPurchases.length} Items)
                                </td>
                                <td className="p-3 text-right text-blue-900 font-black text-sm">
                                  {formatCurrency(totalPurchasesTotal)}
                                </td>
                                <td className="p-3 text-right text-emerald-700 font-black text-sm">
                                  {formatCurrency(totalPurchasesPaid)}
                                </td>
                                <td className="p-3 text-right text-red-600 font-black text-sm">
                                  {formatCurrency(totalPurchasesDue)}
                                </td>
                                <td colSpan={2} className="p-3 text-[11px] text-gray-500 font-normal">
                                  Total purchase bills
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* SECTION 2: PAYMENTS OUTFLOW LOGS */}
                    {showPayments && (
                      <div className="bg-slate-50/50 rounded-2xl border border-slate-200/80 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-black uppercase tracking-wider text-emerald-800 flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-emerald-600"></span>
                            2. Payment Outflow Logs ({supPayments.length})
                          </h4>
                          <span className="text-[11px] font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-lg">
                            Total Paid: {formatCurrency(totalPaymentsTotal)}
                          </span>
                        </div>

                        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="bg-slate-100 text-slate-700 uppercase text-[10px] font-extrabold tracking-wider border-b border-slate-200">
                                <th className="p-3">Date</th>
                                <th className="p-3">Ref/Receipt No</th>
                                <th className="p-3">Type</th>
                                <th className="p-3 text-right">Amount Paid (৳)</th>
                                <th className="p-3 text-right text-indigo-700">Less / Discount (৳)</th>
                                <th className="p-3 text-right text-slate-900">Total Cleared (৳)</th>
                                <th className="p-3">Payment Method</th>
                                <th className="p-3 text-center">Receipt / Slip</th>
                                <th className="p-3">Notes</th>
                                <th className="p-3 text-center">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 text-xs text-gray-700">
                              {supPayments.length === 0 ? (
                                <tr>
                                  <td colSpan={10} className="p-6 text-center text-gray-400 font-medium">No payment outflow logs recorded.</td>
                                </tr>
                              ) : (
                                supPayments.map((t) => {
                                  const lessVal = (t as any).lessAmount || 0;
                                  const totalCleared = (t.totalAmount || 0) + lessVal;
                                  const slipCount = t.receiptPhotos?.length || 0;
                                  return (
                                    <tr key={t.id} className="hover:bg-slate-50 transition-colors">
                                      <td className="p-3 font-semibold text-gray-500">{t.date}</td>
                                      <td className="p-3 font-bold font-mono text-gray-800">{t.refNo}</td>
                                      <td className="p-3 uppercase">
                                        <span className="bg-green-100 text-green-700 px-2 py-0.5 rounded text-[10px] font-extrabold">
                                          payment
                                        </span>
                                      </td>
                                      <td className="p-3 text-right font-bold text-[#00a65a]">{formatCurrency(t.totalAmount)}</td>
                                      <td className="p-3 text-right font-bold text-indigo-700">
                                        {lessVal > 0 ? `৳${lessVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                                      </td>
                                      <td className="p-3 text-right font-black text-slate-900">{formatCurrency(totalCleared)}</td>
                                      <td className="p-3 font-bold text-gray-600">{t.paymentMethod || "Cash"}</td>
                                      <td className="p-3 text-center">
                                        <button
                                          type="button"
                                          onClick={() => setSlipModalPayment(t)}
                                          className={cn(
                                            "inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-bold border transition-colors cursor-pointer",
                                            slipCount > 0
                                              ? "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100"
                                              : "bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100"
                                          )}
                                        >
                                          <Camera className="w-3 h-3" />
                                          <span>{slipCount > 0 ? `${slipCount} স্লিপ` : "স্লিপ যোগ"}</span>
                                          {t.slipVerified && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                                        </button>
                                      </td>
                                      <td className="p-3 text-gray-500 italic max-w-xs truncate">{t.notes || "—"}</td>
                                      <td className="p-3 text-center">
                                        <div className="flex items-center justify-center gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() => setSlipModalPayment(t)}
                                            title="View Payment & Verify Slip"
                                            className="p-1 text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50 rounded-lg transition-colors cursor-pointer"
                                          >
                                            <Eye className="w-4 h-4" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setInvoiceTransaction(t)}
                                            title="View Voucher"
                                            className="p-1 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                                          >
                                            <Receipt className="w-4 h-4" />
                                          </button>
                                          {isSuperAdmin && (
                                            <button
                                              type="button"
                                              onClick={() => setTxToDelete({ id: t.id!, tx: t })}
                                              title="Delete Payment"
                                              className="p-1 text-red-600 hover:text-red-800 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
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
                            <tfoot className="bg-slate-100/90 font-bold text-xs border-t-2 border-slate-300">
                              <tr>
                                <td colSpan={3} className="p-3 text-slate-800 uppercase font-black text-[11px] tracking-wide">
                                  Payments Outflow Total ({supPayments.length} Logs)
                                </td>
                                <td className="p-3 text-right text-emerald-700 font-black text-sm">
                                  {formatCurrency(totalPaymentsTotal)}
                                </td>
                                <td className="p-3 text-right text-indigo-700 font-black text-sm">
                                  {formatCurrency(supPayments.reduce((acc, t) => acc + ((t as any).lessAmount || 0), 0))}
                                </td>
                                <td className="p-3 text-right text-slate-900 font-black text-sm">
                                  {formatCurrency(totalPaymentsTotal + supPayments.reduce((acc, t) => acc + ((t as any).lessAmount || 0), 0))}
                                </td>
                                <td colSpan={4} className="p-3 text-[11px] text-gray-500 font-normal">
                                  Total cash/bank settlements & discount adjustments
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* SECTION 3: PRODUCT RETURNS HISTORY */}
                    {showReturns && (
                      <div className="bg-slate-50/50 rounded-2xl border border-slate-200/80 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-black uppercase tracking-wider text-amber-800 flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                            3. Product Returns History ({supReturns.length})
                          </h4>
                          <span className="text-[11px] font-extrabold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-lg">
                            Total Return Value: {formatCurrency(totalReturnsTotal)}
                          </span>
                        </div>

                        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="bg-slate-100 text-slate-700 uppercase text-[10px] font-extrabold tracking-wider border-b border-slate-200">
                                <th className="p-3">Return Date</th>
                                <th className="p-3">Return Ref No</th>
                                <th className="p-3">Type</th>
                                <th className="p-3 text-right">Return Value (৳)</th>
                                <th className="p-3">Adjustment / Method</th>
                                <th className="p-3">Status/Notes</th>
                                <th className="p-3 text-center">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 text-xs text-gray-700">
                              {supReturns.length === 0 ? (
                                <tr>
                                  <td colSpan={7} className="p-6 text-center text-gray-400 font-medium">No product returns recorded for this supplier.</td>
                                </tr>
                              ) : (
                                supReturns.map((t) => (
                                  <tr key={t.id} className="hover:bg-slate-50 transition-colors">
                                    <td className="p-3 font-semibold text-gray-500">{t.date}</td>
                                    <td className="p-3 font-bold font-mono text-gray-800">{t.refNo}</td>
                                    <td className="p-3 uppercase">
                                      <span className="bg-yellow-100 text-yellow-700 px-2 py-0.5 rounded text-[10px] font-extrabold">
                                        {t.type}
                                      </span>
                                    </td>
                                    <td className="p-3 text-right font-bold text-amber-600">{formatCurrency(t.totalAmount)}</td>
                                    <td className="p-3 font-bold text-gray-600">{t.paymentMethod || "Due Adjusted"}</td>
                                    <td className="p-3 text-gray-500 italic max-w-xs truncate">{t.notes || "—"}</td>
                                    <td className="p-3 text-center">
                                      <div className="flex items-center justify-center gap-2">
                                        <button
                                          onClick={() => setInvoiceTransaction(t)}
                                          title="View Voucher"
                                          className="p-1 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                                        >
                                          <Receipt className="w-4 h-4" />
                                        </button>
                                        {isSuperAdmin && (
                                          <button
                                            onClick={() => setTxToDelete({ id: t.id!, tx: t })}
                                            title="Delete Return"
                                            className="p-1 text-red-600 hover:text-red-800 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                          >
                                            <Trash2 className="w-4 h-4" />
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                            <tfoot className="bg-slate-100/90 font-bold text-xs border-t-2 border-slate-300">
                              <tr>
                                <td colSpan={3} className="p-3 text-slate-800 uppercase font-black text-[11px] tracking-wide">
                                  Product Returns Total ({supReturns.length} Records)
                                </td>
                                <td className="p-3 text-right text-amber-800 font-black text-sm">
                                  {formatCurrency(totalReturnsTotal)}
                                </td>
                                <td colSpan={3} className="p-3 text-[11px] text-gray-500 font-normal">
                                  Total returned product credits
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* SECTION 4: GRAND CONSOLIDATED RECONCILIATION SUMMARY BOX ("and in the last all total") */}
                    {(profileTab === "all" || profileTab === "purchases" || profileTab === "payments" || profileTab === "returns") && (
                      <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 text-white rounded-3xl p-6 shadow-xl border border-slate-700 space-y-5">
                        <div className="flex flex-col md:flex-row items-start md:items-center justify-between pb-4 border-b border-slate-700/80 gap-4">
                          <div>
                            <span className="text-[10px] font-black uppercase tracking-widest text-indigo-400 bg-indigo-950/80 px-2.5 py-1 rounded-full border border-indigo-800/50">
                              Grand Reconciliation Statement
                            </span>
                            <h3 className="text-xl font-black text-white mt-1.5 flex items-center gap-2">
                              All Total Consolidated Balance Statement
                            </h3>
                            <p className="text-xs text-slate-400 mt-0.5">
                              Consolidated ledger total factoring opening balance, purchases, payments, and product returns.
                            </p>
                          </div>
                          <div className="bg-slate-800/90 px-5 py-3 rounded-2xl border border-slate-700 text-right shadow-inner min-w-[200px]">
                            <p className="text-[10px] uppercase font-extrabold text-slate-400 tracking-wider">Net Outstanding Due</p>
                            <p className={cn("text-2xl font-black font-mono mt-0.5", finances.remainingDue > 0 ? "text-red-400" : "text-emerald-400")}>
                              {formatCurrency(finances.remainingDue)}
                            </p>
                          </div>
                        </div>

                        {/* Breakdown Grid */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                          <div className="bg-slate-800/70 p-4 rounded-2xl border border-slate-700/70">
                            <p className="text-[10px] uppercase font-extrabold text-indigo-300 tracking-wider">1. Opening Balance</p>
                            <p className="text-lg font-black text-white mt-1">{formatCurrency(finances.openingBalance)}</p>
                            <p className="text-[10px] text-slate-400 mt-1">Starting ledger balance</p>
                          </div>

                          <div className="bg-slate-800/70 p-4 rounded-2xl border border-slate-700/70">
                            <p className="text-[10px] uppercase font-extrabold text-blue-300 tracking-wider">2. (+) Gross Purchases</p>
                            <p className="text-lg font-black text-blue-300 mt-1">{formatCurrency(totalPurchasesTotal)}</p>
                            <p className="text-[10px] text-slate-400 mt-1">+ Total purchases value</p>
                          </div>

                          <div className="bg-slate-800/70 p-4 rounded-2xl border border-slate-700/70">
                            <p className="text-[10px] uppercase font-extrabold text-emerald-300 tracking-wider">3. (-) Total Payments</p>
                            <p className="text-lg font-black text-emerald-400 mt-1">{formatCurrency(totalPaymentsTotal)}</p>
                            <p className="text-[10px] text-slate-400 mt-1">- Total cash/bank paid</p>
                          </div>

                          <div className="bg-slate-800/70 p-4 rounded-2xl border border-slate-700/70">
                            <p className="text-[10px] uppercase font-extrabold text-amber-300 tracking-wider">4. (-) Product Returns</p>
                            <p className="text-lg font-black text-amber-300 mt-1">{formatCurrency(totalReturnsTotal)}</p>
                            <p className="text-[10px] text-slate-400 mt-1">- Return credits adjusted</p>
                          </div>

                          <div className="bg-red-950/50 p-4 rounded-2xl border border-red-800/70">
                            <p className="text-[10px] uppercase font-extrabold text-red-300 tracking-wider">5. (=) Final Net Due</p>
                            <p className="text-lg font-black text-red-400 mt-1">{formatCurrency(finances.remainingDue)}</p>
                            <p className="text-[10px] text-red-300/80 mt-1">Pending net payable</p>
                          </div>
                        </div>

                        {/* Calculation Formula Footer Bar */}
                        <div className="pt-3 border-t border-slate-700/70 text-xs text-slate-300 font-mono bg-slate-900/80 p-3.5 rounded-2xl flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded bg-indigo-900/80 text-indigo-300 font-bold text-[10px] uppercase border border-indigo-700/50">
                              Math Formula
                            </span>
                            <span className="text-[11px]">
                              (Opening ৳{finances.openingBalance.toFixed(2)} + Purchases ৳{totalPurchasesTotal.toFixed(2)}) - (Payments ৳{totalPaymentsTotal.toFixed(2)} + Returns ৳{totalReturnsTotal.toFixed(2)})
                            </span>
                          </div>
                          <div className="text-xs font-black text-emerald-400 bg-emerald-950/80 px-3 py-1 rounded-xl border border-emerald-800/50">
                            Grand Total Due: {formatCurrency(finances.remainingDue)}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Transaction Entry Modals */}
      <AnimatePresence>
        {activeModal && modalSupplier && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/50 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden border border-gray-100"
            >
              {/* Dynamic Modal Headers */}
              {(() => {
                let modalTitle = "";
                let finances = getSupplierFinances(modalSupplier);

                switch (activeModal) {
                  case "payDue":
                    modalTitle = "Pay Due Payments";
                    break;
                  case "payReturn":
                    modalTitle = "Pay purchase Return Due Payments";
                    break;
                  case "addPurchase":
                    modalTitle = "Logs New Purchase Bill";
                    break;
                  case "addReturn":
                    modalTitle = "Record Return Item/Value";
                    break;
                }

                return (
                  <div>
                    <div className="bg-[#00c0ef] text-white py-4 px-6 flex items-center justify-between">
                      <h3 className="text-lg font-bold">{modalTitle}</h3>
                      <button onClick={() => setActiveModal(null)} className="text-white/80 hover:text-white transition-colors">
                        <X className="w-5 h-5 pointer-events-auto" />
                      </button>
                    </div>

                    <div className="p-6">
                      <p className="text-xs text-gray-400 uppercase tracking-widest font-extrabold">Supplier Details</p>
                      <h4 className="text-lg font-bold text-gray-900 mt-1">{modalSupplier.name}</h4>

                      {/* Info balance panels showing matching design */}
                      <div className="bg-blue-50/50 rounded-2xl grid grid-cols-3 gap-1 p-4 border border-blue-50 mt-4 mb-6 text-center">
                        <div>
                          <p className="text-[9px] uppercase font-bold text-gray-400">
                            {activeModal === "payDue" ? "Total Due" : activeModal === "payReturn" ? "Total Purchase" : "Original Due"}
                          </p>
                          <p className="text-sm font-bold text-gray-800 mt-0.5">
                            ৳ {activeModal === "payDue" ? finances.remainingDue.toFixed(2) : activeModal === "payReturn" ? finances.totalPurchases.toFixed(2) : finances.remainingDue.toFixed(2)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[9px] uppercase font-bold text-gray-400">
                            {activeModal === "payDue" ? "Paid Payment" : activeModal === "payReturn" ? "Paid Payment" : "Total Refunds"}
                          </p>
                          <p className="text-sm font-bold text-gray-800 mt-0.5">
                            ৳ {activeModal === "payDue" ? finances.totalPayments.toFixed(2) : activeModal === "payReturn" ? finances.totalPayments.toFixed(2) : finances.totalReturns.toFixed(2)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[9px] uppercase font-bold text-gray-400">Remaining Due</p>
                          <p className="text-sm font-bold text-red-600 mt-0.5">
                            ৳ {finances.remainingDue.toFixed(2)}
                          </p>
                        </div>
                      </div>

                      <form onSubmit={handleModalSubmit} className="space-y-4">
                        {modalSupplier.country === "India" && (activeModal === "addPurchase" || activeModal === "payDue") && (
                          <div className="p-4 bg-amber-50/60 border border-amber-200 rounded-2xl space-y-3 animate-in fade-in slide-in-from-top-4 duration-300">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 text-amber-900 font-bold text-xs uppercase tracking-wider">
                                <span className="p-1 px-1.5 bg-amber-200 text-amber-900 font-extrabold rounded text-[10px]">INR ⇄ BDT</span>
                                🇮🇳 Cross-Border Indian Trade Conversion
                              </div>
                              <span className="text-[10px] font-mono font-bold text-amber-800 bg-amber-100/70 px-2 py-0.5 rounded-full border border-amber-200">
                                1 INR = ৳{(parseFloat(modalExchangeRate || "140") / 100).toFixed(2)} BDT
                              </span>
                            </div>

                            {activeModal === "addPurchase" ? (
                              <>
                                <div className="grid grid-cols-3 gap-2.5">
                                  <div className="col-span-1">
                                    <label className="block text-[9px] font-black uppercase text-amber-800 mb-1">Rate (₹100 = ৳)</label>
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={modalExchangeRate}
                                      onChange={(e) => handleModalExchangeRateChange(e.target.value)}
                                      placeholder="140"
                                      className="w-full p-2 bg-white rounded-xl border border-amber-200 text-xs font-bold text-amber-950 focus:outline-[#f59e0b]"
                                    />
                                  </div>
                                  <div className="col-span-2">
                                    <label className="block text-[9px] font-black uppercase text-amber-800 mb-1">Gross Purchase (₹ INR)</label>
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={modalInrTotalAmount}
                                      onChange={(e) => handleModalInrTotalChange(e.target.value)}
                                      placeholder="₹0.00"
                                      className="w-full p-2 bg-white rounded-xl border border-amber-200 text-xs font-bold text-amber-950 focus:outline-[#f59e0b]"
                                    />
                                  </div>
                                </div>

                                <div className="grid grid-cols-2 gap-2.5">
                                  <div>
                                    <label className="block text-[9px] font-black uppercase text-emerald-800 mb-1">Paid Deposit (৳ BDT - বাংলা)</label>
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={modalPaidAmount}
                                      onChange={(e) => handleModalBdtPaidChange(e.target.value)}
                                      placeholder="৳0.00"
                                      className="w-full p-2 bg-white rounded-xl border border-emerald-300 text-xs font-bold text-emerald-800 focus:outline-emerald-500"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[9px] font-black uppercase text-emerald-800 mb-1">Converted Deposit (₹ INR)</label>
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={modalInrPaidAmount}
                                      onChange={(e) => handleModalInrPaidChange(e.target.value)}
                                      placeholder="₹0.00"
                                      className="w-full p-2 bg-white rounded-xl border border-emerald-200 text-xs font-bold text-emerald-800 focus:outline-emerald-500"
                                    />
                                  </div>
                                </div>

                                <div className="text-[10px] text-amber-900 font-semibold leading-normal pt-1.5 flex flex-col gap-1.5 bg-white/80 p-3 rounded-xl border border-amber-150">
                                  <div className="grid grid-cols-3 gap-2 text-center">
                                    <div className="bg-amber-50/50 p-1.5 rounded-lg border border-amber-100">
                                      <span className="text-[9px] uppercase font-bold text-gray-500 block">Total in BDT</span>
                                      <span className="font-mono font-black text-amber-950">৳{parseFloat(modalAmount || "0").toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>
                                    <div className="bg-emerald-50/50 p-1.5 rounded-lg border border-emerald-100">
                                      <span className="text-[9px] uppercase font-bold text-gray-500 block">Deposit in INR</span>
                                      <span className="font-mono font-black text-emerald-800">₹{parseFloat(modalInrPaidAmount || "0").toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>
                                    <div className="bg-rose-50/50 p-1.5 rounded-lg border border-rose-100">
                                      <span className="text-[9px] uppercase font-bold text-gray-500 block">Net Due INR</span>
                                      <span className="font-mono font-black text-rose-700">₹{Math.max(0, (parseFloat(modalInrTotalAmount || "0") - parseFloat(modalInrPaidAmount || "0"))).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>
                                  </div>
                                  <span className="text-[9px] text-amber-700 font-mono text-center block pt-0.5">
                                    Conversion Formula: ৳ BDT = (₹ INR × Rate) / 100 • ₹ INR = (৳ BDT × 100) / Rate
                                  </span>
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="grid grid-cols-3 gap-2.5">
                                  <div className="col-span-1">
                                    <label className="block text-[9px] font-black uppercase text-amber-800 mb-1">Exchange Rate (₹100 = ৳)</label>
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={modalExchangeRate}
                                      onChange={(e) => handleModalExchangeRateChange(e.target.value)}
                                      placeholder="140"
                                      className="w-full p-2 bg-white rounded-xl border border-amber-200 text-xs font-bold text-amber-950 focus:outline-[#f59e0b]"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[9px] font-black uppercase text-emerald-800 mb-1">Settlement Paid (₹ INR)</label>
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={modalInrPaidAmount}
                                      onChange={(e) => handleModalInrPaidChange(e.target.value)}
                                      placeholder="₹0.00"
                                      className="w-full p-2 bg-white rounded-xl border border-emerald-300 text-xs font-bold text-emerald-800 focus:outline-emerald-500"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[9px] font-black uppercase text-indigo-800 mb-1">Add Less / Discount (₹ INR)</label>
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={modalInrLessAmount}
                                      onChange={(e) => handleModalInrLessChange(e.target.value)}
                                      placeholder="₹0.00"
                                      className="w-full p-2 bg-white rounded-xl border border-indigo-200 text-xs font-bold text-indigo-900 focus:outline-indigo-500"
                                    />
                                  </div>
                                </div>

                                <div className="text-[10px] text-amber-900 bg-white/80 p-2.5 rounded-xl border border-amber-150 flex items-center justify-between">
                                  <span>Outstanding Supplier Due:</span>
                                  <span className="font-mono font-bold">
                                    ৳{finances.remainingDue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (₹{finances.remainingDueINR.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} INR)
                                  </span>
                                </div>
                              </>
                            )}
                          </div>
                        )}

                        <div className={cn("grid gap-4", activeModal === "payDue" ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2")}>
                          <div>
                            <label className="block text-xs font-semibold text-gray-600 mb-1">Date</label>
                            <input
                              type="date"
                              required
                              value={modalDate}
                              onChange={(e) => setModalDate(e.target.value)}
                              className="w-full p-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 font-medium"
                            />
                          </div>

                          <div>
                            <div className="flex items-center justify-between mb-1">
                              <label className="block text-xs font-semibold text-gray-600">
                                {activeModal === "addPurchase" ? "Total Invoice Amount (৳)" : activeModal === "payDue" ? "Paid Amount (৳ BDT)" : "Amount (৳)"}
                                {activeModal === "payDue" && <span className="text-[10px] text-gray-400 font-normal ml-1">(Optional)</span>}
                              </label>
                              {activeModal === "payDue" && finances.remainingDue > 0 && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setModalAmount(finances.remainingDue.toFixed(2));
                                      setModalLessAmount("");
                                      if (modalSupplier.country === "India") {
                                        const rateFloat = parseFloat(modalExchangeRate) || 140;
                                        setModalInrPaidAmount(((finances.remainingDue * 100) / rateFloat).toFixed(2));
                                        setModalInrLessAmount("");
                                      }
                                    }}
                                    className="text-[10px] font-bold text-emerald-600 hover:text-emerald-800 underline cursor-pointer"
                                  >
                                    Pay Full
                                  </button>
                                </div>
                              )}
                            </div>
                            <input
                              type="number"
                              required={activeModal !== "payDue"}
                              step="any"
                              value={modalAmount}
                              placeholder={activeModal === "payDue" ? "0.00 (or leave 0 for Less only)" : "0.00"}
                              onChange={(e) => {
                                if (modalSupplier.country === "India" && activeModal === "payDue") {
                                  handleModalBdtPaidChange(e.target.value);
                                } else {
                                  setModalAmount(e.target.value);
                                }
                              }}
                              className="w-full p-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-1 focus:ring-emerald-500 font-bold text-emerald-700"
                            />
                          </div>

                          {activeModal === "payDue" && (
                            <div>
                              <div className="flex items-center justify-between mb-1">
                                <label className="block text-xs font-semibold text-gray-600">
                                  Add Less / Discount (৳ ছাড়)
                                </label>
                                {finances.remainingDue > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setModalLessAmount(finances.remainingDue.toFixed(2));
                                      setModalAmount("0");
                                      if (modalSupplier.country === "India") {
                                        const rateFloat = parseFloat(modalExchangeRate) || 140;
                                        setModalInrLessAmount(((finances.remainingDue * 100) / rateFloat).toFixed(2));
                                        setModalInrPaidAmount("0");
                                      }
                                    }}
                                    className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 underline cursor-pointer"
                                  >
                                    Less Full Due
                                  </button>
                                )}
                              </div>
                              <input
                                type="number"
                                step="any"
                                value={modalLessAmount}
                                onChange={(e) => {
                                  if (modalSupplier.country === "India") {
                                    handleModalBdtLessChange(e.target.value);
                                  } else {
                                    setModalLessAmount(e.target.value);
                                  }
                                }}
                                placeholder="0.00 (Single entry Less allowed)"
                                className="w-full p-2.5 rounded-xl border border-indigo-200 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-500 font-bold text-indigo-700 bg-indigo-50/20"
                              />
                            </div>
                          )}
                        </div>

                        {/* Live Due Settlement Calculation Preview for Pay Due */}
                        {activeModal === "payDue" && (
                          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs space-y-2">
                            <div className="flex justify-between text-slate-600">
                              <span>Current Supplier Due:</span>
                              <span className="font-bold font-mono text-red-600">
                                ৳{finances.remainingDue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                {modalSupplier.country === "India" && ` (₹${finances.remainingDueINR.toFixed(2)} INR)`}
                              </span>
                            </div>
                            <div className="flex justify-between text-slate-600">
                              <span>Paid Amount (Cash/Bank Outflow):</span>
                              <span className="font-bold font-mono text-emerald-700">
                                - ৳{(parseFloat(modalAmount) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </div>
                            {(parseFloat(modalLessAmount) || 0) > 0 && (
                              <div className="flex justify-between text-indigo-700 font-medium">
                                <span>Add Less / Discount (ছাড় Deduction):</span>
                                <span className="font-bold font-mono">
                                  - ৳{(parseFloat(modalLessAmount) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                              </div>
                            )}
                            <hr className="border-slate-200" />
                            <div className="flex justify-between text-slate-800 font-bold">
                              <span>Total Due Cleared:</span>
                              <span className="font-mono text-indigo-700">
                                ৳{((parseFloat(modalAmount) || 0) + (parseFloat(modalLessAmount) || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                {(parseFloat(modalAmount) || 0) === 0 && (parseFloat(modalLessAmount) || 0) > 0 && (
                                  <span className="text-[10px] font-sans text-indigo-600 font-normal ml-1.5">(Single Entry Discount / Less)</span>
                                )}
                              </span>
                            </div>
                            <div className="flex justify-between font-black text-slate-900 text-sm">
                              <span>Estimated Remaining Due:</span>
                              <span className={cn("font-mono", (finances.remainingDue - (parseFloat(modalAmount) || 0) - (parseFloat(modalLessAmount) || 0)) <= 0 ? "text-emerald-700" : "text-slate-900")}>
                                ৳{Math.max(0, finances.remainingDue - (parseFloat(modalAmount) || 0) - (parseFloat(modalLessAmount) || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </div>
                          </div>
                        )}

                        {activeModal === "addPurchase" && (
                          <div className="grid grid-cols-2 gap-4">
                            <div>
                              <label className="block text-xs font-semibold text-gray-600 mb-1">Paid Amount</label>
                              <input
                                type="number"
                                required
                                step="any"
                                value={modalPaidAmount}
                                onChange={(e) => setModalPaidAmount(e.target.value)}
                                placeholder="0.00"
                                className="w-full p-2.5 rounded-xl border border-gray-200 text-sm"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-gray-600 mb-1">Outstanding Balance (Due)</label>
                              <input
                                type="text"
                                disabled
                                value={((parseFloat(modalAmount) || 0) - (parseFloat(modalPaidAmount) || 0)).toFixed(2)}
                                className="w-full p-2.5 rounded-xl border bg-gray-50 text-gray-400 text-sm cursor-not-allowed font-bold"
                              />
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-semibold text-gray-600 mb-1">Payment Type</label>
                            <select
                              value={modalPaymentMethod}
                              onChange={(e) => setModalPaymentMethod(e.target.value)}
                              className="w-full p-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 font-semibold text-gray-700"
                            >
                              <option value="Cash">Cash</option>
                              {banks.map(b => (
                                <option key={b.id} value={b.name}>{b.name}</option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-xs font-semibold text-gray-600 mb-1">Reference No</label>
                            <input
                              type="text"
                              required
                              value={modalRefNo}
                              onChange={(e) => setModalRefNo(e.target.value)}
                              className="w-full p-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 font-mono"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-gray-600 mb-1">Payment Note</label>
                          <textarea
                            rows={3}
                            value={modalNotes}
                            onChange={(e) => setModalNotes(e.target.value)}
                            placeholder="Add reference notes about purchase, refund, or supplier bank checks"
                            className="w-full p-2.5 rounded-xl border border-gray-200 text-xs resize-none"
                          />
                        </div>

                        {activeModal === "payDue" && (
                          <ReceiptPhotoUploader
                            photos={modalReceiptPhotos}
                            onChange={setModalReceiptPhotos}
                            compact
                          />
                        )}

                        {activeModal === "addReturn" && (
                          <div className="flex items-start gap-2.5 bg-sky-50 text-sky-850 font-medium text-xs p-3.5 rounded-2xl border border-sky-100 shadow-xs">
                            <input
                              type="checkbox"
                              id="modalAdjustDueCheckbox"
                              checked={true}
                              disabled={true}
                              className="mt-0.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-not-allowed h-4 w-4 opacity-75"
                            />
                            <label htmlFor="modalAdjustDueCheckbox" className="cursor-not-allowed text-slate-700 leading-tight">
                              <strong>Automatically subtracted from due:</strong> This return value is automatically adjusted and subtracted from the supplier's outstanding due balance.
                            </label>
                          </div>
                        )}

                        <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100">
                          <button
                            type="button"
                            onClick={() => setActiveModal(null)}
                            className="bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold py-2 px-5 rounded-lg transition-colors text-sm"
                          >
                            Close
                          </button>
                          <button
                            type="submit"
                            disabled={submittingModal}
                            className="bg-[#00a65a] hover:bg-[#008d4c] text-white font-bold py-2 px-5 rounded-lg transition-colors text-sm flex items-center gap-1.5 shadow-sm"
                          >
                            {submittingModal ? "Saving..." : "Save"} <Check className="w-4 h-4" />
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>
                );
              })()}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Proper Invoice/Receipt Modal */}
      <AnimatePresence>
        {invoiceTransaction && selectedSupplier && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/60 backdrop-blur-xs overflow-y-auto print:absolute print:inset-0 print:bg-white print:p-0">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl shadow-3xl max-w-2xl w-full border border-gray-100 overflow-hidden print:shadow-none print:border-none print:rounded-none"
            >
              {/* Receipt Header Actions */}
              <div className="bg-slate-900 text-white p-4 px-6 flex items-center justify-between print:hidden">
                <div className="flex items-center gap-2">
                  <Receipt className="w-5 h-5 text-blue-400" />
                  <span className="font-bold text-sm tracking-wider uppercase">Official Transaction Voucher</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      window.print();
                    }}
                    className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold py-1.5 px-3 rounded-lg flex items-center gap-1.5 transition-colors shadow-sm"
                  >
                    <Printer className="w-3.5 h-3.5" /> Print Invoice
                  </button>
                  <button
                    onClick={() => setInvoiceTransaction(null)}
                    className="text-gray-400 hover:text-white transition-colors p-1"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Printable Invoice Page Canvas */}
              <div className="p-8 space-y-8 bg-white text-gray-800 print:p-6" id="printable-invoice">
                {/* Brand Header */}
                {(() => {
                  const isIndian = selectedSupplier.country === "India";
                  let exchangeRateVal = 70;
                  let inrTotalVal = 0;
                  let inrPaidVal = 0;
                  let hasExchangeDetails = false;

                  if (isIndian && invoiceTransaction.notes) {
                    const notesStr = invoiceTransaction.notes;
                    const rateMatch = notesStr.match(/(?:Rate|Exchange Rate):\s*₹?100\s*=\s*(?:৳|BDT)?\s*([\d.]+)/i);
                    if (rateMatch) {
                      exchangeRateVal = parseFloat(rateMatch[1]) || 70;
                      hasExchangeDetails = true;
                    }
                    const totalMatch = notesStr.match(/INR Total:\s*₹?\s*([\d.]+)/i);
                    if (totalMatch) {
                      inrTotalVal = parseFloat(totalMatch[1]) || 0;
                      hasExchangeDetails = true;
                    }
                    const paidMatch = notesStr.match(/INR Paid:\s*₹?\s*([\d.]+)/i);
                    if (paidMatch) {
                      inrPaidVal = parseFloat(paidMatch[1]) || 0;
                      hasExchangeDetails = true;
                    }
                  }

                  const cleanNotes = invoiceTransaction.notes 
                    ? invoiceTransaction.notes.replace(/\[Rate:\s*₹?100\s*=.*?\]/, "").trim() 
                    : "";

                  return (
                    <>
                      {/* Top Accent Styling Line */}
                      <div className="h-1.5 w-full bg-slate-900 rounded-full mb-2 print:h-2"></div>

                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center border-b border-slate-200 pb-6 gap-4">
                        <div className="flex items-center gap-4">
                          {companyLogoUrl ? (
                            <img 
                              src={companyLogoUrl} 
                              alt="Logo" 
                              className="w-16 h-16 rounded-2xl object-contain border border-slate-200 p-1.5 shadow-xs bg-white shrink-0" 
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                (e.target as HTMLImageElement).src = "/logo.png";
                              }}
                            />
                          ) : (
                            <img 
                              src="/logo.png" 
                              alt="Logo" 
                              className="w-16 h-16 rounded-2xl object-contain border border-slate-200 p-1.5 shadow-xs bg-white shrink-0" 
                            />
                          )}
                          <div className="text-left">
                            <h1 className="text-2xl font-black tracking-tight text-slate-900 uppercase leading-none">{companyName}</h1>
                            <p className="text-[10px] font-bold text-indigo-600 tracking-widest uppercase mt-2">{companyTagline}</p>
                            <div className="text-xs text-gray-500 space-y-0.5 mt-1.5 font-sans">
                              <p className="font-medium text-slate-600">{companyAddress}</p>
                              <p className="text-[11px] text-gray-400">Phone: {companyPhone} • Email: {companyEmail}</p>
                            </div>
                          </div>
                        </div>

                        <div className="text-right flex flex-col items-end w-full sm:w-auto border-t sm:border-0 border-slate-100 pt-3 sm:pt-0">
                          <div className={cn(
                            "text-[10px] font-extrabold uppercase tracking-widest px-3 py-1 rounded-full inline-block border",
                            invoiceTransaction.type === "purchase" ? "bg-indigo-50 text-indigo-700 border-indigo-200" :
                            invoiceTransaction.type === "return" ? "bg-amber-50 text-amber-700 border-amber-200" :
                            "bg-emerald-50 text-emerald-700 border-emerald-200"
                          )}>
                            {invoiceTransaction.type} voucher
                          </div>
                          <p className="text-sm font-black text-slate-900 mt-2 font-mono">Invoice #{invoiceTransaction.refNo || "N/A"}</p>
                          <p className="text-[10px] text-gray-400 font-bold font-mono mt-0.5">Date: {invoiceTransaction.date}</p>
                        </div>
                      </div>

                      {/* To & From Information */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs text-left">
                        <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200/60 flex flex-col justify-between">
                          <div>
                            <h3 className="text-[9px] uppercase font-bold text-slate-400 tracking-wider flex items-center gap-1.5 mb-2">
                              <Users className="w-3.5 h-3.5 text-indigo-500" />
                              Billed To (Supplier Info)
                            </h3>
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-base font-black text-slate-900">{selectedSupplier.name}</span>
                                <span className="bg-slate-200 text-[9px] font-bold px-2 py-0.5 rounded uppercase tracking-wider text-slate-700">
                                  {selectedSupplier.country}
                                </span>
                              </div>
                              <p className="text-[11px] font-bold text-indigo-600 font-mono">Supplier Code: {selectedSupplier.code}</p>
                              <div className="text-gray-600 space-y-0.5 pt-1.5">
                                {selectedSupplier.mobile && <p>📱 Phone: <span className="font-semibold text-slate-800">{selectedSupplier.mobile}</span></p>}
                                {selectedSupplier.email && <p>✉️ Email: <span className="font-semibold text-slate-800">{selectedSupplier.email}</span></p>}
                              </div>
                            </div>
                          </div>
                          <div className="text-gray-500 italic mt-3 bg-white/70 p-2 rounded-xl border border-slate-100 text-[11px]">
                            📍 {selectedSupplier.address || "No Registered Address"}
                          </div>
                        </div>

                        <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200/60 font-mono flex flex-col justify-between space-y-3">
                          <div>
                            <h3 className="text-[9px] uppercase font-bold text-slate-400 tracking-wider flex items-center gap-1.5 mb-2.5">
                              <CreditCard className="w-3.5 h-3.5 text-indigo-500" />
                              Payment Metadata & Rates
                            </h3>
                            <div className="grid grid-cols-2 gap-y-1.5 text-[11px]">
                              <span className="text-gray-400">Ref Date:</span>
                              <span className="font-bold text-slate-900 text-right">{invoiceTransaction.date}</span>

                              <span className="text-gray-400">Channel:</span>
                              <span className="font-bold text-slate-900 text-right">{invoiceTransaction.paymentMethod || "Cash"}</span>

                              <span className="text-gray-400">Receipt Type:</span>
                              <span className="font-bold text-indigo-600 text-right uppercase">{invoiceTransaction.type}</span>

                              <span className="text-gray-400">Voucher Currency:</span>
                              <span className="font-bold text-slate-900 text-right">
                                {isIndian ? `₹ INR (Rate: ${exchangeRateVal})` : "৳ BDT Direct"}
                              </span>
                            </div>
                          </div>
                          <div className="bg-indigo-500/5 text-[9px] text-slate-500 p-2 rounded-lg border border-indigo-150 text-center uppercase font-black tracking-wide">
                            🛡️ System Secure Transaction Statement
                          </div>
                        </div>
                      </div>

                      {/* Foreign Exchange Rates Detail Box */}
                      {isIndian && hasExchangeDetails && (
                        <div className="p-5 rounded-2xl bg-amber-50/40 border border-amber-200/70 space-y-4 text-left animate-in fade-in duration-300">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2 text-amber-900 font-bold text-xs uppercase tracking-wider">
                              <span className="p-1 px-2 bg-amber-100 rounded-lg text-[10px] font-black border border-amber-300">INR ⇄ BDT</span>
                              Indian Supplier Currency Conversion Details
                            </div>
                            <span className="text-[10px] font-mono font-bold text-amber-700 bg-amber-100/50 p-1 px-2.5 rounded-full border border-amber-200">
                              Exchange Rate: ₹100 = ৳{exchangeRateVal.toFixed(2)}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="bg-white p-3 rounded-xl border border-amber-100 flex flex-col justify-center">
                              <span className="text-[9px] uppercase font-black text-amber-600 tracking-wider">Gross Purchase (INR)</span>
                              <span className="text-lg font-black text-amber-950 font-mono mt-1">₹{inrTotalVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            </div>
                            <div className="bg-white p-3 rounded-xl border border-amber-100 flex flex-col justify-center">
                              <span className="text-[9px] uppercase font-black text-amber-600 tracking-wider">Total Paid Amount (INR)</span>
                              <span className="text-lg font-black text-emerald-700 font-mono mt-1">₹{inrPaidVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            </div>
                            <div className="bg-white p-3 rounded-xl border border-amber-100 flex flex-col justify-center">
                              <span className="text-[9px] uppercase font-black text-amber-600 tracking-wider">Remaining Due (INR)</span>
                              <span className={cn(
                                "text-lg font-black font-mono mt-1",
                                (inrTotalVal - inrPaidVal) > 0 ? "text-rose-600" : "text-gray-500"
                              )}>
                                ₹{(inrTotalVal - inrPaidVal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </div>
                          </div>

                          <p className="text-[9px] text-amber-800 bg-amber-100/25 p-2 rounded-xl text-center font-mono italic">
                            Formula used: BDT Sum = (INR Sum / Rate) * 100
                          </p>
                        </div>
                      )}

                      {/* Transaction breakdown table */}
                      <div>
                        <div className="overflow-hidden rounded-2xl border border-slate-200">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="bg-slate-900 border-b border-slate-800 text-white text-[10px] font-black uppercase tracking-wider">
                                <th className="p-3.5 pl-5">Reference Ref #</th>
                                <th className="p-3.5">Statement or Item Description</th>
                                <th className="p-3.5 text-right">Value (INR)</th>
                                <th className="p-3.5 text-right pr-5">Amount (৳ BDT)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-150 text-xs text-left bg-white">
                              <tr className="hover:bg-slate-50/20 transition-colors">
                                <td className="p-4 pl-5 font-mono font-bold text-slate-800">{invoiceTransaction.refNo}</td>
                                <td className="p-4">
                                  <span className="font-bold text-slate-900 block">
                                    {invoiceTransaction.type === "purchase" && "Supplied Inventory Stocks & Materials Import Purchases"}
                                    {invoiceTransaction.type === "return" && "Stock Credits Return Voucher for Defective Inventories"}
                                    {invoiceTransaction.type === "payment" && (
                                      (invoiceTransaction.totalAmount === 0 && (invoiceTransaction.lessAmount || 0) > 0)
                                        ? "Supplier Due Discount / Less (ছাড় Deduction Entry)"
                                        : "Acknowledge Settlement payout towards Outstanding Supplier Balance"
                                    )}
                                  </span>
                                  <span className="text-[10px] text-slate-400 mt-1 block leading-relaxed">
                                    Approved and verified ledger posting under the general suppliers framework.
                                  </span>
                                </td>
                                <td className="p-4 text-right font-mono">
                                  {isIndian && hasExchangeDetails ? (
                                    <span className="bg-amber-50/80 text-amber-800 border border-amber-100 rounded-lg px-2.5 py-1 text-[11px] font-black inline-block">
                                      ₹{inrTotalVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                  ) : (
                                    <span className="text-gray-400 font-mono italic">N/A</span>
                                  )}
                                </td>
                                <td className="p-4 text-right font-mono font-black text-slate-950 pr-5 text-sm">
                                  {formatCurrency(invoiceTransaction.totalAmount + (invoiceTransaction.lessAmount || 0))}
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Calculations Summary block */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4">
                        {/* Transaction Notes / Comments */}
                        <div className="text-left">
                          {cleanNotes ? (
                            <div className="bg-slate-50/80 p-4 rounded-2xl border border-slate-200/60 text-xs text-slate-650 h-full flex flex-col justify-start">
                              <span className="font-extrabold text-slate-800 block uppercase text-[9px] tracking-wider mb-2 flex items-center gap-1.5 border-b border-slate-200 pb-1.5">
                                📝 Remittance & Remarks Remarks:
                              </span>
                              <p className="italic leading-normal whitespace-pre-line">{cleanNotes}</p>
                            </div>
                          ) : (
                            <div className="bg-slate-50/20 p-4 rounded-2xl border border-dashed border-slate-200 text-xs text-gray-400 h-full flex items-center justify-center italic">
                              No custom remarks recorded on this voucher.
                            </div>
                          )}
                        </div>

                        {/* Totals panel */}
                        <div className="flex justify-end">
                          <div className="w-full sm:w-80 space-y-2.5 text-xs text-left p-4 rounded-2xl bg-slate-50 border border-slate-200">
                            {invoiceTransaction.type === "payment" ? (
                              <>
                                <div className="flex justify-between font-medium text-slate-500 border-b border-slate-150 pb-2">
                                  <span>Cash/Bank Paid:</span>
                                  <span className="font-mono text-emerald-600 font-bold">{formatCurrency(invoiceTransaction.totalAmount || 0)}</span>
                                </div>
                                {(invoiceTransaction.lessAmount || 0) > 0 && (
                                  <div className="flex justify-between font-medium text-indigo-700 border-b border-slate-150 pb-2">
                                    <span>Less / Discount (ছাড়):</span>
                                    <span className="font-mono font-bold">{formatCurrency(invoiceTransaction.lessAmount || 0)}</span>
                                  </div>
                                )}
                                <div className="flex justify-between text-base font-black text-slate-900 pt-2.5 border-t-2 border-dashed border-slate-300">
                                  <span>Net Total Cleared (BDT):</span>
                                  <span className="font-mono text-indigo-650 text-base">{formatCurrency((invoiceTransaction.totalAmount || 0) + (invoiceTransaction.lessAmount || 0))}</span>
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="flex justify-between font-medium text-slate-500 border-b border-slate-150 pb-2">
                                  <span>Gross Invoice Subtotal:</span>
                                  <span className="font-mono text-slate-800 font-bold">{formatCurrency(invoiceTransaction.totalAmount)}</span>
                                </div>
                                
                                {invoiceTransaction.paidAmount !== undefined && (
                                  <div className="flex justify-between font-medium text-slate-500 border-b border-slate-150 pb-2">
                                    <span>Paid Amount:</span>
                                    <span className="font-mono text-emerald-600 font-black">{formatCurrency(invoiceTransaction.paidAmount)}</span>
                                  </div>
                                )}

                                {invoiceTransaction.dueAmount !== undefined && (
                                  <div className="flex justify-between font-medium text-slate-500 border-b border-slate-150 pb-2">
                                    <span>Adjustment Due:</span>
                                    <span className="font-mono text-rose-600 font-black">
                                      {formatCurrency(invoiceTransaction.dueAmount)}
                                    </span>
                                  </div>
                                )}

                                <div className="flex justify-between text-base font-black text-slate-900 pt-2.5 border-t-2 border-dashed border-slate-300">
                                  <span>Net Total (BDT):</span>
                                  <span className="font-mono text-indigo-650 text-base">{formatCurrency(invoiceTransaction.totalAmount)}</span>
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Attached Payment Deposit Slips inside Official Voucher */}
                      {invoiceTransaction.type === "payment" && (invoiceTransaction.receiptPhotos?.length || 0) > 0 && (
                        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3 text-left">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Camera className="w-4 h-4 text-emerald-700" />
                              <span className="text-xs font-black text-emerald-950 uppercase tracking-wider">
                                Attached Deposit / Payment Slips ({invoiceTransaction.receiptPhotos?.length})
                              </span>
                              {invoiceTransaction.slipVerified && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                  <CheckCircle2 className="w-3 h-3" /> Verified Accurate
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const targetTx = invoiceTransaction;
                                setInvoiceTransaction(null);
                                setSlipModalPayment(targetTx);
                              }}
                              className="print:hidden text-[11px] font-bold text-emerald-700 hover:text-emerald-900 underline cursor-pointer"
                            >
                              Zoom & Verify Slips
                            </button>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                            {invoiceTransaction.receiptPhotos?.map((src, idx) => (
                              <button
                                key={`${idx}-${src.slice(-16)}`}
                                type="button"
                                onClick={() => {
                                  const targetTx = invoiceTransaction;
                                  setInvoiceTransaction(null);
                                  setSlipModalPayment(targetTx);
                                }}
                                className="group relative rounded-xl overflow-hidden border border-emerald-200 bg-white aspect-[4/3] cursor-pointer"
                              >
                                <img
                                  src={src}
                                  alt={`Payment Slip #${idx + 1}`}
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                />
                                <span className="absolute bottom-1 left-1 rounded bg-slate-900/75 px-1.5 py-0.5 text-[9px] font-bold text-white">
                                  Slip #{idx + 1}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Signatures footer */}
                      <div className="grid grid-cols-2 gap-8 pt-12 border-t border-dashed border-slate-200 text-center">
                        <div>
                          <div className="mx-auto w-36 border-b border-slate-300 h-12 flex items-end justify-center">
                            <span className="text-[9px] italic text-slate-400 font-mono pb-1">Authorized Representative</span>
                          </div>
                          <p className="text-[9px] text-slate-500 uppercase tracking-widest font-black mt-2.5">Authority Stamp & Signature</p>
                        </div>
                        <div>
                          <div className="mx-auto w-36 border-b border-slate-300 h-12 flex items-end justify-center">
                            <span className="text-[9px] italic text-slate-400 font-mono pb-1">Date Received</span>
                          </div>
                          <p className="text-[9px] text-slate-500 uppercase tracking-widest font-black mt-2.5">Supplier Acknowledgment</p>
                        </div>
                      </div>

                      {/* Declaration Stamp Footer */}
                      <div className="text-center text-[10px] text-slate-400 border-t border-slate-100 pt-6 mt-4 space-y-1">
                        <p className="font-black text-slate-600">Dhaka Ledger Enterprise System • Official Supplier Invoice</p>
                        <p>Document generated on {new Date().toLocaleDateString('en-GB')} from secure backend services.</p>
                        <p className="text-[9px] text-slate-350">Registered Corporate Address: {companyAddress} • Email: {companyEmail}</p>
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* Leave and back action */}
              <div className="bg-slate-50 px-6 py-4 flex justify-end gap-3 border-t border-gray-100 print:hidden">
                <button
                  type="button"
                  onClick={() => setInvoiceTransaction(null)}
                  className="bg-slate-900 hover:bg-slate-800 text-white font-bold py-2 px-5 rounded-xl transition-colors text-xs flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Leave Voucher View
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {/* Custom Supplier Delete Modal */}
        {supplierToDelete && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-[32px] max-w-md w-full p-8 shadow-2xl border border-gray-100 animate-in zoom-in-95 duration-200">
              <div className="w-12 h-12 bg-red-50 rounded-2xl flex items-center justify-center text-red-600 mb-6">
                <Trash2 className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">Delete Supplier?</h3>
              <p className="text-sm text-gray-500 mb-6">
                Are you sure you want to delete this supplier? This action cannot be undone.
              </p>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setSupplierToDelete(null)}
                  className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmDeleteSupplier}
                  className="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition-all shadow-lg active:scale-95"
                >
                  Yes, Delete
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Custom Transaction Delete Modal */}
        {txToDelete && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-[32px] max-w-md w-full p-8 shadow-2xl border border-gray-100 animate-in zoom-in-95 duration-200">
              <div className="w-12 h-12 bg-red-50 rounded-2xl flex items-center justify-center text-red-600 mb-6">
                <Trash2 className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">Delete Transaction Record?</h3>
              <p className="text-sm text-gray-500 mb-6">
                Are you sure you want to delete this transaction record? This will automatically revert and correct outstanding supplier dues, purchase totals, and associated bank balances.
              </p>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setTxToDelete(null)}
                  className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmDeleteTransaction}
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
      {slipModalPayment && (
        <SupplierPaymentSlipModal
          payment={
            transactions.find((t) => t.id === slipModalPayment.id) ||
            slipModalPayment
          }
          supplier={
            suppliers.find((s) => s.id === slipModalPayment.supplierId) ||
            selectedSupplier
          }
          currentUser={user}
          onClose={() => setSlipModalPayment(null)}
          onUpdated={(updated) => setSlipModalPayment(updated)}
        />
      )}
    </div>
  );
}
