import React, { useRef, useState } from "react";
import { Camera, ImagePlus, X, ZoomIn, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import { cn, compressReceiptImages } from "@/src/lib/utils";

interface ReceiptPhotoUploaderProps {
  photos: string[];
  onChange: (nextPhotos: string[]) => void;
  maxPhotos?: number;
  compact?: boolean;
  disabled?: boolean;
}

export default function ReceiptPhotoUploader({
  photos,
  onChange,
  maxPhotos = 6,
  compact = false,
  disabled = false,
}: ReceiptPhotoUploaderProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const [compressing, setCompressing] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const files: File[] = Array.from(fileList);
    e.target.value = "";

    setCompressing(true);
    setStatusNote(null);
    try {
      const { photos: updated, addedCount, skippedReason } = await compressReceiptImages(
        files,
        photos,
        maxPhotos
      );
      if (addedCount > 0) {
        onChange(updated);
      }
      if (skippedReason) {
        setStatusNote(skippedReason);
      }
    } catch (err) {
      console.error("Failed to process receipt images:", err);
      setStatusNote("ছবি প্রসেস করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।");
    } finally {
      setCompressing(false);
    }
  };

  const handleRemove = (index: number) => {
    setStatusNote(null);
    onChange(photos.filter((_, i) => i !== index));
  };

  const remainingSlots = Math.max(0, maxPhotos - photos.length);

  return (
    <div
      className={cn(
        "rounded-2xl border border-emerald-200/80 bg-emerald-50/40",
        compact ? "p-3 space-y-2.5" : "p-4 space-y-3"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <label className="block text-xs font-extrabold text-emerald-950 tracking-tight">
            জমা রিসিট / ব্যাংক স্লিপের ছবি (Multiple Photos)
          </label>
          <p className="text-[11px] text-emerald-800/80">
            পেমেন্টের সময় ক্যামেরা দিয়ে ছবি তুলুন অথবা গ্যালারি থেকে একাধিক রিসিট আপলোড করুন।
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-800 border border-emerald-200 shadow-2xs">
          {photos.length > 0 && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
          {photos.length} / {maxPhotos} ছবি
        </span>
      </div>

      {/* Hidden inputs */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        disabled={disabled || compressing || remainingSlots === 0}
        onClick={(e) => e.stopPropagation()}
        onChange={handleFilesSelected}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        disabled={disabled || compressing || remainingSlots === 0}
        onClick={(e) => e.stopPropagation()}
        onChange={handleFilesSelected}
        className="hidden"
      />

      {/* Action buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          disabled={disabled || compressing || remainingSlots === 0}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            cameraInputRef.current?.click();
          }}
          className={cn(
            "flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-emerald-400 bg-white hover:bg-emerald-50 text-emerald-800 font-bold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
            compact ? "py-2 px-3 text-xs" : "py-2.5 px-4 text-xs"
          )}
        >
          {compressing ? (
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
          ) : (
            <Camera className="w-4 h-4 text-emerald-600" />
          )}
          <span>ছবি তুলুন (Camera)</span>
        </button>

        <button
          type="button"
          disabled={disabled || compressing || remainingSlots === 0}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            galleryInputRef.current?.click();
          }}
          className={cn(
            "flex items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-50 text-slate-800 font-bold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
            compact ? "py-2 px-3 text-xs" : "py-2.5 px-4 text-xs"
          )}
        >
          {compressing ? (
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
          ) : (
            <ImagePlus className="w-4 h-4 text-indigo-600" />
          )}
          <span>একাধিক ছবি আপলোড (Gallery)</span>
        </button>
      </div>

      {statusNote && (
        <div className="flex items-center gap-1.5 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-semibold text-amber-800">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{statusNote}</span>
        </div>
      )}

      {/* Thumbnails preview grid */}
      {photos.length > 0 && (
        <div className={cn("grid gap-2.5 pt-1", compact ? "grid-cols-3 sm:grid-cols-4" : "grid-cols-3 sm:grid-cols-6")}>
          {photos.map((src, idx) => (
            <div
              key={`${idx}-${src.slice(-16)}`}
              className="group relative aspect-square rounded-xl overflow-hidden border border-emerald-200 bg-white shadow-2xs"
            >
              <img
                src={src}
                alt={`Receipt Slip #${idx + 1}`}
                onClick={() => setPreviewSrc(src)}
                className="w-full h-full object-cover cursor-zoom-in transition-transform group-hover:scale-105"
              />
              <span className="absolute bottom-1 left-1 rounded bg-slate-900/75 px-1.5 py-0.5 text-[9px] font-bold text-white">
                স্লিপ #{idx + 1}
              </span>
              <button
                type="button"
                onClick={() => setPreviewSrc(src)}
                title="Zoom Preview"
                className="absolute bottom-1 right-1 rounded bg-white/90 p-1 text-slate-700 opacity-0 group-hover:opacity-100 transition-opacity shadow-xs cursor-pointer"
              >
                <ZoomIn className="w-3 h-3" />
              </button>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => handleRemove(idx)}
                  title="Remove Photo"
                  className="absolute top-1 right-1 rounded-full bg-red-600 hover:bg-red-700 text-white p-1 shadow-sm cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Quick Lightbox for Thumbnail */}
      {previewSrc && (
        <div
          onClick={() => setPreviewSrc(null)}
          className="fixed inset-0 z-[70] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full bg-white rounded-2xl p-3 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setPreviewSrc(null)}
              className="absolute -top-3 -right-3 rounded-full bg-slate-900 text-white p-1.5 shadow-lg hover:bg-red-600 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={previewSrc}
              alt="Receipt Slip Preview"
              className="w-full max-h-[78vh] object-contain rounded-xl bg-slate-50"
            />
          </div>
        </div>
      )}
    </div>
  );
}
