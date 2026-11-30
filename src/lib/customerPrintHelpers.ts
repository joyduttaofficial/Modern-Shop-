import { escapePdfHtml, PdfCompanyInfo, resolveCompanyPadInfo } from "@/src/lib/pdfExport";

/**
 * Opens a crisp white printable HTML document with reliable popup + hidden-iframe fallback
 * so printing works smoothly even inside iframes or when popup blockers are active.
 */
export async function printHtmlWithCompanyPad(
  fullHtmlDocument: string,
  title = "Print Document"
): Promise<void> {
  const popup = window.open("", "_blank", "width=900,height=720");
  if (popup) {
    popup.document.open();
    popup.document.write(fullHtmlDocument);
    popup.document.close();
    popup.document.title = title;
    return;
  }

  // Fallback: hidden iframe print (never triggers popup blocker or window.alert)
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentWindow?.document;
  if (!iframeDoc) {
    document.body.removeChild(iframe);
    return;
  }

  // Strip embedded window.onload print script to avoid double print; trigger cleanly from parent
  const cleanHtml = fullHtmlDocument.replace(/<script[\s\S]*?<\/script>/gi, "");
  iframeDoc.open();
  iframeDoc.write(cleanHtml);
  iframeDoc.close();

  window.setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        if (document.body.contains(iframe)) {
          document.body.removeChild(iframe);
        }
      }, 1500);
    }
  }, 400);
}

/**
 * Resolves full Company Pad HTML header (Logo, Company Name, Tagline, Address, Phone, Email)
 * for thermal/A4 print views with crisp Bengali & English typography.
 */
export async function buildPrintableCompanyBannerHtml(
  overrides?: PdfCompanyInfo,
  options?: {
    docBadge?: string;
    subtitle?: string;
    compact?: boolean;
    accentColor?: string;
  }
): Promise<{ company: Required<PdfCompanyInfo>; headerHtml: string; footerHtml: string }> {
  const company = await resolveCompanyPadInfo(overrides);
  const accent = options?.accentColor || "#0f172a";
  const compact = Boolean(options?.compact);

  const logoHtml = company.companyLogoUrl
    ? `<img src="${company.companyLogoUrl}" alt="${escapePdfHtml(company.companyName)}" style="width:${compact ? 44 : 56}px;height:${compact ? 44 : 56}px;object-fit:contain;display:block;border-radius:8px;background:#ffffff;padding:3px;border:1px solid #e2e8f0;" />`
    : "";

  const headerHtml = compact
    ? `
      <div style="text-align:center;border-bottom:2px dashed #94a3b8;padding-bottom:10px;margin-bottom:10px;">
        ${logoHtml ? `<div style="display:flex;justify-content:center;margin-bottom:6px;">${logoHtml}</div>` : ""}
        <div style="font-size:17px;font-weight:900;text-transform:uppercase;color:#0f172a;line-height:1.2;">${escapePdfHtml(company.companyName)}</div>
        ${company.companyTagline ? `<div style="font-size:10.5px;font-weight:600;color:#475569;margin-top:2px;">${escapePdfHtml(company.companyTagline)}</div>` : ""}
        <div style="font-size:10.5px;color:#475569;margin-top:3px;line-height:1.4;">
          <div>${escapePdfHtml(company.companyAddress)}</div>
          <div>ফোন: ${escapePdfHtml(company.companyPhone)}${company.companyEmail ? ` • ${escapePdfHtml(company.companyEmail)}` : ""}</div>
        </div>
        ${options?.docBadge ? `<div style="display:inline-block;background:${accent};color:#ffffff;padding:3px 10px;border-radius:4px;font-size:10px;font-weight:800;margin-top:6px;letter-spacing:0.4px;">${escapePdfHtml(options.docBadge)}</div>` : ""}
        ${options?.subtitle ? `<div style="font-size:10px;color:#475569;margin-top:3px;font-weight:600;">${escapePdfHtml(options.subtitle)}</div>` : ""}
      </div>
    `
    : `
      <div style="margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:14px;padding:14px 18px;background:#0f172a;color:#ffffff;border-radius:10px 10px 0 0;">
          <div style="display:flex;align-items:center;gap:14px;min-width:0;flex:1;">
            ${logoHtml ? `<div style="flex-shrink:0;">${logoHtml}</div>` : ""}
            <div style="min-width:0;">
              <div style="font-size:20px;font-weight:900;letter-spacing:0.3px;line-height:1.2;color:#ffffff;">${escapePdfHtml(company.companyName)}</div>
              ${company.companyTagline ? `<div style="font-size:11px;font-weight:600;color:#bae6fd;margin-top:2px;">${escapePdfHtml(company.companyTagline)}</div>` : ""}
              <div style="font-size:10px;color:#cbd5e1;margin-top:4px;line-height:1.45;">
                📍 ${escapePdfHtml(company.companyAddress)} | 📞 ${escapePdfHtml(company.companyPhone)}${company.companyEmail ? ` | ✉ ${escapePdfHtml(company.companyEmail)}` : ""}
              </div>
            </div>
          </div>
          <div style="text-align:right;flex-shrink:0;">
            ${options?.docBadge ? `<div style="display:inline-block;background:${accent};color:#ffffff;padding:3px 10px;border-radius:5px;font-size:9.5px;font-weight:800;letter-spacing:0.6px;text-transform:uppercase;margin-bottom:4px;">${escapePdfHtml(options.docBadge)}</div>` : ""}
            ${options?.subtitle ? `<div style="font-size:11px;font-weight:700;color:#ffffff;">${escapePdfHtml(options.subtitle)}</div>` : ""}
          </div>
        </div>
        <div style="height:3px;background:${accent};"></div>
      </div>
    `;

  const footerHtml = `
    <div style="margin-top:16px;padding-top:8px;border-top:1px dashed #cbd5e1;text-align:center;font-size:9.5px;color:#64748b;">
      <div><strong>${escapePdfHtml(company.companyName)}</strong> • ${escapePdfHtml(company.companyAddress)} • ${escapePdfHtml(company.companyPhone)}</div>
      ${company.showPoweredBy ? `<div style="font-size:8.5px;margin-top:2px;font-family:monospace;">${escapePdfHtml(company.companyPoweredBy)}</div>` : ""}
    </div>
  `;

  return { company, headerHtml, footerHtml };
}
