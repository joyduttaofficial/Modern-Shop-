import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  ImagePlus,
  FileText,
  X,
  ZoomIn,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  Trash2,
} from "lucide-react";
import { cn, compressReceiptImages } from "@/src/lib/utils";

// Leave generous headroom below Firestore's 1 MiB (1,048,576 byte) document limit
export const MAX_PURCHASE_ATTACHMENT_BYTES = 780 * 1024;
const MAX_PHOTOS = 4;

export function dataUrlToBlobUrl(dataUrl: string): string | null {
  try {
    if (!dataUrl || !dataUrl.includes(",")) return null;
    const [header, base64] = dataUrl.split(",");
    const mimeMatch = header.match(/data:([^;]+);base64/i);
    const mime = mimeMatch ? mimeMatch[1] : "application/pdf";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mime });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface PurchaseAttachmentUploaderProps {
  photos: string[];
  pdfDataUrl: string;
  pdfName: string;
  onChange: (next: { photos: string[]; pdfDataUrl: string; pdfName: string }) => void;
  disabled?: boolean;
  compact?: boolean;
}

export default function PurchaseAttachmentUploader({
  photos,
  pdfDataUrl,
  pdfName,
  onChange,
  disabled = false,
  compact = false,
}: PurchaseAttachmentUploaderProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  const [processing, setProcessing] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [previewPhotoSrc, setPreviewPhotoSrc] = useState<string | null>(null);
  const [showPdfPreview, setShowPdfPreview] = useState(false);

  const photosBytes = useMemo(
    () => photos.reduce((sum, p) => sum + (p?.length || 0), 0),
    [photos]
  );
  const pdfBytes = pdfDataUrl ? pdfDataUrl.length : 0;
  const totalBytes = photosBytes + pdfBytes;

  const pdfBlobUrl = useMemo(() => {
    if (!pdfDataUrl) return null;
    return dataUrlToBlobUrl(pdfDataUrl);
  }, [pdfDataUrl]);

  useEffect(() => {
    return () => {
      if (pdfBlobUrl) {
        URL.revokeObjectURL(pdfBlobUrl);
      }
    };
  }, [pdfBlobUrl]);

  const handlePhotoFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files: File[] = Array.from(fileList);
    e.target.value = "";

    const remainingByteBudget = Math.max(0, MAX_PURCHASE_ATTACHMENT_BYTES - pdfBytes);
    if (remainingByteBudget < 40 * 1024) {
      setStatusError(
        "Attached PDF already uses most of the storage budget. Remove or use a smaller PDF before adding photos."
      );
      return;
    }

    setProcessing(true);
    setStatusError(null);
    try {
      const { photos: updated, addedCount, skippedReason } = await compressReceiptImages(
        files,
        photos,
        MAX_PHOTOS,
        remainingByteBudget
      );
      if (addedCount > 0) {
        onChange({
          photos: updated,
          pdfDataUrl,
          pdfName,
        });
      }
      if (skippedReason) {
        setStatusError(skippedReason);
      }
    } catch (err) {
      console.error("Failed to compress purchase invoice photos:", err);
      setStatusError("Could not process selected photo(s). Please try another image.");
    } finally {
      setProcessing(false);
    }
  };

  const handlePdfSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const isPdf =
      file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      setStatusError("Please select a valid PDF file (.pdf).");
      return;
    }

    const remainingByteBudget = Math.max(0, MAX_PURCHASE_ATTACHMENT_BYTES - photosBytes);
    // Base64 expands raw bytes by ~4/3; check raw file size first for immediate feedback
    const maxRawBytes = Math.floor(remainingByteBudget * 0.74);
    if (file.size > maxRawBytes) {
      setStatusError(
        `PDF is too large (${formatBytesCompact(file.size)}). Max PDF size with current attachments is ~${formatBytesCompact(maxRawBytes)} so it saves safely to database.`
      );
      return;
    }

    setProcessing(true);
    setStatusError(null);
    const reader = new FileReader();
    reader.onerror = () => {
      setProcessing(false);
      setStatusError("Failed to read PDF file. Please try again.");
    };
    reader.onloadend = () => {
      setProcessing(false);
      const result = typeof reader.result === "string" ? reader.result : "";
      if (!result || !result.startsWith("data:")) {
        setStatusError("Could not encode PDF file.");
        return;
      }
      if (photosBytes + result.length > MAX_PURCHASE_ATTACHMENT_BYTES) {
        setStatusError(
          `Encoded PDF exceeds save limit (${formatBytesCompact(MAX_PURCHASE_ATTACHMENT_BYTES)} total). Please choose a smaller PDF.`
        );
        return;
      }
      onChange({
        photos,
        pdfDataUrl: result,
        pdfName: file.name || "invoice.pdf",
      });
    };
    reader.readAsDataURL(file);
  };

  const handleRemovePhoto = (index: number) => {
    setStatusError(null);
    onChange({
      photos: photos.filter((_, i) => i !== index),
      pdfDataUrl,
      pdfName,
    });
  };

  const handleRemovePdf = () => {
    setStatusError(null);
    setShowPdfPreview(false);
    onChange({
      photos,
      pdfDataUrl: "",
      pdfName: "",
    });
  };

  const remainingPhotoSlots = Math.max(0, MAX_PHOTOS - photos.length);

  return (
    <div
      className={cn(
        "rounded-2xl border border-slate-200 bg-slate-50/70",
        compact ? "p-3 space-y-2.5" : "p-3.5 space-y-3"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="block text-xs font-bold text-slate-800">
            Invoice Photo &amp; PDF (Optional)
          </span>
          <span className="text-[11px] text-slate-500">
            Attach photo(s) or PDF invoice — auto-optimized for reliable saving
          </span>
        </div>
        {(photos.length > 0 || pdfDataUrl) && (
          <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
            {formatBytesCompact(totalBytes)} / {formatBytesCompact(MAX_PURCHASE_ATTACHMENT_BYTES)}
          </span>
        )}
      </div>

      {/* Hidden File Inputs */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        disabled={disabled || processing || remainingPhotoSlots === 0}
        onChange={handlePhotoFilesSelected}
        className="hidden"
      />
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        multiple
        disabled={disabled || processing || remainingPhotoSlots === 0}
        onChange={handlePhotoFilesSelected}
        className="hidden"
      />
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        disabled={disabled || processing}
        onChange={handlePdfSelected}
        className="hidden"
      />

      {/* Upload Action Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <button
          type="button"
          disabled={disabled || processing || remainingPhotoSlots === 0}
          onClick={() => cameraInputRef.current?.click()}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-sky-300 bg-white hover:bg-sky-50 text-sky-800 font-bold text-xs py-2 px-2.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {processing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
          ) : (
            <Camera className="w-3.5 h-3.5 text-sky-600" />
          )}
          <span>Camera Photo</span>
        </button>

        <button
          type="button"
          disabled={disabled || processing || remainingPhotoSlots === 0}
          onClick={() => photoInputRef.current?.click()}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs py-2 px-2.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {processing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
          ) : (
            <ImagePlus className="w-3.5 h-3.5 text-indigo-600" />
          )}
          <span>
            Add Photo ({photos.length}/{MAX_PHOTOS})
          </span>
        </button>

        <button
          type="button"
          disabled={disabled || processing}
          onClick={() => pdfInputRef.current?.click()}
          className={cn(
            "flex items-center justify-center gap-1.5 rounded-xl border font-bold text-xs py-2 px-2.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
            pdfDataUrl
              ? "border-rose-300 bg-rose-50/70 hover:bg-rose-100/70 text-rose-800"
              : "border-rose-200 bg-white hover:bg-rose-50 text-rose-700"
          )}
        >
          {processing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-600" />
          ) : (
            <FileText className="w-3.5 h-3.5 text-rose-600" />
          )}
          <span>{pdfDataUrl ? "Replace PDF" : "Upload PDF"}</span>
        </button>
      </div>

      {statusError && (
        <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-semibold text-amber-800">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
          <span>{statusError}</span>
        </div>
      )}

      {/* Photo Thumbnails */}
      {photos.length > 0 && (
        <div className="grid grid-cols-4 gap-2 pt-0.5">
          {photos.map((src, idx) => (
            <div
              key={`${idx}-${src.slice(-16)}`}
              className="group relative aspect-square rounded-xl overflow-hidden border border-slate-200 bg-white shadow-2xs"
            >
              <img
                src={src}
                alt={`Invoice Photo #${idx + 1}`}
                onClick={() => setPreviewPhotoSrc(src)}
                className="w-full h-full object-cover cursor-zoom-in transition-transform group-hover:scale-105"
              />
              <button
                type="button"
                onClick={() => setPreviewPhotoSrc(src)}
                title="Zoom Photo"
                className="absolute bottom-1 right-1 rounded bg-white/90 p-1 text-slate-700 opacity-0 group-hover:opacity-100 transition-opacity shadow-xs cursor-pointer"
              >
                <ZoomIn className="w-3 h-3" />
              </button>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => handleRemovePhoto(idx)}
                  title="Remove Photo"
                  className="absolute top-1 right-1 rounded-full bg-red-600 hover:bg-red-700 text-white p-0.5 shadow-sm cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Attached PDF Card */}
      {pdfDataUrl && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-white px-3 py-2 shadow-2xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4 text-rose-600" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-800 truncate">
                {pdfName || "invoice.pdf"}
              </p>
              <p className="text-[10px] font-semibold text-slate-400">
                PDF Attached • {formatBytesCompact(Math.floor(pdfBytes * 0.75))}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {pdfBlobUrl && (
              <>
                <button
                  type="button"
                  onClick={() => setShowPdfPreview(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-100 hover:bg-slate-200 px-2 py-1 text-[11px] font-bold text-slate-700 cursor-pointer"
                  title="Preview PDF"
                >
                  <Eye className="w-3 h-3" /> Preview
                </button>
                <a
                  href={pdfBlobUrl}
                  download={pdfName || "invoice.pdf"}
                  className="inline-flex items-center gap-1 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 px-2 py-1 text-[11px] font-bold text-sky-700"
                  title="Download PDF"
                >
                  <Download className="w-3 h-3" />
                </a>
              </>
            )}
            {!disabled && (
              <button
                type="button"
                onClick={handleRemovePdf}
                className="inline-flex items-center rounded-lg bg-red-50 hover:bg-red-100 p-1.5 text-red-600 cursor-pointer"
                title="Remove PDF"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Photo Lightbox */}
      {previewPhotoSrc && (
        <div
          onClick={() => setPreviewPhotoSrc(null)}
          className="fixed inset-0 z-[70] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full bg-white rounded-2xl p-3 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setPreviewPhotoSrc(null)}
              className="absolute -top-3 -right-3 rounded-full bg-slate-900 text-white p-1.5 shadow-lg hover:bg-red-600 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={previewPhotoSrc}
              alt="Invoice Preview"
              className="w-full max-h-[78vh] object-contain rounded-xl bg-slate-50"
            />
          </div>
        </div>
      )}

      {/* PDF Inline Preview Modal */}
      {showPdfPreview && pdfBlobUrl && (
        <div
          onClick={() => setShowPdfPreview(false)}
          className="fixed inset-0 z-[70] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl w-full h-[85vh] bg-white rounded-2xl overflow-hidden shadow-2xl flex flex-col"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="text-xs font-bold text-slate-800 truncate">
                  {pdfName || "Invoice PDF"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={pdfBlobUrl}
                  download={pdfName || "invoice.pdf"}
                  className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white px-3 py-1.5 text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5" /> Download
                </a>
                <button
                  type="button"
                  onClick={() => setShowPdfPreview(false)}
                  className="rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 p-1.5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <iframe
              src={pdfBlobUrl}
              title={pdfName || "Invoice PDF Preview"}
              className="w-full flex-1 bg-slate-100"
            />
          </div>
        </div>
      )}
    </div>
  );
}
