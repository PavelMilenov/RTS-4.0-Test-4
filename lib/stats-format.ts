const numberFields: Record<string, string> = {
  rp: "rp",
  bp: "bp",
  gold: "gold",
  fuel: "fuel",
  tungsten: "tungsten",
  uranium: "uranium",
  currency: "currency",
  money: "currency",
  "total tiles": "tile_count",
  tiles: "tile_count",
  morale: "morale",
  cities: "cities",
  capitals: "capitals",
  warehouses: "warehouses",
  fortifications: "fortifications"
};

const textFields: Record<string, string> = {
  faction: "faction_name",
  "faction name": "faction_name",
  nation: "faction_name",
  ideology: "ideology",
  color: "color",
  leader: "leader",
  player: "leader",
  capital: "capital",
  "ideology bonus": "ideology_bonus",
  "cities bonus": "cities_bonus",
  allies: "allies",
  alliance: "alliance",
  enemies: "enemies",
  licences: "licences",
  licenses: "licences",
  "team bonus": "team_bonus"
};

const sectionFields: Record<string, string> = {
  "military lineup": "military_lineup",
  lineup: "military_lineup",
  "production/resource structures": "production_structures",
  structures: "production_structures",
  warehouses: "warehouse_details",
  fortifications: "fortification_details",
  techs: "techs",
  technology: "techs"
};

function normalizeKey(value: string) {
  return value.trim().toLowerCase().replace(/[*#-]/g, "").replace(/\s+/g, " ");
}

function parseNumber(value: string) {
  const match = value.replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : 0;
}

function parseList(value: string) {
  return value
    .split(/[,;|]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseInventory(value: string) {
  const entries = value.split(/[,;|]/).map((item) => item.trim()).filter(Boolean);
  const inventory: Record<string, number> = {};
  for (const entry of entries) {
    const countMatch = entry.match(/(-?\d+(\.\d+)?)/);
    const count = countMatch ? Number(countMatch[1]) : 1;
    const name = entry.replace(/[:=]?\s*-?\d+(\.\d+)?\s*/g, " ").trim().toLowerCase().replace(/\s+/g, "_");
    if (name) inventory[name] = (inventory[name] ?? 0) + count;
  }
  return Object.keys(inventory).length ? inventory : value;
}

export function parseRtsStats(raw: string) {
  const values: Record<string, unknown> = {};
  const warnings: string[] = [];
  const notes: string[] = [];
  let currentSection = "";

  if (!raw.trim()) return { values, warnings };

  try {
    return { values: JSON.parse(raw), warnings };
  } catch {
    // Continue with human RTS report parsing.
  }

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const heading = line.match(/^([A-Z][A-Z\s/+-]+):?$/);
    if (heading && !line.includes("=")) {
      currentSection = normalizeKey(heading[1]);
      continue;
    }

    const split = line.match(/^([^:=]+)[:=](.+)$/);
    if (!split) {
      if (currentSection && sectionFields[currentSection]) {
        const key = sectionFields[currentSection];
        const current = Array.isArray(values[key]) ? values[key] as string[] : [];
        values[key] = [...current, line];
      } else {
        notes.push(line);
      }
      continue;
    }

    const key = normalizeKey(split[1]);
    const value = split[2].trim();
    const mappedNumber = numberFields[key];
    const mappedText = textFields[key];
    const mappedSection = sectionFields[key] ?? sectionFields[currentSection];

    if (mappedNumber) {
      values[mappedNumber] = parseNumber(value);
    } else if (mappedText) {
      values[mappedText] = ["allies", "alliance", "enemies", "licences"].includes(mappedText) ? parseList(value) : value;
    } else if (mappedSection) {
      values[mappedSection] = mappedSection.includes("lineup") || mappedSection.includes("structures") ? parseInventory(value) : parseList(value);
    } else if (/vehicle|tank|division|unit|artillery/i.test(key)) {
      values[key.replace(/\s+/g, "_")] = parseInventory(value);
    } else {
      warnings.push(`Unknown line: ${line}`);
      notes.push(line);
    }
  }

  values.admin_private_notes = [values.admin_private_notes, notes.join("\n")].filter(Boolean).join("\n");
  values.imported = true;
  return { values, warnings };
}

export function formatRtsStats(values: Record<string, unknown>, nationName = "Unknown Nation") {
  const value = (key: string, fallback = "") => String(values[key] ?? fallback);
  const list = (key: string) => Array.isArray(values[key]) ? (values[key] as unknown[]).join(", ") : value(key, "None");
  const jsonLine = (key: string) => {
    const item = values[key];
    if (!item) return "None";
    if (typeof item === "string") return item;
    return JSON.stringify(item);
  };

  return [
    `Faction Name: ${value("faction_name", nationName)}`,
    `Ideology: ${value("ideology", "Unassigned")}`,
    `Color: ${value("color", "")}`,
    `Leader/Player: ${value("leader", "")}`,
    "",
    `RP: ${value("rp", "0")}`,
    `BP: ${value("bp", "0")}`,
    `Gold: ${value("gold", "0")}`,
    `Fuel: ${value("fuel", "0")}`,
    `Tungsten: ${value("tungsten", "0")}`,
    `Uranium: ${value("uranium", "0")}`,
    `Currency: ${value("currency", value("money", "0"))}`,
    `Total Tiles: ${value("tile_count", "0")}`,
    `Morale: ${value("morale", "0")}`,
    `Capital: ${value("capital", "")}`,
    "",
    `Ideology Bonus: ${value("ideology_bonus", "None")}`,
    `Cities Bonus: ${value("cities_bonus", "None")}`,
    `Team Bonus: ${value("team_bonus", "None")}`,
    "",
    `Military Lineup: ${jsonLine("military_lineup")}`,
    `Production/Resource Structures: ${jsonLine("production_structures")}`,
    `Warehouses: ${jsonLine("warehouse_details")}`,
    `Fortifications: ${jsonLine("fortification_details")}`,
    "",
    `Allies: ${list("allies")}`,
    `Alliance: ${list("alliance")}`,
    `Enemies: ${list("enemies")}`,
    `Licences: ${list("licences")}`,
    `Techs: ${list("techs")}`,
    "",
    `Admin Notes: ${value("admin_private_notes", "")}`
  ].join("\n");
}
