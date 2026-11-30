import React from "react";
import { encodeCode128B } from "@/src/lib/barcode";
import { cn } from "@/src/lib/utils";

interface BarcodeDisplayProps {
  code?: string;
  height?: number;
  showText?: boolean;
  className?: string;
}

/**
 * Crisp inline SVG Code 128B barcode component.
 * Renders cleanly at any DPI and stays sharp in tables, modals, and print views.
 */
export default function BarcodeDisplay({
  code,
  height = 36,
  showText = true,
  className,
}: BarcodeDisplayProps) {
  if (!code || !code.trim()) {
    return null;
  }

  const encoded = encodeCode128B(code);
  const fontSize = 11;
  const textZone = showText ? fontSize + 6 : 2;
  const svgHeight = height + textZone;
  const viewWidth = Math.max(encoded.totalModules * 2, 120);
  const scaleX = viewWidth / encoded.totalModules;

  return (
    <div className={cn("inline-flex flex-col items-center bg-white rounded-lg px-2 py-1 border border-slate-200", className)}>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 ${viewWidth} ${svgHeight}`}
        className="w-full max-w-[190px] h-auto select-none"
        aria-label={`Barcode ${encoded.text}`}
      >
        {encoded.bars.map((bar, idx) => (
          <rect
            key={idx}
            x={bar.x * scaleX}
            y={2}
            width={bar.w * scaleX}
            height={height}
            fill="#0f172a"
          />
        ))}
        {showText && (
          <text
            x={viewWidth / 2}
            y={height + fontSize + 3}
            textAnchor="middle"
            fontFamily="'JetBrains Mono', ui-monospace, monospace"
            fontSize={fontSize}
            fontWeight="700"
            fill="#0f172a"
            letterSpacing="1.4"
          >
            {encoded.text}
          </text>
        )}
      </svg>
    </div>
  );
}
