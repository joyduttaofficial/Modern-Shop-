import { PdfCompanyInfo, escapePdfHtml } from "@/src/lib/pdfExport";
import { printHtmlWithCompanyPad } from "@/src/lib/customerPrintHelpers";

/**
 * Pure TypeScript ISO/IEC 15417 Code 128B Barcode Encoder & Label Printer.
 * Generates hardware-scanner-readable SVG barcodes with zero external runtime dependencies.
 */

// 107 Code 128 patterns (values 0..106), each is 6 bar/space module widths; Stop (106) has 7 widths.
const CODE128_PATTERNS: readonly string[] = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213", // 0-9
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132", // 10-19
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211", // 20-29
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313", // 30-39
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331", // 40-49
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111", // 50-59
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214", // 60-69
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111", // 70-79
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141", // 80-89
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141", // 90-99
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112" // 100-106 (104=Start B, 106=Stop)
];

/**
 * Shop price cipher mapping:
 * 1=B, 2=I, 3=S, 4=H, 5=W, 6=O, 7=N, 8=A, 9=T, 0=X
 */
export const PRICE_CIPHER_DIGITS: Readonly<Record<string, string>> = {
  "1": "B",
  "2": "I",
  "3": "S",
  "4": "H",
  "5": "W",
  "6": "O",
  "7": "N",
  "8": "A",
  "9": "T",
  "0": "X",
};

export const CIPHER_TO_DIGIT: Readonly<Record<string, string>> = {
  B: "1",
  I: "2",
  S: "3",
  H: "4",
  W: "5",
  O: "6",
  N: "7",
  A: "8",
  T: "9",
  X: "0",
};

/**
 * Converts a numeric product price into the exact BISHWONATX alphabet barcode code.
 * Example: 450 -> "HWX", 1250 -> "BIWX", 1234567890 -> "BISHWONATX".
 */
export function encodePriceToAlphabetCode(price: number | string | null | undefined): string {
  const num = typeof price === "number" ? price : parseFloat(String(price ?? ""));
  if (!Number.isFinite(num) || num <= 0) {
    return "";
  }
  const rounded = Math.round(num * 100) / 100;
  const numericStr = Number.isInteger(rounded) ? String(rounded) : String(rounded);
  return numericStr
    .split("")
    .map((ch) => PRICE_CIPHER_DIGITS[ch] ?? ch)
    .join("");
}

/**
 * Decodes an alphabet price code back into its numeric value (returns null if invalid).
 */
export function decodeAlphabetCodeToPrice(code: string | null | undefined): number | null {
  const raw = (code || "").trim().toUpperCase();
  if (!raw) return null;
  let numericStr = "";
  for (const ch of raw) {
    if (CIPHER_TO_DIGIT[ch] !== undefined) {
      numericStr += CIPHER_TO_DIGIT[ch];
    } else if (ch === ".") {
      numericStr += ".";
    } else {
      return null;
    }
  }
  const parsed = Number(numericStr);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Generates a unique, scanner-friendly 10-digit numeric Code 128B barcode.
 * Prefix '26' matches store year 2026+ internal SKU standard.
 */
export function generateUniqueBarcode(existingBarcodes?: Iterable<string | undefined>): string {
  const used = new Set<string>();
  if (existingBarcodes) {
    for (const b of existingBarcodes) {
      if (b && b.trim()) used.add(b.trim());
    }
  }

  for (let attempt = 0; attempt < 40; attempt++) {
    const timePart = Date.now().toString().slice(-5);
    const randPart = Math.floor(100 + Math.random() * 900).toString();
    const candidate = `26${timePart}${randPart}`;
    if (!used.has(candidate)) {
      return candidate;
    }
  }
  return `26${Math.floor(10000000 + Math.random() * 90000000)}`;
}

/**
 * Sanitizes text to printable ASCII characters supported by Code 128B (ASCII 32..126).
 */
export function normalizeBarcodeText(raw: string): string {
  const cleaned = (raw || "")
    .trim()
    .replace(/[^\x20-\x7E]/g, "");
  return cleaned;
}

export interface EncodedBarcode {
  text: string;
  bars: Array<{ x: number; w: number }>;
  totalModules: number;
}

/**
 * Encodes string into Code 128B bar coordinates (in module units).
 */
export function encodeCode128B(rawText: string): EncodedBarcode {
  const text = normalizeBarcodeText(rawText) || "2600000001";
  const startCodeB = 104;
  const codes: number[] = [startCodeB];

  let checksum = startCodeB;
  for (let i = 0; i < text.length; i++) {
    const charCode = text.charCodeAt(i);
    const val = Math.max(0, Math.min(94, charCode - 32));
    codes.push(val);
    checksum += val * (i + 1);
  }

  const checkDigit = checksum % 103;
  codes.push(checkDigit);
  codes.push(106); // Stop pattern

  const quietZone = 8;
  let cursor = quietZone;
  const bars: Array<{ x: number; w: number }> = [];

  for (const codeVal of codes) {
    const pattern = CODE128_PATTERNS[codeVal] || CODE128_PATTERNS[0];
    for (let j = 0; j < pattern.length; j++) {
      const width = Number(pattern[j]);
      // Even index = black bar, odd index = white space
      if (j % 2 === 0) {
        bars.push({ x: cursor, w: width });
      }
      cursor += width;
    }
  }

  const totalModules = cursor + quietZone;
  return { text, bars, totalModules };
}

/**
 * Builds an inline SVG markup string for printing or PDF embedding.
 */
export function buildBarcodeSvgString(
  rawText: string,
  options: {
    height?: number;
    showText?: boolean;
    fontSize?: number;
    className?: string;
  } = {}
): string {
  const { height = 42, showText = true, fontSize = 11, className = "" } = options;
  const encoded = encodeCode128B(rawText);
  const textZone = showText ? fontSize + 6 : 2;
  const svgHeight = height + textZone;
  const viewWidth = Math.max(encoded.totalModules * 2, 120);
  const scaleX = viewWidth / encoded.totalModules;

  const rects = encoded.bars
    .map(
      (bar) =>
        `<rect x="${(bar.x * scaleX).toFixed(2)}" y="2" width="${(bar.w * scaleX).toFixed(2)}" height="${height}" fill="#0f172a" />`
    )
    .join("");

  const label = showText
    ? `<text x="${(viewWidth / 2).toFixed(2)}" y="${height + fontSize + 3}" text-anchor="middle" font-family="'JetBrains Mono', monospace" font-size="${fontSize}" font-weight="700" fill="#0f172a" letter-spacing="1.5">${escapePdfHtml(encoded.text)}</text>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewWidth} ${svgHeight}" class="${className}" style="width:100%;max-width:220px;height:auto;background:#ffffff;display:block;margin:0 auto;">${rects}${label}</svg>`;
}

export interface PrintableBarcodeLabelItem {
  barcode: string;
  productName: string;
  category?: string;
  subCategory?: string;
  unit?: string;
  sellingPrice?: number;
  copies?: number;
}

/**
 * Opens the branded print window with crisp Product Barcode Stickers / Labels
 * ready for standard A4 sticker sheets or thermal label printers.
 */
export async function printBarcodeLabels(
  items: PrintableBarcodeLabelItem[],
  company?: Partial<PdfCompanyInfo>
): Promise<void> {
  const expanded: PrintableBarcodeLabelItem[] = [];
  items.forEach((item) => {
    if (!item.barcode || !item.productName) return;
    const count = Math.max(1, Math.min(50, Math.round(item.copies || 1)));
    for (let i = 0; i < count; i++) {
      expanded.push(item);
    }
  });

  if (expanded.length === 0) return;

  const storeTitle = company?.companyName || "Modern Cloth Store";
  const stickersHtml = expanded
    .map((item) => {
      const unitLabel =
        item.unit === "Yard"
          ? "গজ"
          : item.unit === "Meter"
          ? "মিটার"
          : item.unit === "Piece"
          ? "পিস"
          : item.unit || "ইউনিট";
      const rateText =
        typeof item.sellingPrice === "number" && item.sellingPrice > 0
          ? `৳${item.sellingPrice.toLocaleString("en-US", { maximumFractionDigits: 2 })} / ${unitLabel}`
          : "";

      return `
        <div class="sticker-card">
          <div class="sticker-brand">${escapePdfHtml(storeTitle)}</div>
          <div class="sticker-name">${escapePdfHtml(item.productName)}</div>
          ${
            item.category || item.subCategory
              ? `<div class="sticker-meta">${escapePdfHtml(
                  [item.category, item.subCategory].filter(Boolean).join(" • ")
                )}</div>`
              : ""
          }
          <div class="sticker-svg">
            ${buildBarcodeSvgString(item.barcode, { height: 38, fontSize: 10 })}
          </div>
          ${rateText ? `<div class="sticker-price">মূল্য: ${escapePdfHtml(rateText)}</div>` : ""}
        </div>
      `;
    })
    .join("");

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>Barcode Labels - ${escapePdfHtml(storeTitle)}</title>
        <style>
          @import url('https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@500;700;800&family=JetBrains+Mono:wght@600;700;800&display=swap');
          @page { margin: 8mm; }
          * { box-sizing: border-box; }
          body {
            font-family: 'Hind Siliguri', sans-serif;
            background: #ffffff;
            color: #0f172a;
            margin: 0;
            padding: 12px;
          }
          .toolbar {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 1px solid #cbd5e1;
            padding-bottom: 8px;
            margin-bottom: 12px;
            font-size: 12px;
          }
          .grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(185px, 1fr));
            gap: 10px;
          }
          .sticker-card {
            border: 1.5px dashed #94a3b8;
            border-radius: 8px;
            padding: 8px 10px;
            text-align: center;
            background: #ffffff;
            page-break-inside: avoid;
            break-inside: avoid;
          }
          .sticker-brand {
            font-size: 9px;
            font-weight: 800;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            color: #475569;
            margin-bottom: 2px;
          }
          .sticker-name {
            font-size: 12px;
            font-weight: 800;
            color: #0f172a;
            line-height: 1.25;
            margin-bottom: 2px;
          }
          .sticker-meta {
            font-size: 9px;
            color: #64748b;
            margin-bottom: 4px;
          }
          .sticker-svg {
            margin: 3px 0;
          }
          .sticker-price {
            margin-top: 3px;
            display: inline-block;
            background: #0f172a;
            color: #ffffff;
            font-family: 'JetBrains Mono', 'Hind Siliguri', sans-serif;
            font-size: 11px;
            font-weight: 800;
            padding: 2px 8px;
            border-radius: 4px;
          }
          @media print {
            .toolbar { display: none; }
            body { padding: 0; }
          }
        </style>
      </head>
      <body>
        <div class="toolbar">
          <strong>বারকোড স্টিকার শীট (${expanded.length} টি লেবেল)</strong>
          <span>প্রিন্ট ডায়ালগ স্বয়ংক্রিয়ভাবে চালু হবে</span>
        </div>
        <div class="grid">${stickersHtml}</div>
        <script>
          window.onload = function() {
            window.print();
          };
        </script>
      </body>
    </html>
  `;

  await printHtmlWithCompanyPad(html, `Barcode Labels - ${storeTitle}`);
}
