export type Nation = {
  id: string;
  name: string;
  color: string;
  description: string | null;
  player_profile_id: string | null;
  is_destroyed: boolean;
};

export type Tile = {
  id: string;
  label: string;
  x: number;
  y: number;
  polygon?: { x: number; y: number }[];
  owner_nation_id: string | null;
  terrain_type: string;
  resource_type: string;
  icons: string[];
  notes?: string | null;
  structure_levels?: Record<string, number>;
  capital_name?: string | null;
};

export type TileEdge = {
  id: string;
  tile_a_id: string;
  tile_b_id: string;
};

export type Unit = {
  id: string;
  nation_id: string;
  tile_id: string;
  kind: string;
  unit_role?: "division" | "convoy" | "ship";
  map_icon?: "tank" | "truck" | "infantry" | "armored_car" | "artillery" | "anti_tank";
  strength: number;
  manpower?: number;
  fuel: number;
  immobile: boolean;
  battle_lock_id?: string | null;
  vehicle_composition?: VehicleComposition;
  map_x?: number | null;
  map_y?: number | null;
  movement_order?: {
    destination_x: number;
    destination_y: number;
    destination_tile_id?: string | null;
    started_at: string;
    updated_at: string;
    speed_px_per_second: number;
    fuel_per_second: number;
    origin_x?: number;
    origin_y?: number;
    speed_multiplier?: number;
    waypoints?: Array<{ x: number; y: number; tile_id?: string | null }>;
  } | null;
  planned_movement_order?: {
    destination_x: number;
    destination_y: number;
    destination_tile_id?: string | null;
    speed_multiplier?: number;
    waypoints?: Array<{ x: number; y: number; tile_id?: string | null }>;
  } | null;
  movement_group?: number | null;
  ship_hp?: number;
  ship_max_hp?: number;
  ship_damage?: number;
  ship_reload_seconds?: number;
  ship_multi_target_max?: number;
  ship_selected_multi_target?: number;
  ship_target_id?: string | null;
  ship_last_fired_at?: string | null;
  view_range_pixels?: number;
  view_range?: number;
  speed_kph?: number;
  is_cargo_ship?: boolean;
  cargo_ship?: {
    mode: "empty" | "units" | "resources";
    unit_capacity: 16;
    resource_capacity: 50;
    loaded_division?: {
      id: string;
      kind: string;
      nation_id: string;
      strength: number;
      manpower?: number;
      vehicle_composition: VehicleComposition;
    } | null;
    resources?: Record<string, number>;
  } | null;
  convoy_cargo?: {
    resource_type: string;
    amount: number;
    from_nation_id: string;
    to_nation_id: string;
    truck_model: string;
    truck_count: number;
    status: "in_transit" | "halted" | "intercepted" | "returning" | "delivered" | "destroyed" | "hijacked";
    escort_unit_ids?: string[];
    military?: boolean;
    home_tile_id?: string | null;
    target_tile_id?: string | null;
    delivered_at?: string | null;
    intercepted_at?: string | null;
    capturing_nation_id?: string | null;
  } | null;
  detected_by_nation_ids?: string[];
};

export type VehicleClass = "wheeled" | "tankette" | "light" | "medium" | "heavy" | "super_heavy";

export type VehicleComposition = Record<string, number>;

export type Profile = {
  id: string;
  display_name: string;
  role: "admin" | "player";
  nation_id: string | null;
};

export type NationStats = {
  nation_id: string;
  fuel: number;
  manpower: number;
  industry: number;
  money: number;
  raw_private_json: Record<string, unknown>;
};

export type ActiveBattle = {
  id: string;
  tile_id: string;
  attacker_unit_id: string;
  defender_unit_id: string;
  status: "active" | "resolved";
  winner_nation_id: string | null;
  note?: string | null;
};

export type ChannelMessage = {
  id: string;
  channel: "politics" | "global_events";
  body: string;
  created_at: string;
  profile_id: string | null;
  nation_id: string | null;
};

export type DiplomaticMail = {
  id: string;
  from_nation_id: string;
  to_nation_id: string;
  subject: string;
  body: string;
  request_type: "military_access" | "alliance_offer" | "non_aggression_pact" | "trade_agreement" | "war_declaration" | "peace_offer" | "general";
  status: "pending" | "accepted" | "denied";
  created_at: string;
  responded_at?: string | null;
  admin_only?: boolean;
};

export type MilitaryAccess = {
  id: string;
  from_nation_id: string;
  to_nation_id: string;
  active: boolean;
  created_at: string;
};

export type TechTree = {
  id: string;
  name: string;
  ideology: string;
  color: string;
};

export type TechEra = {
  id: string;
  tree_id: string;
  name: string;
};

export type TechCard = {
  id: string;
  tree_id: string;
  era: string;
  category: string;
  name: string;
  preset: string;
  cost_bp: number;
  cost_rp: number;
  cost_gold: number;
  cost_fuel: number;
  origin_country: string | null;
  fictional_inspiration: string | null;
  special_features: string | null;
  description?: string | null;
  tier?: string | null;
  penetration?: string | null;
  costs?: Record<string, number>;
  stats: Record<string, unknown>;
  prerequisites: string[];
  x?: number;
  y?: number;
  reviewed?: boolean;
  unclear?: boolean;
  reference_image?: string | null;
};

export type UnitClass = {
  id: string;
  tree_id: string;
  era: string;
  section: string;
  name: string;
  origin_country: string | null;
  description: string;
  extra_info: string | null;
  tier: string | null;
  required_tech_ids: string[];
  x?: number;
  created_at?: string;
};

export type VehicleBuildRequest = {
  id: string;
  nation_id: string;
  tech_card_id: string | null;
  name: string;
  quantity: number;
  status: "pending" | "approved" | "denied";
  admin_note: string | null;
  created_at: string;
  request_type?: "vehicle" | "structure" | "division";
  tile_id?: string | null;
  structure_type?: string | null;
  vehicle_composition?: VehicleComposition;
  map_icon?: "tank" | "truck" | "infantry" | "armored_car" | "artillery" | "anti_tank";
  reserved_cost?: Partial<Record<"bp" | "rp" | "gold" | "currency" | "fuel", number>>;
  production_cost?: Record<string, number>;
  vehicle_class?: VehicleClass | string | null;
  model_name?: string | null;
  design_description?: string | null;
  special_feature?: string | null;
  special_feature_value?: number | null;
};
