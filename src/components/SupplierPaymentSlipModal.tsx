import React, { useEffect, useState } from "react";
import { User } from "firebase/auth";
import { doc } from "firebase/firestore";
import { db, OperationType, handleFirestoreError, updateDoc } from "@/src/lib/firebase";
import { Supplier, SupplierTransaction } from "@/src/types";
import { cn, formatCurrency } from "@/src/lib/utils";
import ReceiptPhotoUploader from "@/src/components/ReceiptPhotoUploader";
import {
  X,
  CheckCircle2,
  ShieldCheck,
  ZoomIn,
  ZoomOut,
  RotateCw,
  Download,
  ChevronLeft,
  ChevronRight,
  Camera,
  FileText,
  Wallet,
  Calendar,
  Hash,
  Landmark,
  AlertTriangle,
  Save,
  Loader2,
} from "lucide-react";

interface SupplierPaymentSlipModalProps {
  payment: SupplierTransaction;
  supplier?: Supplier | null;
  currentUser?: User | null;
  onClose: () => void;
  onUpdated?: (updated: SupplierTransaction) => void;
}

export default function SupplierPaymentSlipModal({
  payment,
  supplier,
  currentUser,
  onClose,
  onUpdated,
}: SupplierPaymentSlipModalProps) {
  const [photos, setPhotos] = useState<string[]>(payment.receiptPhotos || []);
  const [activeIndex, setActiveIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [isEditingPhotos, setIsEditingPhotos] = useState(false);
  const [draftPhotos, setDraftPhotos] = useState<string[]>(payment.receiptPhotos || []);
  const [savingPhotos, setSavingPhotos] = useState(false);
  const [togglingVerify, setTogglingVerify] = useState(false);
  const [slipVerified, setSlipVerified] = useState<boolean>(Boolean(payment.slipVerified));
  const [slipVerifiedAt, setSlipVerifiedAt] = useState<string | undefined>(payment.slipVerifiedAt);
  const [slipVerifiedBy, setSlipVerifiedBy] = useState<string | undefined>(payment.slipVerifiedBy);

  useEffect(() => {
    const nextPhotos = payment.receiptPhotos || [];
    setPhotos(nextPhotos);
    setDraftPhotos(nextPhotos);
    setActiveIndex(0);
    setZoom(1);
    setRotation(0);
    setIsEditingPhotos(false);
    setSlipVerified(Boolean(payment.slipVerified));
    setSlipVerifiedAt(payment.slipVerifiedAt);
    setSlipVerifiedBy(payment.slipVerifiedBy);
  }, [payment.id, payment.receiptPhotos, payment.slipVerified, payment.slipVerifiedAt, payment.slipVerifiedBy]);

  const paidAmt = payment.totalAmount || 0;
  const lessAmt = payment.lessAmount || 0;
  const totalCleared = paidAmt + lessAmt;
  const currentPhoto = photos[activeIndex];

  const handleToggleVerify = async () => {
    if (!payment.id) return;
    setTogglingVerify(true);
    const nextVerified = !slipVerified;
    const nowIso = new Date().toISOString();
    const verifier =
      currentUser?.displayName ||
      currentUser?.email?.split("@")[0] ||
      "Admin";

    try {
      const payload: Partial<SupplierTransaction> = nextVerified
        ? {
            slipVerified: true,
            slipVerifiedAt: nowIso,
            slipVerifiedBy: verifier,
          }
        : {
            slipVerified: false,
            slipVerifiedAt: "",
            slipVerifiedBy: "",
          };

      await updateDoc(doc(db, "supplierTransactions", payment.id), payload);
      setSlipVerified(nextVerified);
      setSlipVerifiedAt(nextVerified ? nowIso : undefined);
      setSlipVerifiedBy(nextVerified ? verifier : undefined);

      if (onUpdated) {
        onUpdated({
          ...payment,
          ...payload,
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, "supplierTransactions");
    } finally {
      setTogglingVerify(false);
    }
  };

  const handleSavePhotos = async () => {
    if (!payment.id) return;
    setSavingPhotos(true);
    try {
      await updateDoc(doc(db, "supplierTransactions", payment.id), {
        receiptPhotos: draftPhotos,
      });
      setPhotos(draftPhotos);
      setActiveIndex(0);
      setZoom(1);
      setRotation(0);
      setIsEditingPhotos(false);
      if (onUpdated) {
        onUpdated({
          ...payment,
          receiptPhotos: draftPhotos,
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, "supplierTransactions");
    } finally {
      setSavingPhotos(false);
    }
  };

  const handleDownloadCurrent = () => {
    if (!currentPhoto) return;
    const link = document.createElement("a");
    link.href = currentPhoto;
    link.download = `${payment.refNo || "supplier-payment"}-slip-${activeIndex + 1}.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-xs overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl shadow-2xl max-w-5xl w-full border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col"
      >
        {/* Top Bar */}
        <div className="bg-slate-900 text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-black text-base tracking-tight truncate">
                  {supplier?.name || "Supplier"}
                  {supplier?.code ? ` (${supplier.code})` : ""}
                </h3>
                {slipVerified ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 border border-emerald-400/40 px-2 py-0.5 text-[11px] font-bold text-emerald-200">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    স্লিপ মিলিয়ে যাচাইকৃত
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 border border-amber-400/40 px-2 py-0.5 text-[11px] font-bold text-amber-200">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    যাচাই বাকি
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300 font-mono mt-0.5">
                Ref: {payment.refNo} • Date: {payment.date}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body: Side-by-Side Payment Ledger Details & Receipt Slips */}
        <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 overflow-y-auto">
          {/* Left Side: Recorded Payment Summary */}
          <div className="lg:col-span-5 p-5 sm:p-6 bg-slate-50 border-b lg:border-b-0 lg:border-r border-slate-200 space-y-5">
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-2">
                সফটওয়্যারে এন্ট্রিকৃত পেমেন্ট তথ্য (Recorded Entry)
              </span>

              <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3 shadow-2xs">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div>
                    <span className="text-xs font-semibold text-slate-500 block">Paid Amount (প্রকৃত জমা টাকা)</span>
                    <span className="text-2xl font-black font-mono text-emerald-700">
                      {formatCurrency(paidAmt)}
                    </span>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600">
                    <Wallet className="w-5 h-5" />
                  </div>
                </div>

                {lessAmt > 0 && (
                  <div className="flex items-center justify-between text-xs py-1">
                    <span className="font-semibold text-indigo-700">Add Less / Discount (ছাড়):</span>
                    <span className="font-bold font-mono text-indigo-700">{formatCurrency(lessAmt)}</span>
                  </div>
                )}

                <div className="flex items-center justify-between text-sm pt-1 border-t border-dashed border-slate-200">
                  <span className="font-bold text-slate-700">Total Due Cleared (মোট কর্তন):</span>
                  <span className="font-black font-mono text-slate-950">{formatCurrency(totalCleared)}</span>
                </div>
              </div>
            </div>

            {/* Metadata grid */}
            <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 flex items-center gap-1.5 font-medium">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" /> Payment Date
                </span>
                <span className="font-bold text-slate-900 font-mono">{payment.date}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 flex items-center gap-1.5 font-medium">
                  <Hash className="w-3.5 h-3.5 text-slate-400" /> Voucher / Ref No
                </span>
                <span className="font-bold text-slate-900 font-mono">{payment.refNo}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 flex items-center gap-1.5 font-medium">
                  <Landmark className="w-3.5 h-3.5 text-slate-400" /> Payment Channel
                </span>
                <span className="font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                  {payment.paymentMethod || "Cash"}
                </span>
              </div>
            </div>

            {/* Notes */}
            <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-1.5">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block">
                Notes / Remarks (মন্তব্য)
              </span>
              <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                {payment.notes?.trim() || "কোনো মন্তব্য লেখা হয়নি।"}
              </p>
            </div>

            {/* Slip Verification Control */}
            <div
              className={cn(
                "rounded-2xl border p-4 space-y-3 transition-colors",
                slipVerified
                  ? "bg-emerald-50 border-emerald-200"
                  : "bg-amber-50/70 border-amber-200"
              )}
            >
              <div className="flex items-start gap-2.5">
                <ShieldCheck
                  className={cn(
                    "w-5 h-5 shrink-0 mt-0.5",
                    slipVerified ? "text-emerald-600" : "text-amber-600"
                  )}
                />
                <div className="text-xs space-y-1">
                  <p className="font-extrabold text-slate-900">
                    স্লিপের সাথে টাকার হিসাব যাচাই (Accuracy Check)
                  </p>
                  <p className="text-slate-600 leading-relaxed">
                    {slipVerified
                      ? `স্লিপের সাথে মিলিয়ে পেমেন্টটি সঠিক হিসেবে নিশ্চিত করা হয়েছে।`
                      : `ডান পাশের রিসিট স্লিপের টাকার সাথে উপরের ${formatCurrency(paidAmt)} এন্ট্রি মিলিয়ে দেখুন এবং সঠিক হলে কনফার্ম করুন।`}
                  </p>
                  {slipVerified && (slipVerifiedBy || slipVerifiedAt) && (
                    <p className="text-[11px] font-semibold text-emerald-800 pt-1">
                      Verified by {slipVerifiedBy || "Admin"}
                      {slipVerifiedAt
                        ? ` • ${new Date(slipVerifiedAt).toLocaleString("en-GB", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}`
                        : ""}
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                disabled={togglingVerify}
                onClick={handleToggleVerify}
                className={cn(
                  "w-full py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60",
                  slipVerified
                    ? "bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100"
                    : "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
                )}
              >
                {togglingVerify ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>
                  {slipVerified
                    ? "যাচাই বাতিল করুন (Unverify)"
                    : "স্লিপের সাথে মিলিয়ে সঠিক পেলাম (Mark Verified)"}
                </span>
              </button>
            </div>
          </div>

          {/* Right Side: Receipt Slip Image Inspector & Uploader */}
          <div className="lg:col-span-7 p-5 sm:p-6 flex flex-col gap-4 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-black text-slate-900">
                  জমা রিসিট / স্লিপ ছবি ({photos.length} টি)
                </h4>
                <p className="text-[11px] text-slate-500">
                  বড় করে দেখতে Zoom ব্যবহার করুন অথবা নতুন স্লিপ যুক্ত করুন।
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDraftPhotos(photos);
                  setIsEditingPhotos(!isEditingPhotos);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-800 transition-colors cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5 text-emerald-600" />
                <span>{isEditingPhotos ? "ভিউয়ে ফিরে যান" : photos.length > 0 ? "আরও স্লিপ যোগ / এডিট" : "স্লিপ ছবি যোগ করুন"}</span>
              </button>
            </div>

            {isEditingPhotos ? (
              <div className="space-y-4">
                <ReceiptPhotoUploader photos={draftPhotos} onChange={setDraftPhotos} />
                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDraftPhotos(photos);
                      setIsEditingPhotos(false);
                    }}
                    className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={savingPhotos}
                    onClick={handleSavePhotos}
                    className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
                  >
                    {savingPhotos ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    <span>Save Slip Photos</span>
                  </button>
                </div>
              </div>
            ) : photos.length === 0 ? (
              <div className="flex-1 min-h-[280px] rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/70 flex flex-col items-center justify-center text-center p-6 space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-slate-400 shadow-2xs">
                  <Camera className="w-7 h-7" />
                </div>
                <div className="space-y-1 max-w-xs">
                  <p className="text-sm font-bold text-slate-800">কোনো জমা রিসিট স্লিপ যুক্ত করা হয়নি</p>
                  <p className="text-xs text-slate-500">
                    পেমেন্টের রিসিট বা ব্যাংক স্লিপ পরেও ছবি তুলে এখানে সংযুক্ত করতে পারবেন।
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDraftPhotos(photos);
                    setIsEditingPhotos(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-xs font-bold shadow-sm cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>এখনই রিসিট ছবি যোগ করুন</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3 flex-1 flex flex-col">
                {/* Viewer toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-100 px-3 py-2">
                  <span className="text-xs font-bold text-slate-700">
                    স্লিপ #{activeIndex + 1} / {photos.length}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                      disabled={zoom <= 1}
                      title="Zoom Out"
                      className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono font-bold text-slate-700 min-w-[42px] text-center">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
                      disabled={zoom >= 3}
                      title="Zoom In"
                      className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRotation((r) => (r + 90) % 360)}
                      title="Rotate 90°"
                      className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadCurrent}
                      title="Download Slip Image"
                      className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Main Image Viewport */}
                <div className="relative flex-1 min-h-[300px] max-h-[430px] overflow-auto rounded-2xl border border-slate-200 bg-slate-950/95 flex items-center justify-center p-4">
                  <img
                    src={currentPhoto}
                    alt={`Payment Slip #${activeIndex + 1}`}
                    style={{
                      transform: `scale(${zoom}) rotate(${rotation}deg)`,
                      transformOrigin: "center center",
                    }}
                    className="max-h-[390px] w-auto object-contain rounded-lg transition-transform duration-200"
                  />

                  {photos.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveIndex((prev) => (prev - 1 + photos.length) % photos.length);
                          setZoom(1);
                          setRotation(0);
                        }}
                        className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-white/90 hover:bg-white p-2 text-slate-900 shadow-lg cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveIndex((prev) => (prev + 1) % photos.length);
                          setZoom(1);
                          setRotation(0);
                        }}
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-white/90 hover:bg-white p-2 text-slate-900 shadow-lg cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>

                {/* Thumbnail Strip */}
                {photos.length > 1 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {photos.map((src, idx) => (
                      <button
                        key={`${idx}-${src.slice(-16)}`}
                        type="button"
                        onClick={() => {
                          setActiveIndex(idx);
                          setZoom(1);
                          setRotation(0);
                        }}
                        className={cn(
                          "relative w-16 h-16 rounded-xl overflow-hidden border-2 shrink-0 transition-all cursor-pointer",
                          idx === activeIndex
                            ? "border-emerald-600 ring-2 ring-emerald-200"
                            : "border-slate-200 opacity-75 hover:opacity-100"
                        )}
                      >
                        <img src={src} alt={`Slip ${idx + 1}`} className="w-full h-full object-cover" />
                        <span className="absolute bottom-0.5 right-0.5 rounded bg-slate-900/75 px-1 text-[9px] font-bold text-white">
                          #{idx + 1}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
