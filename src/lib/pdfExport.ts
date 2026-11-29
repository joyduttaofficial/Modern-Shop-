import html2canvas from "html2canvas";
import jsPDF from "jspdf";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import defaultStoreLogo from "@/src/assets/images/modern_cloth_store_logo.png";

export interface PdfCompanyInfo {
  companyName?: string;
  companyTagline?: string;
  companyLogoUrl?: string;
  companyPhone?: string;
  companyEmail?: string;
  companyAddress?: string;
  companyPoweredBy?: string;
  showPoweredBy?: boolean;
}

export interface PdfPartyField {
  label: string;
  value: string;
  highlight?: "slate" | "green" | "red" | "amber" | "blue";
  mono?: boolean;
}

export interface PdfPartyDetails {
  heading: string;
  name: string;
  badge?: string;
  fields: PdfPartyField[];
  accentColor?: string;
}

export interface PdfKpiCard {
  label: string;
  value: string;
  subtext?: string;
  tone?: "slate" | "blue" | "emerald" | "rose" | "amber" | "indigo";
}

export interface PdfTableColumn {
  header: string;
  align?: "left" | "center" | "right";
  width?: string;
  mono?: boolean;
}

export type PdfCellInput =
  | string
  | number
  | {
      text: string;
      subtext?: string;
      color?: string;
      bold?: boolean;
      mono?: boolean;
      align?: "left" | "center" | "right";
      bg?: string;
    };

export interface PdfTableSection {
  title?: string;
  subtitle?: string;
  accentColor?: string;
  columns: PdfTableColumn[];
  rows: PdfCellInput[][];
  totalsRow?: PdfCellInput[];
  emptyMessage?: string;
}

export interface PdfPadHeaderOptions {
  title: string;
  subtitle?: string;
  docType?: string;
  accentColor?: string;
  metaRight?: { label: string; value: string }[];
}

export interface ExportHtmlPdfOptions {
  orientation?: "portrait" | "landscape";
  company?: PdfCompanyInfo;
  padHeader?: PdfPadHeaderOptions;
  partyDetails?: PdfPartyDetails;
  includeWatermark?: boolean;
  includePadFrame?: boolean;
  maxWidthPx?: number;
}

export interface StructuredPdfConfig {
  fileName: string;
  title: string;
  subtitle?: string;
  docType?: string;
  accentColor?: string;
  orientation?: "portrait" | "landscape";
  company?: PdfCompanyInfo;
  metaRight?: { label: string; value: string }[];
  partyDetails?: PdfPartyDetails;
  secondaryDetails?: PdfPartyDetails;
  kpis?: PdfKpiCard[];
  tables?: PdfTableSection[];
  customHtmlBlocks?: string[];
  notes?: string;
  showSignatures?: boolean;
  signatureLeft?: string;
  signatureRight?: string;
}

export function escapePdfHtml(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeLogoInput(src?: string | null): string {
  if (!src || typeof src !== "string") return defaultStoreLogo;
  const trimmed = src.trim();
  if (!trimmed || trimmed === "null" || trimmed === "undefined" || trimmed === "/logo.png") {
    return defaultStoreLogo;
  }
  return trimmed;
}

const logoCache = new Map<string, string>();

async function imageSrcToDataUrl(src: string): Promise<string> {
  if (!src) return "";
  if (src.startsWith("data:")) return src;
  if (logoCache.has(src)) return logoCache.get(src)!;

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timeout = window.setTimeout(() => resolve(src), 2500);
    img.onload = () => {
      window.clearTimeout(timeout);
      try {
        const canvas = document.createElement("canvas");
        const w = img.naturalWidth || img.width || 240;
        const h = img.naturalHeight || img.height || 240;
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL("image/png");
          logoCache.set(src, dataUrl);
          resolve(dataUrl);
          return;
        }
      } catch {
        // Ignore CORS taint fallback
      }
      resolve(src);
    };
    img.onerror = () => {
      window.clearTimeout(timeout);
      if (src !== defaultStoreLogo) {
        imageSrcToDataUrl(defaultStoreLogo).then(resolve);
      } else {
        resolve("");
      }
    };
    img.src = src;
  });
}

export async function resolveCompanyPadInfo(overrides?: PdfCompanyInfo): Promise<Required<PdfCompanyInfo>> {
  let cached: PdfCompanyInfo = {};
  try {
    const raw = localStorage.getItem("mcs_company_settings");
    if (raw) cached = JSON.parse(raw);
  } catch {
    // ignore storage errors
  }

  // Fallback to Firestore if logo or name missing from overrides and localStorage
  if (!overrides?.companyLogoUrl && !cached.companyLogoUrl) {
    try {
      const snap = await getDoc(doc(db, "settings", "company"));
      if (snap.exists()) {
        const data = snap.data();
        cached = { ...cached, ...data };
        try {
          localStorage.setItem("mcs_company_settings", JSON.stringify(data));
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore offline/read error
    }
  }

  const merged: Required<PdfCompanyInfo> = {
    companyName: (overrides?.companyName || cached.companyName || "Modern Cloth Store").trim(),
    companyTagline: (overrides?.companyTagline || cached.companyTagline || "Since : 1983 - POS & Inventory").trim(),
    companyLogoUrl: normalizeLogoInput(overrides?.companyLogoUrl ?? cached.companyLogoUrl),
    companyPhone: (overrides?.companyPhone || cached.companyPhone || "+880 1234 567890").trim(),
    companyEmail: (overrides?.companyEmail || cached.companyEmail || "info@modernmanager.com").trim(),
    companyAddress: (overrides?.companyAddress || cached.companyAddress || "Dhaka, Bangladesh").trim(),
    companyPoweredBy: (overrides?.companyPoweredBy || cached.companyPoweredBy || "Powered by ModernManager").trim(),
    showPoweredBy: overrides?.showPoweredBy ?? cached.showPoweredBy ?? true,
  };

  merged.companyLogoUrl = await imageSrcToDataUrl(merged.companyLogoUrl);
  return merged;
}

function getToneStyles(tone: PdfKpiCard["tone"] = "slate") {
  switch (tone) {
    case "emerald":
      return { bg: "rgba(236, 253, 245, 0.88)", border: "#a7f3d0", top: "#059669", label: "#065f46", val: "#047857" };
    case "rose":
      return { bg: "rgba(255, 241, 242, 0.88)", border: "#fecdd3", top: "#e11d48", label: "#9f1239", val: "#be123c" };
    case "amber":
      return { bg: "rgba(255, 251, 235, 0.88)", border: "#fde68a", top: "#d97706", label: "#92400e", val: "#b45309" };
    case "blue":
      return { bg: "rgba(239, 246, 255, 0.88)", border: "#bfdbfe", top: "#0284c7", label: "#1e40af", val: "#0369a1" };
    case "indigo":
      return { bg: "rgba(238, 242, 255, 0.88)", border: "#c7d2fe", top: "#4f46e5", label: "#3730a3", val: "#4338ca" };
    default:
      return { bg: "rgba(248, 250, 252, 0.88)", border: "#cbd5e1", top: "#0f172a", label: "#475569", val: "#0f172a" };
  }
}

export function buildCompanyPadHeaderHtml(
  company: Required<PdfCompanyInfo>,
  header: PdfPadHeaderOptions
): string {
  const accent = header.accentColor || "#0284c7";
  const logoImg = company.companyLogoUrl
    ? `<img src="${company.companyLogoUrl}" alt="${escapePdfHtml(company.companyName)}" style="width:54px;height:54px;object-fit:contain;display:block;" />`
    : "";

  const metaItemsHtml = (header.metaRight || [])
    .map(
      (m) => `
      <div style="display:flex;justify-content:flex-end;gap:6px;font-size:10px;line-height:1.45;">
        <span style="color:#64748b;font-weight:600;">${escapePdfHtml(m.label)}:</span>
        <span style="color:#0f172a;font-weight:700;" class="font-mono">${escapePdfHtml(m.value)}</span>
      </div>`
    )
    .join("");

  return `
    <div class="pdf-pad-header pdf-keep-together" style="margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding:14px 16px;background:linear-gradient(135deg,#0f172a 0%,#1e293b 100%);color:#ffffff;border-radius:10px 10px 0 0;">
        <div style="display:flex;align-items:center;gap:14px;min-width:0;flex:1;">
          ${
            logoImg
              ? `<div style="width:62px;height:62px;background:#ffffff;border-radius:10px;padding:4px;display:flex;align-items:center;justify-content:center;flex-shrink:0;box-shadow:0 2px 6px rgba(0,0,0,0.2);">${logoImg}</div>`
              : ""
          }
          <div style="min-width:0;">
            <div style="font-size:20px;font-weight:900;letter-spacing:0.3px;line-height:1.2;color:#ffffff;word-break:break-word;">
              ${escapePdfHtml(company.companyName)}
            </div>
            ${
              company.companyTagline
                ? `<div style="font-size:10.5px;font-weight:600;color:#bae6fd;margin-top:2px;">${escapePdfHtml(company.companyTagline)}</div>`
                : ""
            }
            <div style="font-size:9.8px;color:#cbd5e1;margin-top:5px;line-height:1.45;">
              <span>📍 ${escapePdfHtml(company.companyAddress)}</span>
              <span style="margin:0 6px;color:#64748b;">|</span>
              <span>📞 ${escapePdfHtml(company.companyPhone)}</span>
              ${
                company.companyEmail
                  ? `<span style="margin:0 6px;color:#64748b;">|</span><span>✉ ${escapePdfHtml(company.companyEmail)}</span>`
                  : ""
              }
            </div>
          </div>
        </div>
        <div style="text-align:right;flex-shrink:0;max-width:260px;">
          ${
            header.docType
              ? `<div style="display:inline-block;background:${accent};color:#ffffff;font-size:9px;font-weight:800;letter-spacing:0.7px;text-transform:uppercase;padding:3px 9px;border-radius:4px;margin-bottom:5px;">
                  ${escapePdfHtml(header.docType)}
                </div>`
              : ""
          }
          <div style="font-size:13.5px;font-weight:800;color:#ffffff;line-height:1.3;">
            ${escapePdfHtml(header.title)}
          </div>
          ${
            header.subtitle
              ? `<div style="font-size:9.5px;color:#94a3b8;margin-top:2px;">${escapePdfHtml(header.subtitle)}</div>`
              : ""
          }
        </div>
      </div>
      <div style="height:3.5px;background:${accent};"></div>
      ${
        metaItemsHtml
          ? `<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:7px 14px;background:rgba(248,250,252,0.92);border:1px solid #e2e8f0;border-top:none;border-radius:0 0 8px 8px;">
              <div style="font-size:9.5px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:0.4px;">Official Company Pad Document</div>
              <div style="display:flex;flex-wrap:wrap;gap:14px;">${metaItemsHtml}</div>
            </div>`
          : ""
      }
    </div>
  `;
}

export function buildPartyDetailsHtml(party: PdfPartyDetails): string {
  const accent = party.accentColor || "#0284c7";
  const highlightMap: Record<string, string> = {
    slate: "#0f172a",
    green: "#047857",
    red: "#be123c",
    amber: "#b45309",
    blue: "#0369a1",
  };

  const fieldsHtml = party.fields
    .map((f) => {
      const valColor = f.highlight ? highlightMap[f.highlight] || "#0f172a" : "#0f172a";
      return `
        <div style="display:flex;align-items:baseline;gap:6px;font-size:10.5px;line-height:1.45;">
          <span style="color:#64748b;font-weight:600;white-space:nowrap;">${escapePdfHtml(f.label)}:</span>
          <span style="color:${valColor};font-weight:700;word-break:break-word;" class="${f.mono ? "font-mono" : ""}">${escapePdfHtml(f.value || "—")}</span>
        </div>
      `;
    })
    .join("");

  return `
    <div class="pdf-keep-together" style="background:rgba(248,250,252,0.88);border:1px solid #cbd5e1;border-left:4px solid ${accent};border-radius:8px;padding:11px 14px;margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;border-bottom:1px solid #e2e8f0;padding-bottom:6px;margin-bottom:7px;">
        <div>
          <div style="font-size:9px;font-weight:800;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;">${escapePdfHtml(party.heading)}</div>
          <div style="font-size:13.5px;font-weight:900;color:#0f172a;margin-top:1px;">${escapePdfHtml(party.name)}</div>
        </div>
        ${
          party.badge
            ? `<span style="background:#0f172a;color:#ffffff;font-size:9.5px;font-weight:700;padding:3px 9px;border-radius:5px;" class="font-mono">${escapePdfHtml(party.badge)}</span>`
            : ""
        }
      </div>
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px 16px;">
        ${fieldsHtml}
      </div>
    </div>
  `;
}

function buildMiniRunningHeaderHtml(
  company: Required<PdfCompanyInfo>,
  title: string,
  subtitle?: string,
  accentColor = "#0284c7"
): string {
  const logoImg = company.companyLogoUrl
    ? `<img src="${company.companyLogoUrl}" alt="" style="width:26px;height:26px;object-fit:contain;display:block;" />`
    : "";
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:8px;margin-bottom:10px;border-bottom:2px solid #0f172a;">
      <div style="display:flex;align-items:center;gap:8px;">
        ${logoImg ? `<div style="width:30px;height:30px;border:1px solid #cbd5e1;border-radius:6px;padding:2px;background:#fff;display:flex;align-items:center;justify-content:center;">${logoImg}</div>` : ""}
        <div>
          <div style="font-size:12px;font-weight:900;color:#0f172a;line-height:1.15;">${escapePdfHtml(company.companyName)}</div>
          <div style="font-size:8.5px;color:#64748b;">${escapePdfHtml(company.companyAddress)} • ${escapePdfHtml(company.companyPhone)}</div>
        </div>
      </div>
      <div style="text-align:right;">
        <div style="font-size:10.5px;font-weight:800;color:${accentColor};">${escapePdfHtml(title)}</div>
        ${subtitle ? `<div style="font-size:8.5px;color:#64748b;">${escapePdfHtml(subtitle)}</div>` : ""}
      </div>
    </div>
  `;
}

function buildWatermarkLayerHtml(company: Required<PdfCompanyInfo>): string {
  const logoImg = company.companyLogoUrl
    ? `<img src="${company.companyLogoUrl}" alt="" style="width:190px;height:190px;object-fit:contain;opacity:0.055;filter:grayscale(35%);" />`
    : "";
  return `
    <div aria-hidden="true" style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none;z-index:0;overflow:hidden;padding:40px;">
      ${logoImg}
      <div style="margin-top:10px;font-size:26px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:#0f172a;opacity:0.04;text-align:center;transform:rotate(-18deg);max-width:85%;">
        ${escapePdfHtml(company.companyName)}
      </div>
    </div>
  `;
}

function buildPadFooterHtml(
  company: Required<PdfCompanyInfo>,
  pageNum?: number,
  totalPages?: number
): string {
  const rightText =
    pageNum && totalPages
      ? `Page ${pageNum} of ${totalPages}`
      : `${company.showPoweredBy ? company.companyPoweredBy : "Verified System Document"}`;
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;border-top:1.5px solid #cbd5e1;padding-top:7px;margin-top:auto;font-size:8.5px;color:#64748b;">
      <div style="font-weight:600;">
        ${escapePdfHtml(company.companyName)} • ${escapePdfHtml(company.companyAddress)} • ${escapePdfHtml(company.companyPhone)}
      </div>
      <div style="font-weight:700;color:#334155;" class="font-mono">
        ${escapePdfHtml(rightText)}
      </div>
    </div>
  `;
}

function getBasePdfCss(orientation: "portrait" | "landscape"): string {
  const widthPx = orientation === "landscape" ? 1123 : 794;
  return `
    <style>
      @import url('https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&family=Noto+Sans+Bengali:wght@400;500;600;700&family=Inter:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@400;500;600;700&display=swap');

      * {
        box-sizing: border-box;
      }
      .pdf-root-wrapper {
        font-family: 'Hind Siliguri', 'Noto Sans Bengali', 'Inter', system-ui, -apple-system, sans-serif;
        color: #0f172a;
        background: #ffffff;
        width: ${widthPx}px;
        -webkit-font-smoothing: antialiased;
      }
      .pdf-root-wrapper * {
        font-family: 'Hind Siliguri', 'Noto Sans Bengali', 'Inter', system-ui, -apple-system, sans-serif;
      }
      .pdf-root-wrapper .font-mono,
      .pdf-root-wrapper .font-mono * {
        font-family: 'JetBrains Mono', 'Hind Siliguri', 'Noto Sans Bengali', monospace !important;
      }
      .pdf-root-wrapper table {
        width: 100%;
        border-collapse: collapse;
        background: rgba(255, 255, 255, 0.78);
      }
      .pdf-root-wrapper th,
      .pdf-root-wrapper td {
        padding: 6px 8px;
        text-align: left;
        font-size: 10px;
        line-height: 1.4;
        border: 1px solid #cbd5e1;
        vertical-align: middle;
        word-break: break-word;
      }
      .pdf-root-wrapper th {
        background-color: #0f172a;
        color: #ffffff;
        font-weight: 700;
        text-transform: uppercase;
        font-size: 9px;
        letter-spacing: 0.35px;
      }
      .pdf-root-wrapper tbody tr:nth-child(even) {
        background-color: rgba(248, 250, 252, 0.85);
      }
      .pdf-root-wrapper tbody tr:nth-child(odd) {
        background-color: rgba(255, 255, 255, 0.82);
      }
    </style>
  `;
}

async function waitForFontsAndImages(root: HTMLElement): Promise<void> {
  if (document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore
    }
  }
  const imgs = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          const done = () => resolve();
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
          window.setTimeout(done, 1500);
        })
    )
  );
  await new Promise((r) => setTimeout(r, 150));
}

function renderCellHtml(cell: PdfCellInput, col?: PdfTableColumn, isTotal = false): string {
  if (cell === null || cell === undefined) {
    return `<td style="text-align:${col?.align || "left"};">—</td>`;
  }
  if (typeof cell === "string" || typeof cell === "number") {
    return `<td style="text-align:${col?.align || "left"};${isTotal ? "font-weight:800;" : ""}" class="${col?.mono ? "font-mono" : ""}">${escapePdfHtml(cell)}</td>`;
  }
  const align = cell.align || col?.align || "left";
  const isMono = cell.mono ?? col?.mono ?? false;
  const colorStyle = cell.color ? `color:${cell.color};` : "";
  const bgStyle = cell.bg ? `background-color:${cell.bg};` : "";
  const weightStyle = cell.bold || isTotal ? "font-weight:800;" : "";
  const sub = cell.subtext
    ? `<div style="font-size:8.5px;color:#64748b;font-weight:500;margin-top:1px;">${escapePdfHtml(cell.subtext)}</div>`
    : "";
  return `<td style="text-align:${align};${colorStyle}${bgStyle}${weightStyle}" class="${isMono ? "font-mono" : ""}">${escapePdfHtml(cell.text)}${sub}</td>`;
}

function buildTableHtml(section: PdfTableSection, rowsSubset: PdfCellInput[][], includeTotals: boolean): string {
  const accent = section.accentColor || "#0f172a";
  const headerCells = section.columns
    .map(
      (c) =>
        `<th style="background-color:${accent};color:#ffffff;text-align:${c.align || "left"};${c.width ? `width:${c.width};` : ""}">${escapePdfHtml(c.header)}</th>`
    )
    .join("");

  const bodyHtml =
    rowsSubset.length > 0
      ? rowsSubset
          .map(
            (row) =>
              `<tr>${row.map((cell, idx) => renderCellHtml(cell, section.columns[idx])).join("")}</tr>`
          )
          .join("")
      : `<tr><td colspan="${Math.max(1, section.columns.length)}" style="text-align:center;color:#64748b;padding:16px;font-style:italic;">${escapePdfHtml(section.emptyMessage || "No records found in selected criteria.")}</td></tr>`;

  const totalsHtml =
    includeTotals && section.totalsRow
      ? `<tfoot><tr style="background-color:#f1f5f9;border-top:2px solid #475569;">${section.totalsRow
          .map((cell, idx) => renderCellHtml(cell, section.columns[idx], true))
          .join("")}</tr></tfoot>`
      : "";

  return `
    <table>
      <thead><tr>${headerCells}</tr></thead>
      <tbody>${bodyHtml}</tbody>
      ${totalsHtml}
    </table>
  `;
}

/**
 * Exports a structured executive Company Pad PDF with true multi-page pagination,
 * repeating table headers, centered company pad watermark on every page,
 * company letterhead (logo, name, address, phone, email), optional Supplier/Customer details,
 * and crisp Bengali + English typography.
 */
export async function exportStructuredPdf(config: StructuredPdfConfig): Promise<void> {
  const orientation = config.orientation || "portrait";
  const pageWidthPx = orientation === "landscape" ? 1123 : 794;
  const pageHeightPx = orientation === "landscape" ? 794 : 1123;
  const padMarginX = 30;
  const padMarginTop = 26;
  const padMarginBottom = 24;
  const contentWidthPx = pageWidthPx - padMarginX * 2;
  // Footer reserve ~34px
  const page1BodyMaxPx = pageHeightPx - padMarginTop - padMarginBottom - 36;
  const contHeaderEstPx = 56;
  const contBodyMaxPx = pageHeightPx - padMarginTop - padMarginBottom - 36 - contHeaderEstPx;

  const company = await resolveCompanyPadInfo(config.company);
  const accent = config.accentColor || "#0284c7";

  const padHeaderHtml = buildCompanyPadHeaderHtml(company, {
    title: config.title,
    subtitle: config.subtitle,
    docType: config.docType,
    accentColor: accent,
    metaRight: config.metaRight,
  });

  let partySectionHtml = "";
  if (config.partyDetails && config.secondaryDetails) {
    partySectionHtml = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
        <div>${buildPartyDetailsHtml(config.partyDetails)}</div>
        <div>${buildPartyDetailsHtml(config.secondaryDetails)}</div>
      </div>
    `;
  } else if (config.partyDetails) {
    partySectionHtml = buildPartyDetailsHtml(config.partyDetails);
  } else if (config.secondaryDetails) {
    partySectionHtml = buildPartyDetailsHtml(config.secondaryDetails);
  }

  let kpiHtml = "";
  if (config.kpis && config.kpis.length > 0) {
    const cols = Math.min(config.kpis.length, 4);
    const cardsHtml = config.kpis
      .map((k) => {
        const s = getToneStyles(k.tone);
        return `
          <div style="background:${s.bg};border:1px solid ${s.border};border-top:3px solid ${s.top};border-radius:8px;padding:9px 11px;">
            <div style="font-size:8.5px;font-weight:800;color:${s.label};text-transform:uppercase;letter-spacing:0.4px;">${escapePdfHtml(k.label)}</div>
            <div style="font-size:14px;font-weight:900;color:${s.val};margin-top:3px;word-break:break-word;" class="font-mono">${escapePdfHtml(k.value)}</div>
            ${k.subtext ? `<div style="font-size:8.5px;color:#64748b;margin-top:2px;">${escapePdfHtml(k.subtext)}</div>` : ""}
          </div>
        `;
      })
      .join("");
    kpiHtml = `<div style="display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:10px;margin-bottom:14px;">${cardsHtml}</div>`;
  }

  const notesHtml = config.notes
    ? `<div style="background:rgba(248,250,252,0.9);border:1px solid #cbd5e1;border-left:4px solid ${accent};border-radius:6px;padding:9px 12px;font-size:10px;color:#334155;margin-top:12px;">
        <strong>Remarks / Notes:</strong> ${escapePdfHtml(config.notes)}
      </div>`
    : "";

  const signaturesHtml = config.showSignatures
    ? `<div style="display:flex;justify-content:space-between;margin-top:34px;padding:0 16px;">
        <div style="width:190px;text-align:center;border-top:1.5px solid #94a3b8;padding-top:5px;font-size:9.5px;font-weight:700;color:#475569;">
          ${escapePdfHtml(config.signatureLeft || "Prepared By / প্রস্তুতকারক")}
        </div>
        <div style="width:190px;text-align:center;border-top:1.5px solid #94a3b8;padding-top:5px;font-size:9.5px;font-weight:700;color:#475569;">
          ${escapePdfHtml(config.signatureRight || "Authorized Signature / অনুমোদিত স্বাক্ষর")}
        </div>
      </div>`
    : "";

  // Measurement stage: measure each discrete block & table row
  const measureHost = document.createElement("div");
  measureHost.className = "pdf-root-wrapper";
  measureHost.style.position = "fixed";
  measureHost.style.left = "-99999px";
  measureHost.style.top = "0";
  measureHost.style.width = `${contentWidthPx}px`;
  measureHost.style.zIndex = "-9999";

  const tableSections = config.tables || [];
  const customBlocks = config.customHtmlBlocks || [];

  measureHost.innerHTML =
    getBasePdfCss(orientation) +
    `<div id="m-header">${padHeaderHtml}</div>` +
    `<div id="m-party">${partySectionHtml}</div>` +
    `<div id="m-kpi">${kpiHtml}</div>` +
    tableSections
      .map(
        (sec, sIdx) => `
      <div id="m-sec-${sIdx}">
        ${
          sec.title
            ? `<div id="m-sec-title-${sIdx}" style="margin:6px 0 6px;display:flex;justify-content:space-between;align-items:baseline;">
                <span style="font-size:11px;font-weight:800;color:#0f172a;text-transform:uppercase;letter-spacing:0.4px;border-left:3.5px solid ${sec.accentColor || accent};padding-left:8px;">${escapePdfHtml(sec.title)}</span>
                ${sec.subtitle ? `<span style="font-size:9.5px;color:#64748b;font-weight:600;">${escapePdfHtml(sec.subtitle)}</span>` : ""}
              </div>`
            : ""
        }
        ${buildTableHtml(sec, sec.rows, Boolean(sec.totalsRow))}
      </div>
    `
      )
      .join("") +
    customBlocks.map((b, i) => `<div id="m-custom-${i}" style="margin-top:12px;">${b}</div>`).join("") +
    `<div id="m-notes">${notesHtml}</div>` +
    `<div id="m-sigs">${signaturesHtml}</div>`;

  document.body.appendChild(measureHost);

  try {
    await waitForFontsAndImages(measureHost);

    const getHeight = (el: Element | null) =>
      el ? Math.ceil(el.getBoundingClientRect().height) : 0;

    // Build discrete page HTML arrays
    const pagesContent: string[] = [];
    let currentHtml = "";
    let currentHeight = 0;
    let isPageOne = true;

    const maxBodyHeight = () => (isPageOne ? page1BodyMaxPx : contBodyMaxPx);

    const flushPage = () => {
      pagesContent.push(currentHtml);
      currentHtml = "";
      currentHeight = 0;
      isPageOne = false;
    };

    const appendBlock = (html: string, h: number) => {
      if (!html.trim()) return;
      if (currentHeight > 0 && currentHeight + h > maxBodyHeight()) {
        flushPage();
      }
      currentHtml += html;
      currentHeight += h + 6;
    };

    // Page 1 header, party box, KPIs
    const headerH = getHeight(measureHost.querySelector("#m-header"));
    currentHtml += padHeaderHtml;
    currentHeight += headerH + 6;

    const partyH = getHeight(measureHost.querySelector("#m-party"));
    if (partyH > 0) appendBlock(partySectionHtml, partyH);

    const kpiH = getHeight(measureHost.querySelector("#m-kpi"));
    if (kpiH > 0) appendBlock(kpiHtml, kpiH);

    // Tables with per-row pagination + repeating thead
    for (let sIdx = 0; sIdx < tableSections.length; sIdx++) {
      const sec = tableSections[sIdx];
      const secEl = measureHost.querySelector(`#m-sec-${sIdx}`);
      if (!secEl) continue;

      const titleEl = measureHost.querySelector(`#m-sec-title-${sIdx}`);
      const titleH = getHeight(titleEl);
      const titleHtml = titleEl ? titleEl.outerHTML : "";

      const theadEl = secEl.querySelector("thead");
      const theadH = getHeight(theadEl) || 26;
      const trEls = Array.from(secEl.querySelectorAll("tbody tr"));
      const tfootEl = secEl.querySelector("tfoot");
      const tfootH = getHeight(tfootEl);

      if (sec.rows.length === 0) {
        const emptyTableHtml = `${titleHtml}${buildTableHtml(sec, [], false)}`;
        appendBlock(emptyTableHtml, titleH + theadH + 46);
        continue;
      }

      let rowStart = 0;
      let firstChunkOfSection = true;

      while (rowStart < sec.rows.length) {
        const prefixH = (firstChunkOfSection ? titleH : 0) + theadH;
        if (currentHeight > 0 && currentHeight + prefixH + getHeight(trEls[rowStart]) > maxBodyHeight()) {
          flushPage();
        }

        const available = maxBodyHeight() - currentHeight - prefixH;
        let used = 0;
        let rowEnd = rowStart;

        while (rowEnd < sec.rows.length) {
          const rH = Math.max(20, getHeight(trEls[rowEnd]));
          const isLastRow = rowEnd === sec.rows.length - 1;
          const extraFoot = isLastRow ? tfootH : 0;
          if (rowEnd > rowStart && used + rH + extraFoot > available) {
            break;
          }
          used += rH;
          rowEnd++;
        }

        // Ensure at least 1 row if a single row is tall
        if (rowEnd === rowStart) {
          used += Math.max(24, getHeight(trEls[rowStart]));
          rowEnd++;
        }

        const includeTotals = rowEnd === sec.rows.length && Boolean(sec.totalsRow);
        const chunkTitle = firstChunkOfSection
          ? titleHtml
          : sec.title
            ? `<div style="margin:2px 0 5px;font-size:9.5px;font-weight:700;color:#64748b;text-transform:uppercase;">${escapePdfHtml(sec.title)} (Continued)</div>`
            : "";
        const chunkHtml = `<div style="margin-bottom:10px;">${chunkTitle}${buildTableHtml(
          sec,
          sec.rows.slice(rowStart, rowEnd),
          includeTotals
        )}</div>`;

        currentHtml += chunkHtml;
        currentHeight += prefixH + used + (includeTotals ? tfootH : 0) + 12;

        rowStart = rowEnd;
        firstChunkOfSection = false;

        if (rowStart < sec.rows.length) {
          flushPage();
        }
      }
    }

    // Custom HTML blocks (e.g., Global Ledger Summary, Reconciliation Box)
    for (let i = 0; i < customBlocks.length; i++) {
      const el = measureHost.querySelector(`#m-custom-${i}`);
      const h = getHeight(el);
      appendBlock(`<div style="margin-top:10px;">${customBlocks[i]}</div>`, h);
    }

    // Notes & Signatures
    const notesH = getHeight(measureHost.querySelector("#m-notes"));
    if (notesH > 0) appendBlock(notesHtml, notesH);

    const sigsH = getHeight(measureHost.querySelector("#m-sigs"));
    if (sigsH > 0) appendBlock(signaturesHtml, sigsH);

    if (currentHtml.trim()) {
      pagesContent.push(currentHtml);
    }

    // Now render each discrete A4 page cleanly and capture page-by-page
    const totalPages = Math.max(1, pagesContent.length);
    const pdf = new jsPDF(orientation === "landscape" ? "l" : "p", "mm", "a4");
    const pdfW = pdf.internal.pageSize.getWidth();
    const pdfH = pdf.internal.pageSize.getHeight();

    const renderHost = document.createElement("div");
    renderHost.className = "pdf-root-wrapper";
    renderHost.style.position = "fixed";
    renderHost.style.left = "-99999px";
    renderHost.style.top = "0";
    renderHost.style.width = `${pageWidthPx}px`;
    renderHost.style.backgroundColor = "#ffffff";
    renderHost.style.zIndex = "-9999";

    document.body.appendChild(renderHost);

    try {
      for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
        const runningHeader =
          pageIdx > 0
            ? buildMiniRunningHeaderHtml(company, config.title, config.subtitle, accent)
            : "";

        renderHost.innerHTML =
          getBasePdfCss(orientation) +
          `
          <div style="position:relative;width:${pageWidthPx}px;height:${pageHeightPx}px;background:#ffffff;padding:${padMarginTop}px ${padMarginX}px ${padMarginBottom}px;display:flex;flex-direction:column;overflow:hidden;">
            <div style="position:absolute;inset:10px;border:1px solid #e2e8f0;border-radius:6px;pointer-events:none;z-index:1;"></div>
            ${buildWatermarkLayerHtml(company)}
            <div style="position:relative;z-index:2;display:flex;flex-direction:column;flex:1;min-height:0;">
              ${runningHeader}
              <div style="flex:1;">${pagesContent[pageIdx]}</div>
              ${buildPadFooterHtml(company, pageIdx + 1, totalPages)}
            </div>
          </div>
          `;

        await waitForFontsAndImages(renderHost);

        const canvas = await html2canvas(renderHost, {
          scale: 2,
          useCORS: true,
          logging: false,
          backgroundColor: "#ffffff",
          width: pageWidthPx,
          height: pageHeightPx,
          windowWidth: pageWidthPx,
        });

        const imgData = canvas.toDataURL("image/jpeg", 0.96);
        if (pageIdx > 0) pdf.addPage();
        pdf.addImage(imgData, "JPEG", 0, 0, pdfW, pdfH);
      }
    } finally {
      if (document.body.contains(renderHost)) {
        document.body.removeChild(renderHost);
      }
    }

    const cleanFileName = config.fileName.endsWith(".pdf") ? config.fileName : `${config.fileName}.pdf`;
    pdf.save(cleanFileName);
  } catch (err) {
    console.error("Structured PDF export failed:", err);
    throw err;
  } finally {
    if (document.body.contains(measureHost)) {
      document.body.removeChild(measureHost);
    }
  }
}

/**
 * Exports custom HTML markup to PDF with full Bengali & English Unicode support,
 * Company Pad letterhead (when padHeader is provided or default pad wrapper requested),
 * centered background Company Pad watermark, and row-boundary-safe multi-page A4 splitting.
 */
export async function exportHtmlToPdf(
  htmlMarkup: string,
  fileName: string,
  options?: ExportHtmlPdfOptions
): Promise<void> {
  const orientation = options?.orientation || "portrait";
  const pageWidthPx = orientation === "landscape" ? 1123 : 800;
  const pageHeightPx = orientation === "landscape" ? 794 : 1131;
  const includeWatermark = options?.includeWatermark ?? true;
  const includePadFrame = options?.includePadFrame ?? true;

  const company = await resolveCompanyPadInfo(options?.company);

  const container = document.createElement("div");
  container.className = "pdf-root-wrapper";
  container.style.position = "fixed";
  container.style.left = "-99999px";
  container.style.top = "0";
  container.style.width = `${pageWidthPx}px`;
  container.style.backgroundColor = "#ffffff";
  container.style.color = "#0f172a";
  container.style.padding = "28px 30px";
  container.style.boxSizing = "border-box";
  container.style.zIndex = "-9999";
  container.style.minHeight = `${pageHeightPx}px`;

  const padHeaderHtml = options?.padHeader ? buildCompanyPadHeaderHtml(company, options.padHeader) : "";
  const partyHtml = options?.partyDetails ? buildPartyDetailsHtml(options.partyDetails) : "";
  const watermarkHtml = includeWatermark
    ? `<div aria-hidden="true" style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none;z-index:0;overflow:hidden;padding:40px;">
        ${company.companyLogoUrl ? `<img src="${company.companyLogoUrl}" alt="" style="width:200px;height:200px;object-fit:contain;opacity:0.055;filter:grayscale(35%);" />` : ""}
        <div style="margin-top:10px;font-size:26px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:#0f172a;opacity:0.04;text-align:center;transform:rotate(-18deg);max-width:85%;">
          ${escapePdfHtml(company.companyName)}
        </div>
      </div>`
    : "";

  const padFooterHtml = includePadFrame
    ? `<div class="pdf-keep-together" style="margin-top:24px;padding-top:8px;border-top:1.5px solid #cbd5e1;display:flex;justify-content:space-between;align-items:center;font-size:8.5px;color:#64748b;">
        <span><strong>${escapePdfHtml(company.companyName)}</strong> • ${escapePdfHtml(company.companyAddress)} • ${escapePdfHtml(company.companyPhone)}</span>
        <span class="font-mono">${escapePdfHtml(company.showPoweredBy ? company.companyPoweredBy : "Verified System Document")}</span>
      </div>`
    : "";

  container.innerHTML =
    getBasePdfCss(orientation) +
    `
    <div style="position:relative;min-height:${pageHeightPx - 56}px;display:flex;flex-direction:column;">
      ${watermarkHtml}
      <div style="position:relative;z-index:2;flex:1;display:flex;flex-direction:column;">
        ${padHeaderHtml}
        ${partyHtml}
        <div style="flex:1;">${htmlMarkup}</div>
        ${padFooterHtml}
      </div>
    </div>
    `;

  document.body.appendChild(container);

  try {
    await waitForFontsAndImages(container);

    // Compute safe vertical cut boundaries in CSS px so no table row or signature block is split in half
    const containerRect = container.getBoundingClientRect();
    const atomicEls = Array.from(
      container.querySelectorAll("tr, .pdf-keep-together, .pdf-card")
    ) as HTMLElement[];

    const boxes = atomicEls
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          top: Math.max(0, r.top - containerRect.top),
          bottom: Math.max(0, r.bottom - containerRect.top),
          height: r.height,
        };
      })
      .filter((b) => b.height > 4 && b.height < pageHeightPx * 0.75)
      .sort((a, b) => a.top - b.top);

    const totalCssH = container.scrollHeight;
    const breakYs: number[] = [0];
    let curStart = 0;

    while (curStart + pageHeightPx < totalCssH - 8) {
      const idealCut = curStart + pageHeightPx - 24;
      let safeCut = idealCut;
      for (const box of boxes) {
        if (box.top < idealCut && box.bottom > idealCut) {
          if (box.top > curStart + 120) {
            safeCut = Math.floor(box.top) - 4;
          }
          break;
        }
      }
      if (safeCut <= curStart + 100) {
        safeCut = curStart + pageHeightPx;
      }
      breakYs.push(safeCut);
      curStart = safeCut;
    }
    breakYs.push(totalCssH);

    const scale = 2;
    const canvas = await html2canvas(container, {
      scale,
      useCORS: true,
      logging: false,
      backgroundColor: "#ffffff",
      windowWidth: pageWidthPx,
    });

    const pdf = new jsPDF(orientation === "landscape" ? "l" : "p", "mm", "a4");
    const pdfWidthMm = pdf.internal.pageSize.getWidth();
    const pdfHeightMm = pdf.internal.pageSize.getHeight();
    const pxToCanvasRatio = canvas.width / container.offsetWidth;

    for (let i = 0; i < breakYs.length - 1; i++) {
      const yStartCanvas = Math.round(breakYs[i] * pxToCanvasRatio);
      const yEndCanvas = Math.min(canvas.height, Math.round(breakYs[i + 1] * pxToCanvasRatio));
      const sliceHeightCanvas = Math.max(1, yEndCanvas - yStartCanvas);

      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = canvas.width;
      pageCanvas.height = Math.round(pageHeightPx * pxToCanvasRatio);
      const ctx = pageCanvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        ctx.drawImage(
          canvas,
          0,
          yStartCanvas,
          canvas.width,
          sliceHeightCanvas,
          0,
          0,
          canvas.width,
          sliceHeightCanvas
        );
      }

      const sliceImg = pageCanvas.toDataURL("image/jpeg", 0.96);
      if (i > 0) pdf.addPage();
      pdf.addImage(sliceImg, "JPEG", 0, 0, pdfWidthMm, pdfHeightMm);

      // Subtle Pad outer border + page counter in corner
      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.35);
      pdf.rect(4, 4, pdfWidthMm - 8, pdfHeightMm - 8);
      if (breakYs.length - 1 > 1) {
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(7.5);
        pdf.setTextColor(100, 116, 139);
        pdf.text(`Page ${i + 1} / ${breakYs.length - 1}`, pdfWidthMm - 10, pdfHeightMm - 6, {
          align: "right",
        });
      }
    }

    const cleanFileName = fileName.endsWith(".pdf") ? fileName : `${fileName}.pdf`;
    pdf.save(cleanFileName);
  } catch (err) {
    console.error("PDF export failed:", err);
  } finally {
    if (document.body.contains(container)) {
      document.body.removeChild(container);
    }
  }
}
