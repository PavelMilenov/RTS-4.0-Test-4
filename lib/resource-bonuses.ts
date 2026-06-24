import type { SessionIncome } from "@/lib/income";

export const bonusResourceKeys = ["bp", "rp", "gold", "fuel", "currency", "tungsten", "uranium"] as const;
export type BonusResourceKey = typeof bonusResourceKeys[number];
export type ResourceBonus = Partial<Record<BonusResourceKey, number>>;
export type CapitalBonusSets = Record<1 | 2 | 3 | 4, ResourceBonus>;

const bonusAliases: Record<string, BonusResourceKey> = {
  bp: "bp",
  buildpoints: "bp",
  buildpoint: "bp",
  rp: "rp",
  researchpoints: "rp",
  researchpoint: "rp",
  gold: "gold",
  g: "gold",
  fuel: "fuel",
  f: "fuel",
  currency: "currency",
  money: "currency",
  cash: "currency",
  tungsten: "tungsten",
  uranium: "uranium"
};

function normalizeResourceName(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z]/g, "");
}

export function parseResourceBonus(value: unknown): ResourceBonus {
  const bonus: ResourceBonus = {};
  const add = (resource: string, amount: unknown) => {
    const key = bonusAliases[normalizeResourceName(resource)];
    const numeric = Number(amount);
    if (!key || !Number.isFinite(numeric) || numeric === 0) return;
    bonus[key] = Number(bonus[key] ?? 0) + numeric;
  };

  if (!value) return bonus;
  if (typeof value === "object" && !Array.isArray(value)) {
    for (const [resource, amount] of Object.entries(value as Record<string, unknown>)) add(resource, amount);
    return bonus;
  }
  const text = String(value);
  for (const match of text.matchAll(/([+-]?\d+(?:\.\d+)?)\s*([a-zA-Z][a-zA-Z\s]*)/g)) {
    add(match[2], match[1]);
  }
  for (const match of text.matchAll(/([a-zA-Z][a-zA-Z\s]*)[:=]\s*([+-]?\d+(?:\.\d+)?)/g)) {
    add(match[1], match[2]);
  }
  return bonus;
}

export function cleanResourceBonus(value: unknown): ResourceBonus {
  const parsed = parseResourceBonus(value);
  return Object.fromEntries(
    bonusResourceKeys
      .map((key) => [key, Number(parsed[key] ?? 0)] as const)
      .filter(([, amount]) => Number.isFinite(amount) && amount !== 0)
  ) as ResourceBonus;
}

export function addResourceBonusToIncome(income: SessionIncome, bonus: ResourceBonus) {
  return {
    ...income,
    bp: income.bp + Number(bonus.bp ?? 0),
    rp: income.rp + Number(bonus.rp ?? 0),
    gold: income.gold + Number(bonus.gold ?? 0),
    fuel: income.fuel + Number(bonus.fuel ?? 0),
    currency: income.currency + Number(bonus.currency ?? 0),
    tungsten: income.tungsten + Number(bonus.tungsten ?? 0),
    uranium: income.uranium + Number(bonus.uranium ?? 0)
  };
}

export function emptyCapitalBonusSets(): CapitalBonusSets {
  return { 1: {}, 2: {}, 3: {}, 4: {} };
}

export function parseCapitalBonusSets(raw: Record<string, unknown>): CapitalBonusSets {
  const sets = emptyCapitalBonusSets();
  const source = raw.capital_bonuses && typeof raw.capital_bonuses === "object"
    ? raw.capital_bonuses as Record<string, unknown>
    : {};
  for (const level of [1, 2, 3, 4] as const) {
    sets[level] = cleanResourceBonus(source[level] ?? source[String(level)] ?? source[`level_${level}`] ?? source[`level${level}`]);
  }
  if (!Object.keys(sets[1]).length && raw.ideology_bonus) sets[1] = cleanResourceBonus(raw.ideology_bonus);
  return sets;
}

export function cumulativeCapitalBonus(raw: Record<string, unknown>, capitalLevel: number): ResourceBonus {
  const sets = parseCapitalBonusSets(raw);
  const total: ResourceBonus = {};
  for (const level of [1, 2, 3, 4] as const) {
    if (capitalLevel < level) continue;
    for (const [resource, amount] of Object.entries(sets[level]) as Array<[BonusResourceKey, number]>) {
      total[resource] = Number(total[resource] ?? 0) + Number(amount ?? 0);
    }
  }
  return cleanResourceBonus(total);
}
