import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse, profileFromRequest } from "@/lib/api-auth";
import { demoModeEnabled, demoStore } from "@/lib/demo";

const fireSchema = z.object({
  attacker_unit_id: z.string(),
  target_tile_id: z.string(),
  howitzer_class: z.enum(["normal", "superheavy-fixed", "superheavy-mobile"]).default("normal")
});

function artilleryStats(howitzerClass: z.infer<typeof fireSchema>["howitzer_class"], strength: number) {
  if (howitzerClass === "superheavy-fixed") return { range: 4, damage: 15 };
  if (howitzerClass === "superheavy-mobile") return { range: 3, damage: 8 };
  return { range: 2, damage: Math.max(1, Math.ceil(strength / 16)) };
}

function tileDistance(startId: string, targetId: string, edges: Array<{ tile_a_id: string; tile_b_id: string }>) {
  if (startId === targetId) return 0;
  const visited = new Set([startId]);
  const queue: Array<{ id: string; distance: number }> = [{ id: startId, distance: 0 }];
  while (queue.length) {
    const current = queue.shift();
    if (!current) break;
    const neighbors = edges.flatMap((edge) =>
      edge.tile_a_id === current.id ? [edge.tile_b_id] : edge.tile_b_id === current.id ? [edge.tile_a_id] : []
    );
    for (const neighbor of neighbors) {
      if (visited.has(neighbor)) continue;
      if (neighbor === targetId) return current.distance + 1;
      visited.add(neighbor);
      queue.push({ id: neighbor, distance: current.distance + 1 });
    }
  }
  return Number.POSITIVE_INFINITY;
}

export async function GET(request: NextRequest) {
  try {
    await profileFromRequest(request);
    if (demoModeEnabled) return Response.json([]);
    return Response.json([]);
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    const profile = await adminFromRequest(request);
    const payload = await request.json();

    if (payload.action === "reload-reset") {
      return Response.json({ ok: true, action: "reload-reset" });
    }
    if (payload.action === "seed-artillery-test") {
      if (demoModeEnabled) {
        const store = demoStore();
        const tileId = String(payload.tile_id ?? "");
        const tile = store.tiles.find((item) => item.id === tileId) ?? store.tiles[0];
        const nation = store.nations.find((item) => item.id === tile?.owner_nation_id) ?? store.nations[0];
        if (!tile || !nation) throw new Error("Create/select a tile before seeding artillery.");
        const unit = {
          id: crypto.randomUUID(),
          nation_id: nation.id,
          tile_id: tile.id,
          kind: "Sandbox SPG Artillery",
          strength: 16,
          fuel: 0,
          immobile: false,
          vehicle_composition: { "Sandbox SPG": 16 }
        };
        store.units.push(unit);
        if (!tile.icons.includes("artillery")) tile.icons.push("artillery");
        return Response.json({ unit, tile });
      }
      return Response.json({ ok: true });
    }

    const body = fireSchema.parse(payload);
    if (demoModeEnabled) {
      const store = demoStore();
      const attacker = store.units.find((unit) => unit.id === body.attacker_unit_id);
      if (!attacker) throw new Error("Artillery unit not found.");
      if (!attacker.kind.toLowerCase().includes("spg") && !attacker.kind.toLowerCase().includes("artillery")) {
        throw new Error("Selected unit is not artillery.");
      }
      const { range, damage } = artilleryStats(body.howitzer_class, attacker.strength);
      const distance = tileDistance(attacker.tile_id, body.target_tile_id, store.edges);
      if (!Number.isFinite(distance)) throw new Error("Target tile is not connected to the artillery network.");
      if (distance > range) throw new Error(`Target is out of range. Distance ${distance}, range ${range}.`);
      const enemies = store.units.filter((unit) => unit.tile_id === body.target_tile_id && unit.nation_id !== attacker.nation_id);
      for (const enemy of enemies) {
        enemy.strength = Math.max(0, enemy.strength - damage);
      }
      store.units = store.units.filter((unit) => unit.strength > 0);
      store.messages.unshift({
        id: crypto.randomUUID(),
        channel: "global_events",
        body: `Artillery strike fired at ${store.tiles.find((tile) => tile.id === body.target_tile_id)?.label ?? "target tile"}: ${enemies.length} units affected.`,
        created_at: new Date().toISOString(),
        profile_id: profile.id,
        nation_id: attacker.nation_id
      });
      return Response.json({ range, distance, damage, affectedUnits: enemies.length });
    }

    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
