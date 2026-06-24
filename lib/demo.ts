import { NextRequest } from "next/server";
import { blankTileFaction, starterNations } from "@/lib/nations";
import { defaultBlankDefenderTemplates } from "@/lib/blank-defense";
import type { ActiveBattle, ChannelMessage, DiplomaticMail, MilitaryAccess, Nation, Profile, TechCard, TechEra, TechTree, Tile, TileEdge, Unit, UnitClass, VehicleBuildRequest } from "@/lib/types";

export const demoModeEnabled = process.env.NEXT_PUBLIC_ENABLE_DEMO_MODE === "true";

export function slug(name: string) {
  return name
    .toLowerCase()
    .replace(/the empire of the united netherlands/g, "united-netherlands")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export const demoAdminProfile: Profile = {
  id: "demo-admin-pavel",
  display_name: "Pavel",
  role: "admin",
  nation_id: null
};

export const demoNations: Nation[] = starterNations.map((nation) => ({
  id: `demo-nation-${slug(nation.name)}`,
  name: nation.name,
  color: nation.color,
  description: "Demo nation",
  player_profile_id: `demo-player-${slug(nation.name)}`,
  is_destroyed: false
}));

export const demoBlankTileFaction: Nation = { ...blankTileFaction };

export const demoNationProfiles: Profile[] = demoNations.map((nation) => ({
  id: `demo-player-${slug(nation.name)}`,
  display_name: `${nation.name} Player`,
  role: "player",
  nation_id: nation.id
}));

export const demoCredentials = [
  { username: "pavel", password: "admin123", role: "admin" as const, nationId: null },
  ...demoNations.map((nation) => ({
    username: slug(nation.name),
    password: `${slug(nation.name)}123`,
    role: "player" as const,
    nationId: nation.id
  }))
];

export function validateDemoLogin(username: string, password: string) {
  return demoCredentials.find(
    (account) => account.username === username.trim().toLowerCase() && account.password === password
  ) ?? null;
}

export const demoTechTrees: TechTree[] = [
  { id: "monarchy", name: "Monarchy", ideology: "monarchy", color: "#d4af37" },
  { id: "fascism", name: "Fascism", ideology: "fascism", color: "#dc143c" },
  { id: "communism", name: "Communism", ideology: "communism", color: "#ff1f1f" },
  { id: "capitalism", name: "Capitalism", ideology: "capitalism", color: "#22c55e" },
  { id: "accelerationism", name: "Accelerationism", ideology: "accelerationism", color: "#a855f7" },
  { id: "east-european", name: "East-European", ideology: "east-european", color: "#3b82f6" }
];

export const defaultTechEras: TechEra[] = demoTechTrees.map((tree) => ({
  id: `${tree.id}-era-1`,
  tree_id: tree.id,
  name: "Era 1"
}));

export const defaultUnitEras: TechEra[] = demoTechTrees.map((tree) => ({
  id: `${tree.id}-units-era-1`,
  tree_id: tree.id,
  name: "Era 1"
}));

export const referenceImages: Record<string, string> = {
  capitalism: "/tree_capitalism.png",
  communism: "/tree_communism.png",
  fascism: "/tree_fascism.png",
  monarchy: "/tree_monarchy.png"
};

export const featurePresets = [
  "gun",
  "autocannon",
  "light gun",
  "medium gun",
  "heavy gun",
  "howitzer",
  "engine",
  "armor",
  "vehicle class",
  "artillery",
  "superheavy artillery",
  "economy",
  "movement",
  "superweapon",
  "era unlock",
  "special"
];

const extracted: Record<string, Array<[string, string, string, string]>> = {
  capitalism: [
    ["Special", "Economy", "Passive Bonuses", "economy"],
    ["Special", "Economy", "Economy Bonuses", "economy"],
    ["Special", "Economy", "Funding Rebellions", "special"],
    ["Special", "Economy", "Team Bonus", "economy"],
    ["WW1 Era", "Special", "Sponson Turrets", "special"],
    ["Interwar Era", "Special", "Multi Turrets", "special"],
    ["Interwar Era", "Special", "Hull MG", "special"],
    ["Earlywar Era", "Movement", "Fuel Efficiency I", "movement"],
    ["Earlywar Era", "Armor", "Hull MG II", "armor"],
    ["Earlywar Era", "Armor", "5mm Internal Armor", "armor"],
    ["Midwar Era", "Armor", "Wet Ammo Storage", "armor"],
    ["Midwar Era", "Armor", "Extra Side Protection", "armor"],
    ["Latewar Era", "Movement", "DDAY Landings", "movement"],
    ["Latewar Era", "Movement", "Improved Laying Drive II", "movement"],
    ["Special Tech", "Movement", "Improved Laying Drive III", "movement"],
    ["Special Tech", "Movement", "Improved Laying Drive IV", "movement"],
    ["Special Tech", "Special", "Gyroscopic Stabilizer", "special"],
    ["Special Tech", "Special", "Armored Turret Ring", "armor"],
    ["Special Tech", "Superweapon", "Nuclear Research", "superweapon"],
    ["Special Tech", "Armor", "Early Oscillating Turret", "armor"],
    ["Early Postwar Era", "Auto", "Browning .50 CAL (AP)", "autocannon"],
    ["Early Postwar Era", "Auto", "Polsten Auto Caliber", "autocannon"],
    ["Early Postwar Era", "Auto", "40mm Auto Gun M3", "autocannon"],
    ["Early Postwar Era", "Light", "90mm M3 (Light)", "light gun"],
    ["Early Postwar Era", "Light", "8.8cm Vz. 37N", "light gun"],
    ["Early Postwar Era", "Light", "76mm Gun T185E", "light gun"],
    ["Early Postwar Era", "Light", "105mm Gun T8", "light gun"],
    ["Early Postwar Era", "Medium", "8.8cm Vz. 41N", "medium gun"],
    ["Early Postwar Era", "Medium", "Dvöjkanon Vz. 40N", "medium gun"],
    ["Early Postwar Era", "Medium", "105mm Vz. 40N", "medium gun"],
    ["Early Postwar Era", "Medium", "90mm Gun T114", "medium gun"],
    ["Early Postwar Era", "Heavy", "GG-100/162mm K", "heavy gun"],
    ["Early Postwar Era", "Heavy", "155mm AT Gun T7/30", "heavy gun"],
    ["Early Postwar Era", "Heavy", "120mm Gun T53A1", "heavy gun"],
    ["Early Postwar Era", "Howitzer", "240mm Howitzer M1", "howitzer"],
    ["Early Postwar Era", "Howitzer", "155mm Gun M46", "howitzer"],
    ["Early Postwar Era", "Howitzer", "8-inch Howitzer M1A", "howitzer"],
    ["Early Postwar Era", "Vehicle", "Armored Car", "vehicle class"],
    ["Early Postwar Era", "Vehicle", "Light Tank", "vehicle class"],
    ["Early Postwar Era", "Vehicle", "Medium Tank", "vehicle class"],
    ["Early Postwar Era", "Vehicle", "Heavy Tank", "vehicle class"],
    ["Early Postwar Era", "Vehicle", "Super Heavy Tank Destroyer", "vehicle class"],
    ["Early Postwar Era", "Vehicle", "SPG", "vehicle class"],
    ["Early Postwar Era", "Vehicle", "Tank Destroyer", "vehicle class"],
    ["Early Postwar Era", "Vehicle", "Recovery Vehicle", "vehicle class"],
    ["Early Postwar Era", "Superweapon", "Atomic Bomb", "superweapon"],
    ["Early Postwar Era", "Artillery", "14-inch/50-caliber Railway Gun", "superheavy artillery"],
    ["Early Postwar Era", "Vehicle", "APC", "vehicle class"],
    ["Early Postwar Era", "Vehicle", "IFV", "vehicle class"],
    ["Postwar Era", "Auto", "37mm Automatický Caliber", "autocannon"],
    ["Postwar Era", "Auto", "75mm M3 Automatic AA", "autocannon"],
    ["Postwar Era", "Auto", "50mm ZK500", "autocannon"],
    ["Postwar Era", "Light", "106mm Recoilless Rifle", "light gun"],
    ["Postwar Era", "Medium", "110mm EXP-S", "medium gun"],
    ["Postwar Era", "Medium", "100mm AK1 (50/51)", "medium gun"],
    ["Postwar Era", "Heavy", "120mm M58", "heavy gun"],
    ["Postwar Era", "Heavy", "105mm T140E2", "heavy gun"],
    ["Postwar Era", "Heavy", "155mm T180", "heavy gun"],
    ["Postwar Era", "Artillery", "Gun/Launcher M81 (ARTY)", "artillery"],
    ["Postwar Era", "Artillery", "155mm M45 (1954)", "artillery"],
    ["Postwar Era", "Artillery", "203mm M47", "artillery"],
    ["Postwar Era", "Vehicle", "MBT", "vehicle class"],
    ["Postwar Era", "Vehicle", "Heavy Tank", "vehicle class"],
    ["Postwar Era", "Vehicle", "SPG", "vehicle class"],
    ["Postwar Era", "Vehicle", "Recovery Vehicle", "vehicle class"],
    ["Postwar Era", "Vehicle", "Tank Destroyer", "vehicle class"],
    ["Postwar Era", "Vehicle", "SPAA", "vehicle class"],
    ["Postwar Era", "Vehicle", "Scout Helicopter", "vehicle class"],
    ["Postwar Era", "Superweapon", "'Atomic Annie' Nuclear Gun", "superweapon"]
  ],
  communism: [
    ["Special", "Economy", "Economy Bonuses", "economy"], ["Special", "Combat", "Combat Bonuses", "special"], ["Special", "Team", "Team Bonus", "economy"],
    ["WW2 Special", "Revolution", "Spirit of the Revolution", "special"], ["WW2 Special", "Economy", "Soviet Subsidies", "economy"], ["WW2 Special", "Movement", "Red Wave I", "movement"], ["WW2 Special", "Movement", "Heavy Advance", "movement"], ["WW2 Special", "Special", "Stalinium", "armor"],
    ["Postwar Era", "Movement", "Improved Laying Drive V", "movement"], ["Postwar Era", "Special", "Two Plane Stabilizer", "special"], ["Postwar Era", "Superweapon", "Nuclear Research", "superweapon"],
    ["Early Postwar Era", "Auto", "NS-23", "autocannon"], ["Early Postwar Era", "Light", "76mm D-56TS", "light gun"], ["Early Postwar Era", "Light", "85mm ZiS-S53BM", "light gun"], ["Early Postwar Era", "Light", "85mm D-10-85", "light gun"], ["Early Postwar Era", "Light", "100mm D-33", "light gun"],
    ["Early Postwar Era", "Medium", "100mm 44-100T", "medium gun"], ["Early Postwar Era", "Medium", "85mm N-3-457", "medium gun"], ["Early Postwar Era", "Medium", "122mm D-25TS", "medium gun"], ["Early Postwar Era", "Medium", "100mm D-46DK", "medium gun"], ["Early Postwar Era", "Medium", "122mm 57-I", "medium gun"],
    ["Early Postwar Era", "Heavy", "152mm M64", "heavy gun"], ["Early Postwar Era", "Heavy", "100mm S-34DP", "heavy gun"], ["Early Postwar Era", "Heavy", "130mm 59-130JG FT", "heavy gun"], ["Early Postwar Era", "Heavy", "122mm D-25TA-2", "heavy gun"], ["Early Postwar Era", "Heavy", "107mm M75", "heavy gun"],
    ["Early Postwar Era", "Howitzer", "56-160 BZS", "howitzer"], ["Early Postwar Era", "Howitzer", "152mm BL-10A", "howitzer"], ["Early Postwar Era", "Howitzer", "B-4", "howitzer"], ["Early Postwar Era", "Howitzer", "B-1-P", "howitzer"],
    ["Early Postwar Era", "Vehicle", "Armored Car", "vehicle class"], ["Early Postwar Era", "Vehicle", "Light Tank", "vehicle class"], ["Early Postwar Era", "Vehicle", "Medium Tank", "vehicle class"], ["Early Postwar Era", "Vehicle", "Heavy Tank", "vehicle class"], ["Early Postwar Era", "Vehicle", "Advanced Medium Tank", "vehicle class"], ["Early Postwar Era", "Vehicle", "Advanced Heavy Tank", "vehicle class"], ["Early Postwar Era", "Vehicle", "Assault Tank Destroyer", "vehicle class"], ["Early Postwar Era", "Vehicle", "Heavy Tank Destroyer", "vehicle class"], ["Early Postwar Era", "Vehicle", "Light Tank Destroyer", "vehicle class"], ["Early Postwar Era", "Vehicle", "Recovery Vehicle", "vehicle class"], ["Early Postwar Era", "Vehicle", "APC", "vehicle class"], ["Early Postwar Era", "Vehicle", "Proto IFV", "vehicle class"], ["Early Postwar Era", "Superweapon", "Atomic Bomb", "superweapon"],
    ["Postwar Era", "Auto", "14.5mm KPVT", "autocannon"], ["Postwar Era", "Auto", "30mm ZK453", "autocannon"], ["Postwar Era", "Auto", "37mm 2A11", "autocannon"], ["Postwar Era", "Auto", "57mm S-68", "autocannon"],
    ["Postwar Era", "Light", "100mm D-10T (Light)", "light gun"], ["Postwar Era", "Light", "122mm D-25TS (Light)", "light gun"], ["Postwar Era", "Light", "85mm D-58", "light gun"], ["Postwar Era", "Light", "Proto 3M6 Shmel ATGM", "light gun"],
    ["Postwar Era", "Medium", "100mm D-54TA", "medium gun"], ["Postwar Era", "Medium", "115mm U-5TS", "medium gun"],
    ["Postwar Era", "Heavy", "122mm M62-2TS", "heavy gun"], ["Postwar Era", "Heavy", "130mm S-70", "heavy gun"], ["Postwar Era", "Heavy", "107mm LP-21A", "heavy gun"], ["Postwar Era", "Heavy", "180mm ZPL-70/47", "heavy gun"], ["Postwar Era", "Heavy", "152mm M-51", "heavy gun"],
    ["Postwar Era", "Howitzer", "152mm M-64A (1955)", "howitzer"], ["Postwar Era", "Howitzer", "152mm D-20", "howitzer"], ["Postwar Era", "Howitzer", "240mm M240", "howitzer"], ["Postwar Era", "Howitzer", "210mm BR-17", "howitzer"],
    ["Postwar Era", "Vehicle", "Light Tank", "vehicle class"], ["Postwar Era", "Vehicle", "Medium Tank", "vehicle class"], ["Postwar Era", "Vehicle", "MBT", "vehicle class"], ["Postwar Era", "Vehicle", "Heavy Tank", "vehicle class"], ["Postwar Era", "Vehicle", "Advanced Heavy Tank", "vehicle class"], ["Postwar Era", "Vehicle", "Landship", "vehicle class"], ["Postwar Era", "Vehicle", "Attack Helicopter", "vehicle class"], ["Postwar Era", "Vehicle", "Transport Helicopter", "vehicle class"]
  ],
  fascism: [
    ["Special", "Passive", "Passive Bonus", "economy"], ["Special", "Combat", "Combat Bonus", "special"], ["Special", "Team", "Team Bonus", "economy"], ["WW2 Special", "Special", "Wunderwaffe I", "special"], ["WW2 Special", "Special", "Wunderwaffe II", "special"], ["WW2 Special", "Special", "Wunderwaffe III", "special"], ["WW2 Special", "Special", "Volksturm", "special"], ["WW2 Special", "Movement", "Flakpanzer Conversions", "movement"], ["Postwar", "Movement", "Improved Laying Drive V", "movement"], ["Postwar", "Armor", "MG Cupola II", "armor"], ["Postwar", "Special", "Madness of the Führer", "special"], ["Postwar", "Movement", "Two Plane Stabilizer", "special"],
    ["Early Postwar Era", "Auto", "Flak 103/38 Jaboschreck", "autocannon"], ["Early Postwar Era", "Auto", "MG 151 Blitz", "autocannon"], ["Early Postwar Era", "Auto", "5cm Flak 41", "autocannon"], ["Early Postwar Era", "Auto", "Gerät 58", "autocannon"],
    ["Early Postwar Era", "Light", "7.5cm KwK 44 L70", "light gun"], ["Early Postwar Era", "Light", "7.5/5.5cm KwK 46 L54", "light gun"], ["Early Postwar Era", "Light", "8cm PAW 600", "light gun"], ["Early Postwar Era", "Light", "10.5cm PAW 1000", "light gun"],
    ["Early Postwar Era", "Medium", "8.8cm KwK 44 L71", "medium gun"], ["Early Postwar Era", "Medium", "8.8cm KwK 43 L100", "medium gun"], ["Early Postwar Era", "Medium", "10.5cm KwK L52", "medium gun"], ["Early Postwar Era", "Medium", "8.8cm Zwilling L80", "medium gun"],
    ["Early Postwar Era", "Heavy", "10.5cm L/68", "heavy gun"], ["Early Postwar Era", "Heavy", "12.8cm KwK 44", "heavy gun"], ["Early Postwar Era", "Heavy", "15cm KwK L/38", "heavy gun"], ["Early Postwar Era", "Heavy", "CD 120/62", "heavy gun"],
    ["Early Postwar Era", "Howitzer", "17cm Pak", "howitzer"], ["Early Postwar Era", "Howitzer", "21cm SK L/45", "howitzer"], ["Early Postwar Era", "Howitzer", "Theodor Bruno Kan.", "howitzer"], ["Early Postwar Era", "Howitzer", "Karl Gerät Ausf B", "howitzer"],
    ["Early Postwar Era", "Vehicle", "E-5", "vehicle class"], ["Early Postwar Era", "Vehicle", "E-10", "vehicle class"], ["Early Postwar Era", "Vehicle", "E-25", "vehicle class"], ["Early Postwar Era", "Vehicle", "E-50", "vehicle class"], ["Early Postwar Era", "Vehicle", "E-75", "vehicle class"], ["Early Postwar Era", "Vehicle", "E-100", "vehicle class"], ["Early Postwar Era", "Vehicle", "Jagdpanzer E-100", "vehicle class"], ["Early Postwar Era", "Vehicle", "Recovery Vehicle", "vehicle class"], ["Early Postwar Era", "Vehicle", "Waffenträger E100", "vehicle class"], ["Early Postwar Era", "Superweapon", "Vergeltungswaffe V2", "superweapon"], ["Early Postwar Era", "Superweapon", "Atomic Bomb", "superweapon"], ["Early Postwar Era", "Superweapon", "Krupp K5 (1946)", "superheavy artillery"],
    ["Postwar Era", "Auto", "MG42 (1955)", "autocannon"], ["Postwar Era", "Auto", "MK103 Flakvierling", "autocannon"], ["Postwar Era", "Auto", "Gerät 58-2 Zwilling", "autocannon"], ["Postwar Era", "Auto", "8.8cm Flak", "autocannon"], ["Postwar Era", "Auto", "8.8cm Flak Zwilling", "autocannon"],
    ["Postwar Era", "Light", "90cm Canone RHD", "light gun"], ["Postwar Era", "Light", "CD 90/74", "light gun"], ["Postwar Era", "Light", "CD 90 RH", "light gun"],
    ["Postwar Era", "Medium", "DC 105/73", "medium gun"], ["Postwar Era", "Medium", "12.8cm KwK L43 L/55", "medium gun"], ["Postwar Era", "Medium", "11cm Mittel G.W. Kan", "medium gun"], ["Postwar Era", "Medium", "12.8cm Kanone L/61", "medium gun"], ["Postwar Era", "Medium", "12.8cm KwK 44 B", "medium gun"],
    ["Postwar Era", "Heavy", "12.8cm KwK L/50A", "heavy gun"], ["Postwar Era", "Heavy", "CD 127/58", "heavy gun"], ["Postwar Era", "Heavy", "15cm KwK 38 (HEAT)", "heavy gun"], ["Postwar Era", "Heavy", "17cm KwK 48", "heavy gun"],
    ["Postwar Era", "Vehicle", "E-35", "vehicle class"], ["Postwar Era", "Vehicle", "E-50", "vehicle class"], ["Postwar Era", "Vehicle", "E-75", "vehicle class"], ["Postwar Era", "Vehicle", "E-100", "vehicle class"], ["Postwar Era", "Vehicle", "Jagdpanzer E-100", "vehicle class"], ["Postwar Era", "Vehicle", "Waffenträger E-100", "vehicle class"], ["Postwar Era", "Vehicle", "Landkreuzer", "vehicle class"], ["Postwar Era", "Vehicle", "Advanced Landkreuzer", "vehicle class"], ["Postwar Era", "Vehicle", "Scout Helicopter", "vehicle class"], ["Postwar Era", "Vehicle", "Attack Helicopter", "vehicle class"], ["Postwar Era", "Vehicle", "APC", "vehicle class"], ["Postwar Era", "Vehicle", "IFV", "vehicle class"]
  ],
  monarchy: [
    ["Special", "Passive", "Passive Bonuses", "economy"], ["Special", "Economy", "Economy Bonuses", "economy"], ["Special", "Team", "Team Bonus", "economy"], ["Special", "Export", "Successful Exports", "economy"], ["Special", "Special", "Gun Cooling Mechanic", "special"], ["Special", "Special", "Advanced Missile Development", "superweapon"],
    ["WW2 Special", "Armor", "Armored Ammo Racks", "armor"], ["WW2 Special", "Movement", "Improved Laying Drive II", "movement"], ["WW2 Special", "Movement", "Fuel Efficiency I", "movement"], ["Special Tech", "Movement", "Improved Laying Drive III", "movement"], ["Special Tech", "Movement", "Improved Laying Drive IV", "movement"], ["Special Tech", "Special", "Gyroscopic Stabilizer", "special"], ["Special Tech", "Superweapon", "Nuclear Research", "superweapon"], ["Postwar", "Movement", "Improved Laying Drive V", "movement"], ["Postwar", "Special", "Two Plane Stabilizer", "special"], ["Postwar", "Movement", "Roof-Mounted AA", "movement"], ["Postwar", "Armor", "Oscillating Turret", "armor"],
    ["Early Postwar Era", "Auto", "15mm BESA Heavy MG", "autocannon"], ["Early Postwar Era", "Auto", "40mm QF Mark VII", "autocannon"], ["Early Postwar Era", "Light", "77mm QQF Mk.II", "light gun"], ["Early Postwar Era", "Light", "Auto Gun Type 5", "light gun"], ["Early Postwar Era", "Light", "85mm HV L40", "light gun"], ["Early Postwar Era", "Medium", "QQF 20PDR Mk.I", "medium gun"], ["Early Postwar Era", "Medium", "120mm QF Autoloader", "medium gun"], ["Early Postwar Era", "Medium", "110mm MV-N60", "medium gun"], ["Early Postwar Era", "Heavy", "Twin Gun T8", "heavy gun"], ["Early Postwar Era", "Heavy", "14cm/50 3rd Y. Type (4)", "heavy gun"], ["Early Postwar Era", "Heavy", "14.9cm Type 96 Kai", "heavy gun"], ["Early Postwar Era", "Howitzer", "B.L 9.2 in. Howitzer Mk.II", "howitzer"], ["Early Postwar Era", "Howitzer", "120mm 10th Year Type", "howitzer"], ["Early Postwar Era", "Howitzer", "6 inch/50 BL MMark XXIII", "howitzer"],
    ["Early Postwar Era", "Vehicle", "Scout Tank", "vehicle class"], ["Early Postwar Era", "Vehicle", "Cruiser Tank", "vehicle class"], ["Early Postwar Era", "Vehicle", "MBT", "vehicle class"], ["Early Postwar Era", "Vehicle", "Heavy Tank", "vehicle class"], ["Early Postwar Era", "Vehicle", "Super Heavy Tank", "vehicle class"], ["Early Postwar Era", "Vehicle", "Heavy Tank Destroyer", "vehicle class"], ["Early Postwar Era", "Vehicle", "Recovery Vehicle", "vehicle class"], ["Early Postwar Era", "Vehicle", "Tank Destroyer", "vehicle class"], ["Early Postwar Era", "Vehicle", "SPG", "vehicle class"], ["Early Postwar Era", "Superweapon", "Atomic Bomb", "superweapon"], ["Early Postwar Era", "Vehicle", "APC", "vehicle class"], ["Early Postwar Era", "Vehicle", "IFV", "vehicle class"],
    ["Postwar Era", "Auto", "25mm Type 95", "autocannon"], ["Postwar Era", "Auto", "40mm QF STAAG Mk II", "autocannon"], ["Postwar Era", "Auto", "Auto 6-PDR (APDS)", "autocannon"], ["Postwar Era", "Light", "QF 105mm", "light gun"], ["Postwar Era", "Light", "120mm QF Auto (L)", "light gun"], ["Postwar Era", "Medium", "QQF 24-PDR (APDS)", "medium gun"], ["Postwar Era", "Medium", "110mm MVG", "medium gun"], ["Postwar Era", "Medium", "120mm L7 (1954)", "medium gun"], ["Postwar Era", "Heavy", "120mm Type 60", "heavy gun"], ["Postwar Era", "Heavy", "20cm Type 90", "heavy gun"], ["Postwar Era", "Heavy", "Twin 120mm L1", "heavy gun"], ["Postwar Era", "Heavy", "120mm Gun L1A1", "heavy gun"], ["Postwar Era", "Howitzer", "Type 96 15cm", "howitzer"], ["Postwar Era", "Howitzer", "Type 45 24cm", "howitzer"], ["Postwar Era", "Howitzer", "Type 96 24cm", "howitzer"], ["Postwar Era", "Howitzer", "183mm QF L4A1", "howitzer"],
    ["Postwar Era", "Vehicle", "Scout Tank", "vehicle class"], ["Postwar Era", "Vehicle", "Cruiser Tank", "vehicle class"], ["Postwar Era", "Vehicle", "MBT", "vehicle class"], ["Postwar Era", "Vehicle", "Heavy Tank", "vehicle class"], ["Postwar Era", "Vehicle", "Super Heavy Tank", "vehicle class"], ["Postwar Era", "Vehicle", "Heavy Tank Destroyer", "vehicle class"], ["Postwar Era", "Vehicle", "Recovery Vehicle", "vehicle class"], ["Postwar Era", "Vehicle", "Light Tank Destroyer", "vehicle class"], ["Postwar Era", "Vehicle", "SPG", "vehicle class"], ["Postwar Era", "Vehicle", "Scout Helicopter", "vehicle class"], ["Postwar Era", "Superweapon", "Black Knight M1955 (HE Warhead)", "superweapon"]
  ]
};

const categoryLayoutOrder = [
  "Economy",
  "Team",
  "Passive",
  "Combat",
  "Revolution",
  "Special",
  "Movement",
  "Engine",
  "Armor",
  "Auto",
  "Light",
  "Medium",
  "Heavy",
  "Howitzer",
  "Artillery",
  "Vehicle",
  "Superweapon",
  "Needs Review"
];

function categoryColumn(category: string) {
  const index = categoryLayoutOrder.findIndex((item) => item.toLowerCase() === category.toLowerCase());
  return index === -1 ? categoryLayoutOrder.length : index;
}

function layoutForCard(category: string, branchIndex: number, eraIndex: number) {
  return {
    x: categoryColumn(category) * 260,
    y: eraIndex * 980 + branchIndex * 150
  };
}

function makeCards(tree: TechTree) {
  const rows = extracted[tree.id] ?? [];
  const eras = Array.from(new Set(rows.map(([era]) => era)));
  const branchCounts = new Map<string, number>();
  const cards = rows.map(([era, category, name, preset], index): TechCard => {
    const branchKey = `${era}:${category}`;
    const branchIndex = branchCounts.get(branchKey) ?? 0;
    branchCounts.set(branchKey, branchIndex + 1);
    const position = layoutForCard(category, branchIndex, Math.max(0, eras.indexOf(era)));
    return {
      id: `${tree.id}-${slug(name)}-${index}`,
      tree_id: tree.id,
      era,
      category,
      name,
      preset,
      cost_bp: preset.includes("vehicle") ? 2 : preset.includes("economy") ? 0 : 1,
      cost_rp: preset.includes("special") || preset.includes("superweapon") ? 5 : 2,
      cost_gold: preset.includes("superweapon") ? 50 : 5,
      cost_fuel: preset.includes("movement") || preset.includes("vehicle") ? 1 : 0,
      origin_country: "Extracted from reference image",
      fictional_inspiration: `${tree.name} reference sheet`,
      special_features: preset === "special" ? "Needs final Pavel balancing." : null,
      stats: {
        preset,
        source: "reference extraction",
        layoutColumn: category,
        unlock_kind: preset.includes("vehicle") ? "vehicle_class" : preset,
        index
      },
      prerequisites: [],
      x: position.x,
      y: position.y,
      reviewed: false,
      unclear: false,
      reference_image: referenceImages[tree.id]
    };
  });
  const placeholderCount = Math.max(6, 72 - cards.length);
  for (let i = 0; i < placeholderCount; i += 1) {
    cards.push({
      id: `${tree.id}-unidentified-${i}`,
      tree_id: tree.id,
      era: i % 2 ? "Postwar Era" : "Early Postwar Era",
      category: "Needs Review",
      name: "Unidentified Tech - needs admin review",
      preset: "special",
      cost_bp: 0,
      cost_rp: 0,
      cost_gold: 0,
      cost_fuel: 0,
      origin_country: "Unreadable reference image text",
      fictional_inspiration: "Admin should compare against reference image",
      special_features: "Placeholder created because source text was hard to read.",
      stats: { source: "placeholder", placeholderIndex: i },
      prerequisites: [],
      x: (i % 4) * 240,
      y: 1200 + Math.floor(i / 4) * 150,
      reviewed: false,
      unclear: true,
      reference_image: referenceImages[tree.id]
    });
  }
  return cards;
}

export const seedTechCards = demoTechTrees.flatMap(makeCards);

function normalizeTechCards(cards: TechCard[]) {
  const usedIds = new Set<string>();
  const normalizedCards = cards.map((card, index) => {
    let id = String(card.id ?? "").trim();
    if (!id || usedIds.has(id)) {
      const slug = [card.tree_id, card.era, card.category, card.name]
        .map((value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""))
        .filter(Boolean)
        .join("-") || `card-${index + 1}`;
      const base = `tech-${slug}`;
      id = base;
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `${base}-${suffix}`;
        suffix += 1;
      }
    }
    usedIds.add(id);
    return id === card.id ? card : { ...card, id };
  });
  const validIds = new Set(normalizedCards.map((card) => card.id));
  const byEra = new Map<string, number>();
  const branchCounts = new Map<string, number>();
  return normalizedCards.map((card) => {
    if (!byEra.has(card.era)) byEra.set(card.era, byEra.size);
    const branchKey = `${card.tree_id}:${card.era}:${card.category}`;
    const branchIndex = branchCounts.get(branchKey) ?? 0;
    branchCounts.set(branchKey, branchIndex + 1);
    const generatedExtraction = (card.stats as { source?: string } | undefined)?.source === "reference extraction";
    const position = layoutForCard(card.category, branchIndex, byEra.get(card.era) ?? 0);
    return {
      ...card,
      prerequisites: generatedExtraction
        ? []
        : (card.prerequisites ?? []).filter((id) => validIds.has(id)),
      stats: {
        ...(card.stats ?? {}),
        unlock_kind: (card.stats as { unlock_kind?: string } | undefined)?.unlock_kind ?? (card.preset.includes("vehicle") ? "vehicle_class" : card.preset)
      },
      x: generatedExtraction ? position.x : card.x,
      y: generatedExtraction ? position.y : card.y
    };
  });
}

const sampleTiles: Tile[] = [];
const sampleEdges: TileEdge[] = [];
const sampleUnits: Unit[] = [];

export type DemoStore = {
  tiles: Tile[];
  edges: TileEdge[];
  units: Unit[];
  nations: Nation[];
  battles: ActiveBattle[];
  stats: Record<string, ReturnType<typeof createDemoStats>>;
  researched: Record<string, string[]>;
  buildRequests: VehicleBuildRequest[];
  messages: ChannelMessage[];
  diplomaticMail: DiplomaticMail[];
  militaryAccess: MilitaryAccess[];
  warDeclarations: Array<{ attacker_nation_id: string; defender_nation_id: string; declared_at: string }>;
  auditLogs: Array<Record<string, unknown>>;
  battleHistory: Array<Record<string, unknown>>;
  puppetRelations: Array<Record<string, unknown>>;
  techCards: TechCard[];
  techEras: TechEra[];
  unitClasses: UnitClass[];
  unitEras: TechEra[];
  unlockedUnits: Record<string, string[]>;
  reviewedTrees: Record<string, boolean>;
};

function createDemoStats(nationId: string) {
  return {
    nation_id: nationId,
    fuel: 80,
    manpower: 100,
    industry: 12,
    money: 50,
    bp: 40,
    rp: 25,
    gold: 20,
    currency: 50,
    tungsten: 0,
    uranium: 0,
    tile_count: 0,
    morale: 0,
    imported: false,
    vehicle_inventory: { light: 20, medium: 12, heavy: 4, super_heavy: 1 },
    tank_models: {
      "Supply Truck": {
        class: "wheeled",
        count: 40,
        speed_kph: 60,
        fuel_turns: 4,
        fuel_per_second: 0.01,
        production_cost: { bp: 0.5, gold: 0.25, fuel: 0, currency: 0 },
        notes: "Transport vehicle for physical trade convoys"
      },
      "Scout Car": {
        class: "wheeled",
        count: 6,
        speed_kph: 75,
        fuel_turns: 5,
        fuel_per_second: 0.015,
        production_cost: { bp: 1, gold: 0.5, fuel: 0, currency: 1 },
        notes: "Fast ground reconnaissance vehicle. Detects convoys and hidden movement nearby."
      },
      "Scout Helicopter": {
        class: "light",
        count: 3,
        speed_kph: 120,
        fuel_turns: 6,
        fuel_per_second: 0.03,
        production_cost: { bp: 2, gold: 1, fuel: 1, currency: 2 },
        notes: "Air reconnaissance unit with extended convoy detection range."
      },
      "Recon Aircraft": {
        class: "light",
        count: 2,
        speed_kph: 220,
        fuel_turns: 8,
        fuel_per_second: 0.05,
        production_cost: { bp: 4, gold: 2, fuel: 2, currency: 4 },
        notes: "Long-range reconnaissance aircraft for revealing logistics routes."
      },
      "Standard Light Tank": {
        class: "light",
        count: 20,
        fuel_turns: 3,
        production_cost: { bp: 1, gold: 1, fuel: 0, currency: 0 },
        notes: "Seeded registered model"
      },
      "Standard Medium Tank": {
        class: "medium",
        count: 12,
        fuel_turns: 2,
        production_cost: { bp: 2, gold: 1, fuel: 0, currency: 0 },
        notes: "Seeded registered model"
      }
    },
    military_lineup: { light: 20, medium: 12, heavy: 4, super_heavy: 1 },
    ideology: "",
    capital: "",
    alliances: [],
    enemies: [],
    techs: [],
    updated_at: new Date().toISOString()
  };
}

const globalDemoStore = globalThis as typeof globalThis & {
  __rtsDemoStore?: DemoStore;
  __rtsDemoStoreRaw?: DemoStore;
  __rtsDemoStoreProxyCache?: WeakMap<object, unknown>;
  __rtsDemoStoreProxyTargets?: WeakSet<object>;
  __rtsDemoStoreNormalizing?: boolean;
  __rtsDemoScheduleSave?: (state: unknown, reason: string) => void;
  __rtsDemoRegisterShutdown?: (getState: () => unknown) => void;
};

function schedulePersistedDemoStoreSave(reason: string) {
  if (typeof window !== "undefined" || !globalDemoStore.__rtsDemoStoreRaw) return;
  globalDemoStore.__rtsDemoScheduleSave?.(globalDemoStore.__rtsDemoStoreRaw, reason);
}

function registerPersistedDemoStoreShutdown() {
  if (typeof window !== "undefined") return;
  globalDemoStore.__rtsDemoRegisterShutdown?.(() => globalDemoStore.__rtsDemoStoreRaw ?? globalDemoStore.__rtsDemoStore);
}

function proxiedDemoValue<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  if (value instanceof Date) return value;
  globalDemoStore.__rtsDemoStoreProxyCache ??= new WeakMap<object, unknown>();
  globalDemoStore.__rtsDemoStoreProxyTargets ??= new WeakSet<object>();
  if (globalDemoStore.__rtsDemoStoreProxyTargets.has(value as object)) return value;
  const cached = globalDemoStore.__rtsDemoStoreProxyCache.get(value as object);
  if (cached) return cached as T;
  const proxy = new Proxy(value as object, {
    get(target, property, receiver) {
      return proxiedDemoValue(Reflect.get(target, property, receiver));
    },
    set(target, property, nextValue) {
      const result = Reflect.set(target, property, nextValue);
      if (!globalDemoStore.__rtsDemoStoreNormalizing && globalDemoStore.__rtsDemoStore) {
        schedulePersistedDemoStoreSave(`mutation:${String(property)}`);
      }
      return result;
    },
    deleteProperty(target, property) {
      const result = Reflect.deleteProperty(target, property);
      if (!globalDemoStore.__rtsDemoStoreNormalizing && globalDemoStore.__rtsDemoStore) {
        schedulePersistedDemoStoreSave(`delete:${String(property)}`);
      }
      return result;
    }
  });
  globalDemoStore.__rtsDemoStoreProxyCache.set(value as object, proxy);
  globalDemoStore.__rtsDemoStoreProxyTargets.add(proxy);
  return proxy as T;
}

function installDemoStore(store: DemoStore) {
  globalDemoStore.__rtsDemoStoreProxyCache = new WeakMap<object, unknown>();
  globalDemoStore.__rtsDemoStoreProxyTargets = new WeakSet<object>();
  globalDemoStore.__rtsDemoStoreRaw = store;
  globalDemoStore.__rtsDemoStore = proxiedDemoValue(store);
  registerPersistedDemoStoreShutdown();
}

export function installPersistedDemoStore(snapshot: unknown) {
  if (!snapshot || typeof snapshot !== "object") return;
  installDemoStore(snapshot as DemoStore);
  normalizeDemoStore("hydrate");
}

export function demoStoreSnapshot() {
  demoStore();
  return globalDemoStore.__rtsDemoStoreRaw ?? globalDemoStore.__rtsDemoStore!;
}

export function replaceDemoStoreSnapshot(snapshot: unknown) {
  installPersistedDemoStore(snapshot);
}

export function hasDemoStoreSnapshot() {
  return Boolean(globalDemoStore.__rtsDemoStoreRaw ?? globalDemoStore.__rtsDemoStore);
}

function cleanSelfDiplomacy(store: DemoStore) {
  for (const [nationId, stats] of Object.entries(store.stats)) {
    const raw = stats as Record<string, unknown>;
    const cleanList = (value: unknown) => Array.isArray(value)
      ? Array.from(new Set((value as string[]).filter((id) => typeof id === "string" && id && id !== nationId)))
      : [];
    raw.enemies = cleanList(raw.enemies);
    raw.alliances = cleanList(raw.alliances);
    raw.alliance = cleanList(raw.alliance);
    raw.war_declarations = (Array.isArray(raw.war_declarations) ? raw.war_declarations as Array<Record<string, unknown>> : [])
      .filter((war) => war.attacker_nation_id !== war.defender_nation_id);
  }
  store.warDeclarations = (store.warDeclarations ?? []).filter((war) => war.attacker_nation_id !== war.defender_nation_id);
  store.militaryAccess = (store.militaryAccess ?? []).filter((access) => access.from_nation_id !== access.to_nation_id);
}

function blankShipTemplateStats(kind: string | null | undefined) {
  const normalized = String(kind ?? "").toLowerCase();
  if (/dreadnought/.test(normalized)) return { hp: 32000, damage: 5300, reload: 30, speedKph: 20, viewRangePixels: 25 };
  if (/heavy cruiser/.test(normalized)) return { hp: 18000, damage: 1700, reload: 15, speedKph: 40, viewRangePixels: 25 };
  if (/cruiser/.test(normalized)) return { hp: 5500, damage: 1200, reload: 10, speedKph: 50, viewRangePixels: 20 };
  if (/destroyer/.test(normalized)) return { hp: 1500, damage: 384, reload: 4, speedKph: 75, viewRangePixels: 25 };
  if (/gun boat|gunboat/.test(normalized)) return { hp: 2000, damage: 176, reload: 5, speedKph: 90, viewRangePixels: 15 };
  return null;
}

function normalizeBlankShipStats(store: DemoStore) {
  let changed = false;
  store.units = store.units.map((unit) => {
    if (unit.nation_id !== demoBlankTileFaction.id || unit.unit_role !== "ship") return unit;
    const template = blankShipTemplateStats(unit.kind);
    if (!template) return unit;
    const currentMaxHp = Number(unit.ship_max_hp ?? unit.ship_hp ?? template.hp);
    const currentHp = Number(unit.ship_hp ?? currentMaxHp);
    const hpRatio = Number.isFinite(currentMaxHp) && currentMaxHp > 0 && Number.isFinite(currentHp)
      ? Math.max(0, Math.min(1, currentHp / currentMaxHp))
      : 1;
    const nextShipHp = Math.round(template.hp * hpRatio);
    if (
      Number(unit.ship_max_hp) === template.hp &&
      Number(unit.ship_hp) === nextShipHp &&
      Number(unit.ship_damage) === template.damage &&
      Number(unit.ship_reload_seconds) === template.reload &&
      Number(unit.speed_kph) === template.speedKph &&
      Number(unit.view_range_pixels) === template.viewRangePixels &&
      Number(unit.view_range) === template.viewRangePixels
    ) return unit;
    changed = true;
    return {
      ...unit,
      ship_hp: nextShipHp,
      ship_max_hp: template.hp,
      ship_damage: template.damage,
      ship_reload_seconds: template.reload,
      speed_kph: template.speedKph,
      view_range_pixels: template.viewRangePixels,
      view_range: template.viewRangePixels
    };
  });
  return changed;
}

function createSeedDemoStore(): DemoStore {
  return {
    tiles: [...sampleTiles],
    edges: [...sampleEdges],
    units: [...sampleUnits],
    nations: [...demoNations, demoBlankTileFaction],
    battles: [],
    stats: {
      ...Object.fromEntries(demoNations.map((nation) => [nation.id, createDemoStats(nation.id)])),
      [demoBlankTileFaction.id]: { ...createDemoStats(demoBlankTileFaction.id), morale: 0, fuel: 0, imported: true }
    },
    researched: {},
    buildRequests: [],
    messages: [],
    diplomaticMail: [],
    militaryAccess: [],
    warDeclarations: [],
    auditLogs: [],
    battleHistory: [],
    puppetRelations: [],
    techCards: [],
    techEras: [...defaultTechEras],
    unitClasses: [],
    unitEras: [...defaultUnitEras],
    unlockedUnits: {},
    reviewedTrees: {}
  };
}

function normalizeDemoStore(reason = "access") {
  const store = globalDemoStore.__rtsDemoStoreRaw ?? globalDemoStore.__rtsDemoStore;
  if (!store) return;
  let blankShipRangesChanged = false;
  globalDemoStore.__rtsDemoStoreNormalizing = true;
  try {
    store.warDeclarations ??= [];
    store.techCards = normalizeTechCards(store.techCards);
    if (!Array.isArray(store.techEras)) {
      store.techEras = [...defaultTechEras];
    }
    if (!Array.isArray(store.unitClasses)) {
      store.unitClasses = [];
    }
    if (!Array.isArray(store.unitEras)) {
      store.unitEras = [...defaultUnitEras];
    }
    if (!store.unlockedUnits) {
      store.unlockedUnits = {};
    }
    for (const era of defaultTechEras) {
      if (!store.techEras.some((item) => item.id === era.id)) {
        store.techEras.push(era);
      }
    }
    for (const era of defaultUnitEras) {
      if (!store.unitEras.some((item) => item.id === era.id)) {
        store.unitEras.push(era);
      }
    }
    if (!store.nations.some((nation) => nation.id === demoBlankTileFaction.id)) {
      store.nations.push(demoBlankTileFaction);
    }
    if (!store.stats[demoBlankTileFaction.id]) {
      store.stats[demoBlankTileFaction.id] = { ...createDemoStats(demoBlankTileFaction.id), morale: 0, fuel: 0, imported: true };
    }
    const blankStats = store.stats[demoBlankTileFaction.id] as Record<string, unknown>;
    const raw = ((blankStats.raw_private_json as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
    if (!Array.isArray(raw.blank_defender_templates)) {
      raw.blank_defender_templates = defaultBlankDefenderTemplates;
    }
    raw.blank_defender_strength = raw.blank_defender_strength ?? "random";
    blankStats.raw_private_json = raw;
    store.tiles = store.tiles.map((tile) => ({
      ...tile,
      owner_nation_id: tile.owner_nation_id ?? demoBlankTileFaction.id
    }));
    store.units = store.units.filter((unit) =>
      unit.kind !== "Pavel Division" && !unit.kind.includes("Verification")
    );
    blankShipRangesChanged = normalizeBlankShipStats(store);
    cleanSelfDiplomacy(store);
  } finally {
    globalDemoStore.__rtsDemoStoreNormalizing = false;
  }
  if (blankShipRangesChanged) schedulePersistedDemoStoreSave("blank-ship-stat-normalize");
  if (reason === "hydrate") schedulePersistedDemoStoreSave("hydrate-normalize");
}

export function demoStore() {
  if (!globalDemoStore.__rtsDemoStore) {
    installDemoStore(createSeedDemoStore());
  }
  normalizeDemoStore();
  return globalDemoStore.__rtsDemoStore!;
}

export function demoProfileFromRole(role: string | undefined, nationId?: string | null): Profile | null {
  if (role === "admin") return demoAdminProfile;
  if (role === "player") {
    return demoNationProfiles.find((profile) => profile.nation_id === nationId) ?? demoNationProfiles[0] ?? null;
  }
  return null;
}

export function demoProfileFromRequest(request: NextRequest): Profile | null {
  if (!demoModeEnabled) return null;
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Demo ")) {
    const [, role, nationId] = auth.split(" ");
    return demoProfileFromRole(role, nationId);
  }
  return demoProfileFromRole(
    request.cookies.get("rts_demo_role")?.value,
    request.cookies.get("rts_demo_nation_id")?.value
  );
}

export function demoStatsForNation(nationId: string | null) {
  if (!nationId) return null;
  return demoStore().stats[nationId] ?? createDemoStats(nationId);
}

export function treeForNation(nationId: string | null) {
  if (!nationId) return demoTechTrees[0];
  const stats = globalDemoStore.__rtsDemoStore?.stats?.[nationId] as Record<string, unknown> | undefined;
  const raw = ((stats?.raw_private_json as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
  const ideology = String(stats?.ideology ?? raw.ideology ?? "").trim().toLowerCase();
  const assigned = demoTechTrees.find((tree) =>
    tree.id.toLowerCase() === ideology ||
    tree.ideology.toLowerCase() === ideology ||
    tree.name.toLowerCase() === ideology
  );
  if (assigned) return assigned;
  const index = Math.abs(nationId.split("").reduce((sum, char) => sum + char.charCodeAt(0), 0)) % demoTechTrees.length;
  return demoTechTrees[index];
}
