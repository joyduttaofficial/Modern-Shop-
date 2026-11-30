import { PricingAdjustmentMode } from "@/src/types";

export const round2 = (num: number): number => {
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
};

export interface PurchasePricingInput {
  quantity: number;
  unitPrice: number; // Base supplier purchase rate per unit
  transportType?: PricingAdjustmentMode;
  transportValue?: number; // Either fixed ৳ per unit OR % of base unitPrice
  profitType?: PricingAdjustmentMode;
  profitValue?: number; // Either fixed ৳ per unit OR % of landedUnitCost
}

export interface PurchasePricingResult {
  quantity: number;
  baseUnitPrice: number;
  transportType: PricingAdjustmentMode;
  transportValue: number;
  transportPerUnit: number;
  landedUnitCost: number;
  profitType: PricingAdjustmentMode;
  profitValue: number;
  profitPerUnit: number;
  sellingPrice: number;
  baseTotal: number;
  transportTotal: number;
  landedTotal: number;
  sellingTotal: number;
  profitTotal: number;
}

/**
 * Computes Landed Cost = Base Purchase + Transport (৳ or %),
 * and Auto Selling Price = Landed Cost + Profit Margin (৳ or %).
 */
export function calculatePurchaseItemPricing(input: PurchasePricingInput): PurchasePricingResult {
  const quantity = Math.max(0, Number(input.quantity) || 0);
  const baseUnitPrice = Math.max(0, Number(input.unitPrice) || 0);
  const transportType: PricingAdjustmentMode = input.transportType === "percent" ? "percent" : "amount";
  const transportValue = Math.max(0, Number(input.transportValue) || 0);
  const profitType: PricingAdjustmentMode = input.profitType === "percent" ? "percent" : "amount";
  const profitValue = Math.max(0, Number(input.profitValue) || 0);

  const transportPerUnit =
    transportType === "percent"
      ? round2((baseUnitPrice * transportValue) / 100)
      : round2(transportValue);

  const landedUnitCost = round2(baseUnitPrice + transportPerUnit);

  const profitPerUnit =
    profitType === "percent"
      ? round2((landedUnitCost * profitValue) / 100)
      : round2(profitValue);

  const sellingPrice = round2(landedUnitCost + profitPerUnit);

  const baseTotal = round2(quantity * baseUnitPrice);
  const transportTotal = round2(quantity * transportPerUnit);
  const landedTotal = round2(quantity * landedUnitCost);
  const sellingTotal = round2(quantity * sellingPrice);
  const profitTotal = round2(quantity * profitPerUnit);

  return {
    quantity,
    baseUnitPrice,
    transportType,
    transportValue,
    transportPerUnit,
    landedUnitCost,
    profitType,
    profitValue,
    profitPerUnit,
    sellingPrice,
    baseTotal,
    transportTotal,
    landedTotal,
    sellingTotal,
    profitTotal,
  };
}

/**
 * Traditional Bangladesh Cloth Measure Standard:
 * 1 গজ (Yard) = 16 গিরা (Gira)
 */
export const GIRA_PER_YARD = 16;

export function isClothUnit(unit?: string): boolean {
  const u = (unit || "").trim().toLowerCase();
  return u === "yard" || u === "meter" || u === "roll" || u === "গজ" || u === "মিটার";
}

export function getUnitLabelBn(unit?: string): string {
  const map: Record<string, string> = {
    Yard: "গজ",
    Meter: "মিটার",
    Roll: "রোল",
    Piece: "পিস",
    Pair: "জোড়া",
    Dozen: "ডজন",
  };
  return (unit && map[unit]) || unit || "পিস";
}

export interface ClothMeasureInput {
  measureMode: "cloth" | "unit";
  yards?: number;
  gira?: number; // 0 to 15 (16 gira = 1 yard)
  manualQty?: number;
  ratePerUnit: number;
  unitCost: number;
}

export interface ClothMeasureResult {
  effectiveQty: number; // In yards (or units)
  normalizedYards: number;
  normalizedGira: number;
  lineTotal: number;
  lineCost: number;
  lineProfit: number;
  formattedMeasure: string;
}

/**
 * Converts (গজ + গিরা) or direct unit quantity into total payable & realized profit.
 * If gira >= 16 is entered, automatically carries whole yards forward cleanly.
 */
export function calculateClothLine(input: ClothMeasureInput): ClothMeasureResult {
  const rate = Math.max(0, Number(input.ratePerUnit) || 0);
  const cost = Math.max(0, Number(input.unitCost) || 0);

  if (input.measureMode === "cloth") {
    const rawYards = Math.max(0, Number(input.yards) || 0);
    const rawGira = Math.max(0, Number(input.gira) || 0);
    const totalGira = rawYards * GIRA_PER_YARD + rawGira;
    const effectiveQty = Math.round((totalGira / GIRA_PER_YARD) * 10000) / 10000;
    const normalizedYards = Math.floor(totalGira / GIRA_PER_YARD);
    const normalizedGira = Math.round((totalGira % GIRA_PER_YARD) * 100) / 100;

    const lineTotal = round2(effectiveQty * rate);
    const lineCost = round2(effectiveQty * cost);
    const lineProfit = round2(lineTotal - lineCost);

    const parts: string[] = [];
    if (normalizedYards > 0) parts.push(`${normalizedYards} গজ`);
    if (normalizedGira > 0) parts.push(`${normalizedGira} গিরা`);
    const formattedMeasure =
      parts.length > 0
        ? `${parts.join(" ")} (${effectiveQty.toFixed(effectiveQty % 1 === 0 ? 0 : 2)} গজ)`
        : "0 গজ";

    return {
      effectiveQty,
      normalizedYards,
      normalizedGira,
      lineTotal,
      lineCost,
      lineProfit,
      formattedMeasure,
    };
  }

  const effectiveQty = Math.max(0, Number(input.manualQty) || 0);
  const lineTotal = round2(effectiveQty * rate);
  const lineCost = round2(effectiveQty * cost);
  const lineProfit = round2(lineTotal - lineCost);

  return {
    effectiveQty,
    normalizedYards: effectiveQty,
    normalizedGira: 0,
    lineTotal,
    lineCost,
    lineProfit,
    formattedMeasure: `${effectiveQty}`,
  };
}
