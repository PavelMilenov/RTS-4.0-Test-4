export const vehicleEraOptions = [
  "WW1",
  "Interwar",
  "Late Interwar",
  "Earlywar",
  "Midwar",
  "Latewar",
  "Early Postwar",
  "Postwar",
  "Early Coldwar",
  "Coldwar",
  "Late Coldwar",
  "Modern Era"
] as const;

export type VehicleModernisation = {
  modernizedEra?: string | null;
  modernized_era?: string | null;
  modernisationYear?: string | number | null;
  modernisation_year?: string | number | null;
  modernizationYear?: string | number | null;
  modernization_year?: string | number | null;
};

function cleanText(value: unknown) {
  const text = String(value ?? "").trim();
  return text.length ? text : "";
}

export function normalizeVehicleModernisations(value: unknown): VehicleModernisation[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    .map((entry) => ({
      modernizedEra: cleanText(entry.modernizedEra ?? entry.modernized_era),
      modernized_era: cleanText(entry.modernized_era ?? entry.modernizedEra),
      modernisationYear: cleanText(entry.modernisationYear ?? entry.modernisation_year ?? entry.modernizationYear ?? entry.modernization_year),
      modernisation_year: cleanText(entry.modernisation_year ?? entry.modernisationYear ?? entry.modernizationYear ?? entry.modernization_year)
    }))
    .filter((entry) => cleanText(entry.modernizedEra ?? entry.modernized_era) || cleanText(entry.modernisationYear ?? entry.modernisation_year));
}

export function vehicleMetadataLines(model: unknown): string[] {
  if (!model || typeof model !== "object") return [];
  const record = model as Record<string, unknown>;
  const era = cleanText(record.vehicleEra ?? record.vehicle_era);
  const year = cleanText(record.productionYear ?? record.production_year);
  const extended = record.isExtendedService === true || record.is_extended_service === true || record.isModernized === true || record.is_modernized === true;
  const originalEra = cleanText(record.originalEra ?? record.original_era ?? era);
  const modernisations = normalizeVehicleModernisations(record.modernisations ?? record.modernizations);
  const lines: string[] = [];

  if (extended) {
    lines.push("Extended Service");
    if (originalEra) lines.push(`Original Era: ${originalEra}`);
    modernisations.forEach((entry) => {
      const modernizedEra = cleanText(entry.modernizedEra ?? entry.modernized_era);
      const modernisationYear = cleanText(entry.modernisationYear ?? entry.modernisation_year ?? entry.modernizationYear ?? entry.modernization_year);
      if (modernisationYear && modernizedEra) lines.push(`Modernized ${modernisationYear}: ${modernizedEra}`);
      else if (modernizedEra) lines.push(`Modernized: ${modernizedEra}`);
      else if (modernisationYear) lines.push(`Modernized: ${modernisationYear}`);
    });
    return lines;
  }

  if (era) lines.push(`Era: ${era}`);
  if (year) lines.push(`Year: ${year}`);
  return lines;
}
