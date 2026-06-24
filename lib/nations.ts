export const BLANK_TILE_FACTION_ID = "system-blank-tile-faction";
export const blankTileFaction = {
  id: BLANK_TILE_FACTION_ID,
  name: "Blank Tile Faction",
  color: "#8A8F86",
  description: "System neutral faction for blank/unowned guarded territory.",
  player_profile_id: null,
  is_destroyed: false
} as const;

export const starterNations = [
  { name: "USSR", color: "#A51616" },
  { name: "Serbia", color: "#A1CA5D" },
  { name: "Rome", color: "#7B5F9D" },
  { name: "Israel", color: "#116097" },
  { name: "Egypt", color: "#9FD31F" },
  { name: "Yugoslavia", color: "#800020" },
  { name: "Ukraine", color: "#04598B" },
  { name: "Poland", color: "#9D7D15" },
  { name: "Burgundy", color: "#212121" },
  { name: "Morocco", color: "#97B8D2" },
  { name: "China", color: "#CD4141" },
  { name: "North Korea", color: "#FC4E2A" },
  { name: "Japan", color: "#CF8256" },
  { name: "USA", color: "#083F7F" },
  { name: "USSN", color: "#638A7A" },
  { name: "The Empire of the United Netherlands", color: "#FF6A00" },
  { name: "Estonia", color: "#FF9B00" },
  { name: "Sweden", color: "#E0C240" },
  { name: "Norway", color: "#B14141" }
] as const;

export const terrainTypes = ["blank", "plains", "forest", "mountain", "desert", "urban", "water"] as const;
export const resourceTypes = ["blank", "factory", "oil", "iron", "research", "gold", "harbour", "tungsten"] as const;
export const tileIcons = [
  "capital",
  "city",
  "warehouse",
  "fortification",
  "harbour",
  "army",
  "division",
  "artillery",
  "superheavy artillery",
  "active battle"
] as const;

export type Role = "admin" | "player";
