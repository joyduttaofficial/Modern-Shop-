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
  ChevronLeft,
  ChevronRight,
  Sparkles,
} from "lucide-react";
import { cn, compressHdPurchaseImages } from "@/src/lib/utils";
import type { PurchasePdfAttachment } from "@/src/types";

export const MAX_HD_PHOTOS = 20; // Supports 10+ HD photos (up to 20 per purchase)
export const MAX_PDF_FILES = 10; // Supports 5+ PDFs (up to 10 per purchase)
export const MAX_SINGLE_PDF_RAW_BYTES = 6 * 1024 * 1024; // 6 MB per PDF (chunked automatically)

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

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      if (!result || !result.startsWith("data:")) {
        reject(new Error(`Invalid file encoding for ${file.name}`));
        return;
      }
      resolve(result);
    };
    reader.readAsDataURL(file);
  });
}

interface PurchaseAttachmentUploaderProps {
  photos: string[];
  pdfs: PurchasePdfAttachment[];
  onChange: (next: { photos: string[]; pdfs: PurchasePdfAttachment[] }) => void;
  disabled?: boolean;
  compact?: boolean;
  loadingAttachments?: boolean;
}

export default function PurchaseAttachmentUploader({
  photos,
  pdfs,
  onChange,
  disabled = false,
  compact = false,
  loadingAttachments = false,
}: PurchaseAttachmentUploaderProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  const [processingLabel, setProcessingLabel] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [previewPhotoIdx, setPreviewPhotoIdx] = useState<number | null>(null);
  const [previewPdfItem, setPreviewPdfItem] = useState<PurchasePdfAttachment | null>(null);

  const pdfBlobUrls = useMemo(() => {
    const map = new Map<string, string>();
    pdfs.forEach((pdf) => {
      const url = dataUrlToBlobUrl(pdf.dataUrl);
      if (url) map.set(pdf.id, url);
    });
    return map;
  }, [pdfs]);

  useEffect(() => {
    return () => {
      pdfBlobUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [pdfBlobUrls]);

  const totalRawBytes = useMemo(() => {
    const photoTotal = photos.reduce((sum, src) => sum + Math.floor((src?.length || 0) * 0.75), 0);
    const pdfTotal = pdfs.reduce(
      (sum, pdf) => sum + (pdf.sizeBytes || Math.floor((pdf.dataUrl?.length || 0) * 0.75)),
      0
    );
    return photoTotal + pdfTotal;
  }, [photos, pdfs]);

  const handlePhotoFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files: File[] = Array.from(fileList);
    e.target.value = "";

    setProcessingLabel(`Optimizing ${files.length} HD photo(s)...`);
    setStatusError(null);
    try {
      const { photos: updated, addedCount, skippedReason } = await compressHdPurchaseImages(
        files,
        photos,
        MAX_HD_PHOTOS
      );
      if (addedCount > 0) {
        onChange({
          photos: updated,
          pdfs,
        });
      }
      if (skippedReason) {
        setStatusError(skippedReason);
      }
    } catch (err) {
      console.error("Failed to compress purchase HD invoice photos:", err);
      setStatusError("Could not process selected HD photo(s). Please try valid image files.");
    } finally {
      setProcessingLabel(null);
    }
  };

  const handlePdfsSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files: File[] = Array.from(fileList);
    e.target.value = "";

    if (pdfs.length >= MAX_PDF_FILES) {
      setStatusError(`সর্বোচ্চ ${MAX_PDF_FILES} টি PDF ফাইল সংযুক্ত করা যাবে।`);
      return;
    }

    setProcessingLabel(`Preparing ${files.length} PDF file(s)...`);
    setStatusError(null);

    const added: PurchasePdfAttachment[] = [];
    const errors: string[] = [];

    for (const file of files) {
      if (pdfs.length + added.length >= MAX_PDF_FILES) {
        errors.push(`সর্বোচ্চ ${MAX_PDF_FILES} টি PDF সংযুক্ত করা যাবে।`);
        break;
      }

      const isPdf =
        file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      if (!isPdf) {
        errors.push(`"${file.name}" সঠিক PDF ফাইল নয়।`);
        continue;
      }

      if (file.size > MAX_SINGLE_PDF_RAW_BYTES) {
        errors.push(
          `"${file.name}" (${formatBytesCompact(file.size)}) ৬ MB সীমার চেয়ে বড়।`
        );
        continue;
      }

      try {
        const dataUrl = await readFileAsDataUrl(file);
        added.push({
          id: `pdf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          name: file.name || `invoice_${pdfs.length + added.length + 1}.pdf`,
          dataUrl,
          sizeBytes: file.size,
        });
      } catch {
        errors.push(`"${file.name}" পড়া যায়নি।`);
      }
    }

    setProcessingLabel(null);
    if (added.length > 0) {
      onChange({
        photos,
        pdfs: [...pdfs, ...added],
      });
    }
    if (errors.length > 0) {
      setStatusError(errors.join(" "));
    }
  };

  const handleRemovePhoto = (index: number) => {
    setStatusError(null);
    onChange({
      photos: photos.filter((_, i) => i !== index),
      pdfs,
    });
  };

  const handleRemovePdf = (pdfId: string) => {
    setStatusError(null);
    if (previewPdfItem?.id === pdfId) {
      setPreviewPdfItem(null);
    }
    onChange({
      photos,
      pdfs: pdfs.filter((item) => item.id !== pdfId),
    });
  };

  const processing = Boolean(processingLabel) || loadingAttachments;
  const remainingPhotoSlots = Math.max(0, MAX_HD_PHOTOS - photos.length);
  const remainingPdfSlots = Math.max(0, MAX_PDF_FILES - pdfs.length);
  const previewPhotoSrc =
    previewPhotoIdx !== null && photos[previewPhotoIdx] ? photos[previewPhotoIdx] : null;
  const previewPdfBlobUrl = previewPdfItem ? pdfBlobUrls.get(previewPdfItem.id) || null : null;

  return (
    <div
      className={cn(
        "rounded-2xl border border-slate-200 bg-slate-50/80",
        compact ? "p-3 space-y-2.5" : "p-3.5 space-y-3"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800">
            <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
            HD Invoice Photos (10+) &amp; Multi-PDF (5+)
          </span>
          <span className="block text-[11px] text-slate-500">
            Up to {MAX_HD_PHOTOS} HD photos (1920px crisp) &amp; {MAX_PDF_FILES} PDFs — auto-chunked cloud save
          </span>
        </div>
        {(photos.length > 0 || pdfs.length > 0) && (
          <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
            {photos.length} HD • {pdfs.length} PDF ({formatBytesCompact(totalRawBytes)})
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
        onClick={(e) => e.stopPropagation()}
        onChange={handlePhotoFilesSelected}
        className="hidden"
      />
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        multiple
        disabled={disabled || processing || remainingPhotoSlots === 0}
        onClick={(e) => e.stopPropagation()}
        onChange={handlePhotoFilesSelected}
        className="hidden"
      />
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        disabled={disabled || processing || remainingPdfSlots === 0}
        onClick={(e) => e.stopPropagation()}
        onChange={handlePdfsSelected}
        className="hidden"
      />

      {/* Upload Action Buttons — preserves button:nth-of-type(2) as Add HD Photo */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <button
          type="button"
          disabled={disabled || processing || remainingPhotoSlots === 0}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            cameraInputRef.current?.click();
          }}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-sky-300 bg-white hover:bg-sky-50 text-sky-800 font-bold text-xs py-2 px-2.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {processing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
          ) : (
            <Camera className="w-3.5 h-3.5 text-sky-600" />
          )}
          <span>Camera HD</span>
        </button>

        <button
          type="button"
          disabled={disabled || processing || remainingPhotoSlots === 0}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            photoInputRef.current?.click();
          }}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-800 font-bold text-xs py-2 px-2.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
        >
          {processing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
          ) : (
            <ImagePlus className="w-3.5 h-3.5 text-indigo-600" />
          )}
          <span>
            Add HD Photo ({photos.length}/{MAX_HD_PHOTOS})
          </span>
        </button>

        <button
          type="button"
          disabled={disabled || processing || remainingPdfSlots === 0}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            pdfInputRef.current?.click();
          }}
          className={cn(
            "flex items-center justify-center gap-1.5 rounded-xl border font-bold text-xs py-2 px-2.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
            pdfs.length > 0
              ? "border-rose-300 bg-rose-50/70 hover:bg-rose-100/70 text-rose-800"
              : "border-rose-200 bg-white hover:bg-rose-50 text-rose-700"
          )}
        >
          {processing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-600" />
          ) : (
            <FileText className="w-3.5 h-3.5 text-rose-600" />
          )}
          <span>
            Add PDFs ({pdfs.length}/{MAX_PDF_FILES})
          </span>
        </button>
      </div>

      {processingLabel && (
        <div className="flex items-center gap-2 rounded-xl bg-indigo-50 border border-indigo-200 px-3 py-2 text-[11px] font-bold text-indigo-800">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600 shrink-0" />
          <span>{processingLabel}</span>
        </div>
      )}

      {loadingAttachments && (
        <div className="flex items-center gap-2 rounded-xl bg-slate-100 border border-slate-200 px-3 py-2 text-[11px] font-bold text-slate-600">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600 shrink-0" />
          <span>Loading stored HD photos &amp; PDFs...</span>
        </div>
      )}

      {statusError && (
        <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-semibold text-amber-800">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
          <span>{statusError}</span>
        </div>
      )}

      {/* HD Photo Thumbnails Grid */}
      {photos.length > 0 && (
        <div className="space-y-1.5 pt-0.5">
          <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
            <span>HD Photos ({photos.length})</span>
            <span>Click any photo to zoom HD</span>
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
            {photos.map((src, idx) => (
              <div
                key={`${idx}-${src.slice(-16)}`}
                className="group relative aspect-square rounded-xl overflow-hidden border border-slate-200 bg-white shadow-2xs"
              >
                <img
                  src={src}
                  alt={`HD Invoice Photo #${idx + 1}`}
                  onClick={() => setPreviewPhotoIdx(idx)}
                  className="w-full h-full object-cover cursor-zoom-in transition-transform group-hover:scale-105"
                />
                <span className="absolute bottom-1 left-1 rounded bg-slate-900/75 px-1.5 py-0.5 text-[9px] font-bold text-white">
                  #{idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewPhotoIdx(idx)}
                  title="Zoom HD Photo"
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
        </div>
      )}

      {/* Multi-PDF Cards List */}
      {pdfs.length > 0 && (
        <div className="space-y-1.5 pt-0.5">
          <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-rose-600">
            <span>Attached PDFs ({pdfs.length})</span>
            <span>Max {MAX_PDF_FILES} PDFs</span>
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
            {pdfs.map((pdf, idx) => {
              const blobUrl = pdfBlobUrls.get(pdf.id);
              const byteEstimate =
                pdf.sizeBytes || Math.floor((pdf.dataUrl?.length || 0) * 0.75);
              return (
                <div
                  key={pdf.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-white px-3 py-2 shadow-2xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
                      <FileText className="w-4 h-4 text-rose-600" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800 truncate">
                        {idx + 1}. {pdf.name || `invoice_${idx + 1}.pdf`}
                      </p>
                      <p className="text-[10px] font-semibold text-slate-400">
                        PDF Document • {formatBytesCompact(byteEstimate)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {blobUrl && (
                      <>
                        <button
                          type="button"
                          onClick={() => setPreviewPdfItem(pdf)}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-100 hover:bg-slate-200 px-2 py-1 text-[11px] font-bold text-slate-700 cursor-pointer"
                          title="Preview PDF"
                        >
                          <Eye className="w-3 h-3" /> Preview
                        </button>
                        <a
                          href={blobUrl}
                          download={pdf.name || `invoice_${idx + 1}.pdf`}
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
                        onClick={() => handleRemovePdf(pdf.id)}
                        className="inline-flex items-center rounded-lg bg-red-50 hover:bg-red-100 p-1.5 text-red-600 cursor-pointer"
                        title="Remove PDF"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* HD Photo Lightbox with Next / Prev & Download */}
      {previewPhotoSrc && previewPhotoIdx !== null && (
        <div
          onClick={() => setPreviewPhotoIdx(null)}
          className="fixed inset-0 z-[70] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-3xl w-full bg-white rounded-2xl p-3 shadow-2xl space-y-2.5"
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-extrabold text-slate-700">
                HD Invoice Photo #{previewPhotoIdx + 1} of {photos.length}
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={previewPhotoSrc}
                  download={`invoice_hd_photo_${previewPhotoIdx + 1}.jpg`}
                  className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white px-2.5 py-1 text-[11px] font-bold"
                >
                  <Download className="w-3.5 h-3.5" /> Save HD
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewPhotoIdx(null)}
                  className="rounded-lg bg-slate-900 text-white p-1.5 hover:bg-red-600 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="relative flex items-center justify-center bg-slate-50 rounded-xl overflow-hidden">
              <img
                src={previewPhotoSrc}
                alt={`HD Invoice Preview #${previewPhotoIdx + 1}`}
                className="w-full max-h-[76vh] object-contain"
              />
              {photos.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewPhotoIdx((previewPhotoIdx - 1 + photos.length) % photos.length)
                    }
                    className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-slate-900/75 hover:bg-slate-900 text-white p-2 shadow-lg cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewPhotoIdx((previewPhotoIdx + 1) % photos.length)}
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

      {/* PDF Inline Preview Modal */}
      {previewPdfItem && previewPdfBlobUrl && (
        <div
          onClick={() => setPreviewPdfItem(null)}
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
                  {previewPdfItem.name || "Invoice PDF"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={previewPdfBlobUrl}
                  download={previewPdfItem.name || "invoice.pdf"}
                  className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white px-3 py-1.5 text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5" /> Download
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewPdfItem(null)}
                  className="rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 p-1.5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <iframe
              src={previewPdfBlobUrl}
              title={previewPdfItem.name || "Invoice PDF Preview"}
              className="w-full flex-1 bg-slate-100"
            />
          </div>
        </div>
      )}
    </div>
  );
}
