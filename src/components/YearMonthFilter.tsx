import React from "react";
import { Calendar } from "lucide-react";
import { cn, DATA_START_YEAR, getAvailableYears, MonthFilterValue } from "@/src/lib/utils";
import { useLanguage } from "@/src/contexts/LanguageContext";

const MONTHS_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const MONTHS_BN = [
  "জানুয়ারি",
  "ফেব্রুয়ারি",
  "মার্চ",
  "এপ্রিল",
  "মে",
  "জুন",
  "জুলাই",
  "আগস্ট",
  "সেপ্টেম্বর",
  "অক্টোবর",
  "নভেম্বর",
  "ডিসেম্বর",
];

interface YearMonthFilterProps {
  selectedYear: number;
  selectedMonth: MonthFilterValue;
  onYearChange: (year: number) => void;
  onMonthChange: (month: MonthFilterValue) => void;
  availableYears?: number[];
  showMonth?: boolean;
  compact?: boolean;
  className?: string;
}

export default function YearMonthFilter({
  selectedYear,
  selectedMonth,
  onYearChange,
  onMonthChange,
  availableYears,
  showMonth = true,
  compact = false,
  className,
}: YearMonthFilterProps) {
  const { language, formatNumber } = useLanguage();
  const isBn = language === "bn";
  const years = availableYears && availableYears.length > 0 ? availableYears : getAvailableYears([], DATA_START_YEAR);
  const monthLabels = isBn ? MONTHS_BN : MONTHS_EN;

  return (
    <div
      className={cn(
        "inline-flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl",
        compact ? "px-2.5 py-1.5" : "px-3 py-2",
        className
      )}
    >
      <div className="flex items-center gap-1.5">
        <Calendar className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 whitespace-nowrap">
          {isBn ? "বছর:" : "Year:"}
        </span>
        <select
          aria-label="Filter by Year"
          value={selectedYear}
          onChange={(e) => onYearChange(Number(e.target.value))}
          className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-extrabold text-slate-900 outline-none focus:border-emerald-600 cursor-pointer"
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {formatNumber(y)}
            </option>
          ))}
        </select>
      </div>

      {showMonth && (
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 whitespace-nowrap">
            {isBn ? "মাস:" : "Month:"}
          </span>
          <select
            aria-label="Filter by Month"
            value={selectedMonth}
            onChange={(e) => {
              const val = e.target.value;
              onMonthChange(val === "all" ? "all" : Number(val));
            }}
            className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 outline-none focus:border-emerald-600 cursor-pointer"
          >
            <option value="all">{isBn ? "সকল মাস" : "All Months"}</option>
            {monthLabels.map((label, idx) => (
              <option key={idx + 1} value={idx + 1}>
                {label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
