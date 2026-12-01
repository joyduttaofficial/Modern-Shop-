import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { translateUiString, toBanglaDigits, toEnglishDigits } from "@/src/lib/i18nDictionary";

export type Language = "en" | "bn";

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: string) => string;
  translateValue: (text: string) => string;
  formatNumber: (num: number | string) => string;
  formatDate: (dateStr: string | Date | undefined) => string;
  formatCurrency: (amount: number) => string;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

const MONTHS_BN: Record<string, string> = {
  January: "জানুয়ারি",
  February: "ফেব্রুয়ারি",
  March: "মার্চ",
  April: "এপ্রিল",
  May: "মে",
  June: "জুন",
  July: "জুলাই",
  August: "আগস্ট",
  September: "সেপ্টেম্বর",
  October: "অক্টোবর",
  November: "নভেম্বর",
  December: "ডিসেম্বর",
};

const DAYS_BN: Record<string, string> = {
  Sunday: "রবিবার",
  Monday: "সোমবার",
  Tuesday: "মঙ্গলবার",
  Wednesday: "বুধবার",
  Thursday: "বৃহস্পতিবার",
  Friday: "শুক্রবার",
  Saturday: "শনিবার",
};

// WeakMaps preserve original source strings across live EN <-> BN switches without reload
const textRecordMap = new WeakMap<Text, { source: string; rendered: string }>();
const inlineTextGroupMap = new WeakMap<Element, { sourceParts: string[]; renderedParts: string[] }>();
const attrRecordMap = new WeakMap<Element, Record<string, { source: string; rendered: string }>>();

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "INPUT", "TEXTAREA", "CODE", "PRE"]);
const TRANSLATABLE_ATTRS = ["placeholder", "title", "aria-label"] as const;

function shouldSkipElement(el: Element | null): boolean {
  if (!el) return false;
  if (SKIP_TAGS.has(el.tagName?.toUpperCase())) return true;
  if ((el as HTMLElement).isContentEditable) return true;
  if (el.closest('[data-no-translate="true"], [contenteditable="true"], code, pre')) {
    return true;
  }
  return false;
}

function getInlineTextNodes(el: Element): Text[] | null {
  if (el.children.length > 0) return null;
  const textNodes: Text[] = [];
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType === Node.TEXT_NODE) {
      textNodes.push(child as Text);
    } else if (child.nodeType !== Node.COMMENT_NODE) {
      return null;
    }
  }
  return textNodes.length > 1 ? textNodes : null;
}

function translateInlineTextGroup(el: Element, textNodes: Text[], language: Language) {
  if (shouldSkipElement(el)) return;

  const currentParts = textNodes.map((n) => n.nodeValue ?? "");
  const joinedCurrent = currentParts.join("");
  if (!joinedCurrent.trim()) return;

  const prev = inlineTextGroupMap.get(el);
  let sourceParts: string[];

  if (prev && prev.renderedParts.length === currentParts.length) {
    sourceParts = currentParts.map((part, idx) =>
      part === prev.renderedParts[idx] ? prev.sourceParts[idx] : part
    );
  } else {
    sourceParts = currentParts;
  }

  const sourceJoined = sourceParts.join("");
  const target = translateUiString(sourceJoined, language);

  if (target !== joinedCurrent) {
    if (textNodes[0].nodeValue !== target) {
      textNodes[0].nodeValue = target;
    }
    for (let i = 1; i < textNodes.length; i++) {
      if (textNodes[i].nodeValue !== "") {
        textNodes[i].nodeValue = "";
      }
    }
    inlineTextGroupMap.set(el, {
      sourceParts,
      renderedParts: [target, ...textNodes.slice(1).map(() => "")],
    });
  } else {
    inlineTextGroupMap.set(el, {
      sourceParts,
      renderedParts: currentParts,
    });
  }
}

function translateTextNode(node: Text, language: Language) {
  const parentEl = node.parentElement;
  if (shouldSkipElement(parentEl)) return;

  if (parentEl) {
    const groupNodes = getInlineTextNodes(parentEl);
    if (groupNodes) {
      translateInlineTextGroup(parentEl, groupNodes, language);
      return;
    }
  }

  const current = node.nodeValue ?? "";
  if (!current.trim()) return;

  const prev = textRecordMap.get(node);
  const source = prev && current === prev.rendered ? prev.source : current;
  const target = translateUiString(source, language);

  if (current !== target) {
    node.nodeValue = target;
  }
  textRecordMap.set(node, { source, rendered: target });
}

function translateElementAttrs(el: Element, language: Language) {
  const tagName = el.tagName?.toUpperCase();
  if (["SCRIPT", "STYLE", "NOSCRIPT", "CODE", "PRE"].includes(tagName)) return;
  if (el.closest('[data-no-translate="true"], [contenteditable="true"]')) return;

  let record = attrRecordMap.get(el);

  for (const attr of TRANSLATABLE_ATTRS) {
    if (attr === "placeholder" && tagName !== "INPUT" && tagName !== "TEXTAREA") {
      continue;
    }
    if (!el.hasAttribute(attr)) continue;
    const current = el.getAttribute(attr);
    if (!current || !current.trim()) continue;

    if (!record) {
      record = {};
      attrRecordMap.set(el, record);
    }

    const prev = record[attr];
    const source = prev && current === prev.rendered ? prev.source : current;
    const target = translateUiString(source, language);

    if (current !== target) {
      el.setAttribute(attr, target);
    }
    record[attr] = { source, rendered: target };
  }
}

function translateSubtree(root: Node, language: Language) {
  if (root.nodeType === Node.TEXT_NODE) {
    translateTextNode(root as Text, language);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;

  const el = root as Element;
  translateElementAttrs(el, language);

  if (shouldSkipElement(el)) return;

  const groupNodes = getInlineTextNodes(el);
  if (groupNodes) {
    translateInlineTextGroup(el, groupNodes, language);
    return;
  }

  const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let current: Node | null = walker.nextNode();
  while (current) {
    if (current.nodeType === Node.TEXT_NODE) {
      translateTextNode(current as Text, language);
    } else if (current.nodeType === Node.ELEMENT_NODE) {
      const childEl = current as Element;
      translateElementAttrs(childEl, language);
      const childGroup = !shouldSkipElement(childEl) ? getInlineTextNodes(childEl) : null;
      if (childGroup) {
        translateInlineTextGroup(childEl, childGroup, language);
      }
    }
    current = walker.nextNode();
  }
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(() => {
    try {
      const saved = localStorage.getItem("selected_language");
      return saved === "bn" ? "bn" : "en";
    } catch {
      return "en";
    }
  });

  const setLanguage = useCallback((lang: Language) => {
    try {
      localStorage.setItem("selected_language", lang);
    } catch {}
    if (typeof document !== "undefined") {
      document.documentElement.lang = lang;
    }
    setLanguageState(lang);
  }, []);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = language;
    }
  }, [language]);

  // Bidirectional non-destructive UI translation helper
  const t = useCallback(
    (key: string): string => {
      if (!key) return "";
      return translateUiString(key, language);
    },
    [language]
  );

  // Bidirectional value translation (handles categories, statuses, roles, and DB terms safely)
  const translateValue = useCallback(
    (text: string): string => {
      if (!text) return "";
      return translateUiString(text, language);
    },
    [language]
  );

  // Bidirectional digit conversion
  const formatNumber = useCallback(
    (num: number | string): string => {
      if (num === undefined || num === null) return "";
      const str = String(num);
      return language === "bn" ? toBanglaDigits(str) : toEnglishDigits(str);
    },
    [language]
  );

  // Currency formatter
  const formatCurrency = useCallback(
    (amount: number): string => {
      const safe = typeof amount === "number" && !isNaN(amount) ? amount : 0;
      const formattedAmount = new Intl.NumberFormat("en-US", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(safe);

      return language === "bn" ? `৳${toBanglaDigits(formattedAmount)}` : `৳${formattedAmount}`;
    },
    [language]
  );

  // Dynamic date localizer
  const formatDate = useCallback(
    (dateStr: string | Date | undefined): string => {
      if (!dateStr) return "";
      try {
        const d = typeof dateStr === "string" ? new Date(dateStr) : dateStr;
        if (isNaN(d.getTime())) return String(dateStr);

        const day = d.getDate();
        const year = d.getFullYear();

        const weekdaysEn = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
        const monthsEn = [
          "January", "February", "March", "April", "May", "June",
          "July", "August", "September", "October", "November", "December",
        ];

        const weekday = weekdaysEn[d.getDay()];
        const month = monthsEn[d.getMonth()];

        if (language === "bn") {
          const bnDay = toBanglaDigits(String(day));
          const bnYear = toBanglaDigits(String(year));
          const bnMonth = MONTHS_BN[month] || month;
          const bnWeekday = DAYS_BN[weekday] || weekday;
          return `${bnWeekday}, ${bnDay} ${bnMonth} ${bnYear}`;
        }
        return `${weekday}, ${month} ${day}, ${year}`;
      } catch {
        return String(dateStr);
      }
    },
    [language]
  );

  // Global bidirectional DOM translation engine (both EN -> BN and BN -> EN, zero reload needed)
  useEffect(() => {
    if (typeof document === "undefined" || !document.body) return;

    const observerConfig: MutationObserverInit = {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["placeholder", "title", "aria-label"],
    };

    const observer = new MutationObserver((mutations) => {
      observer.disconnect();
      try {
        for (const mutation of mutations) {
          if (mutation.type === "characterData") {
            translateTextNode(mutation.target as Text, language);
          } else if (mutation.type === "attributes" && mutation.target.nodeType === Node.ELEMENT_NODE) {
            translateElementAttrs(mutation.target as Element, language);
          } else if (mutation.type === "childList") {
            if (mutation.target.nodeType === Node.ELEMENT_NODE) {
              const targetEl = mutation.target as Element;
              const groupNodes = !shouldSkipElement(targetEl) ? getInlineTextNodes(targetEl) : null;
              if (groupNodes) {
                translateInlineTextGroup(targetEl, groupNodes, language);
                continue;
              }
            }
            mutation.addedNodes.forEach((node) => {
              translateSubtree(node, language);
            });
          }
        }
      } finally {
        observer.observe(document.body, observerConfig);
      }
    });

    // Initial full pass on current DOM
    translateSubtree(document.body, language);
    observer.observe(document.body, observerConfig);

    // Extra micro-pass after React settles async renders/portals
    const rafId = window.requestAnimationFrame(() => {
      observer.disconnect();
      try {
        translateSubtree(document.body, language);
      } finally {
        observer.observe(document.body, observerConfig);
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [language]);

  return (
    <LanguageContext.Provider
      value={{ language, setLanguage, t, translateValue, formatNumber, formatDate, formatCurrency }}
    >
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (context === undefined) {
    throw new Error("useLanguage must be used within a LanguageProvider");
  }
  return context;
};
