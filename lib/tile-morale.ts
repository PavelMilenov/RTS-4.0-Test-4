import { BLANK_TILE_FACTION_ID } from "@/lib/nations";
import { supabaseAdmin } from "@/lib/supabase-server";

export function shouldApplyTileLossMorale(previousOwnerId: string | null | undefined, nextOwnerId: string | null | undefined) {
  return Boolean(previousOwnerId && previousOwnerId !== BLANK_TILE_FACTION_ID && previousOwnerId !== nextOwnerId);
}

function captureGainFor(previousOwnerId: string | null | undefined, nextOwnerId: string | null | undefined) {
  if (!previousOwnerId || !nextOwnerId || nextOwnerId === BLANK_TILE_FACTION_ID || previousOwnerId === nextOwnerId) return 0;
  return previousOwnerId === BLANK_TILE_FACTION_ID ? 0.5 : 1;
}

export function applyDemoTileCaptureMorale(
  statsByNation: Record<string, unknown>,
  previousOwnerId: string | null | undefined,
  nextOwnerId: string | null | undefined
) {
  let changed = false;
  if (shouldApplyTileLossMorale(previousOwnerId, nextOwnerId)) {
    const loserStats = statsByNation[previousOwnerId as string] as Record<string, unknown> | undefined;
    if (loserStats) {
      loserStats.morale = Number(loserStats.morale ?? 0) - 1;
      changed = true;
    }
  }
  const gain = captureGainFor(previousOwnerId, nextOwnerId);
  if (gain > 0) {
    const winnerStats = statsByNation[nextOwnerId as string] as Record<string, unknown> | undefined;
    if (winnerStats) {
      winnerStats.morale = Number(winnerStats.morale ?? 0) + gain;
      changed = true;
    }
  }
  return changed;
}

export const applyDemoTileLossMorale = applyDemoTileCaptureMorale;

async function addMorale(nationId: string, delta: number) {
  const { data, error } = await supabaseAdmin
    .from("nation_stats")
    .select("morale")
    .eq("nation_id", nationId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return false;
  const nextMorale = Number(data.morale ?? 0) + delta;
  const { error: updateError } = await supabaseAdmin
    .from("nation_stats")
    .update({ morale: nextMorale })
    .eq("nation_id", nationId);
  if (updateError) throw updateError;
  return true;
}

export async function applyTileCaptureMorale(previousOwnerId: string | null | undefined, nextOwnerId: string | null | undefined) {
  let changed = false;
  if (shouldApplyTileLossMorale(previousOwnerId, nextOwnerId)) {
    changed = await addMorale(previousOwnerId as string, -1) || changed;
  }
  const gain = captureGainFor(previousOwnerId, nextOwnerId);
  if (gain > 0) {
    changed = await addMorale(nextOwnerId as string, gain) || changed;
  }
  return changed;
}

export const applyTileLossMorale = applyTileCaptureMorale;
