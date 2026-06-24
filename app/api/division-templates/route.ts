import { NextRequest } from "next/server";
import { z } from "zod";
import { errorResponse, profileFromRequest } from "@/lib/api-auth";
import { demoModeEnabled, demoStatsForNation, demoStore } from "@/lib/demo";
import { supabaseAdmin } from "@/lib/supabase-server";

type DivisionTemplate = {
  id: string;
  name: string;
  vehicle_composition: Record<string, number>;
  created_at: string;
};

const templateSchema = z.object({
  name: z.string().min(1).max(120),
  vehicle_composition: z.record(z.number().int().positive())
});

const deleteSchema = z.object({
  id: z.string().min(1)
});

function sanitizeTemplates(value: unknown): DivisionTemplate[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    const composition = record.vehicle_composition;
    if (!composition || typeof composition !== "object" || Array.isArray(composition)) return [];
    const cleanComposition = Object.fromEntries(
      Object.entries(composition as Record<string, unknown>)
        .map(([model, count]) => [String(model), Math.floor(Number(count))])
        .filter(([model, count]) => String(model).trim() && Number(count) > 0)
    );
    if (!Object.keys(cleanComposition).length) return [];
    return [{
      id: String(record.id ?? crypto.randomUUID()),
      name: String(record.name ?? "Division Template").trim() || "Division Template",
      vehicle_composition: cleanComposition,
      created_at: String(record.created_at ?? new Date().toISOString())
    }];
  });
}

function templatesFromRaw(raw: Record<string, unknown>) {
  return sanitizeTemplates(raw.division_templates);
}

export async function GET(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (!profile.nation_id) throw new Error("Only nation players can use division templates.");
    if (demoModeEnabled) {
      const stats = demoStatsForNation(profile.nation_id) as Record<string, unknown>;
      const raw = ((stats.raw_private_json as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
      return Response.json(templatesFromRaw(raw));
    }
    const { data, error } = await supabaseAdmin.from("nation_stats").select("raw_private_json").eq("nation_id", profile.nation_id).maybeSingle();
    if (error) throw error;
    return Response.json(templatesFromRaw((data?.raw_private_json ?? {}) as Record<string, unknown>));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (!profile.nation_id) throw new Error("Only nation players can use division templates.");
    const payload = templateSchema.parse(await request.json());
    const template: DivisionTemplate = {
      id: crypto.randomUUID(),
      name: payload.name.trim(),
      vehicle_composition: payload.vehicle_composition,
      created_at: new Date().toISOString()
    };

    if (demoModeEnabled) {
      const store = demoStore();
      const stats = (store.stats[profile.nation_id] ?? demoStatsForNation(profile.nation_id)) as Record<string, unknown>;
      const raw = ((stats.raw_private_json as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
      stats.raw_private_json = { ...raw, division_templates: [template, ...templatesFromRaw(raw)] };
      stats.updated_at = new Date().toISOString();
      store.stats[profile.nation_id] = stats as (typeof store.stats)[string];
      return Response.json(template);
    }

    const { data: current, error: fetchError } = await supabaseAdmin.from("nation_stats").select("*").eq("nation_id", profile.nation_id).maybeSingle();
    if (fetchError) throw fetchError;
    const raw = ((current?.raw_private_json as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
    const raw_private_json = { ...raw, division_templates: [template, ...templatesFromRaw(raw)] };
    const { error } = await supabaseAdmin.from("nation_stats").upsert({
      ...(current ?? {}),
      nation_id: profile.nation_id,
      raw_private_json,
      updated_at: new Date().toISOString()
    });
    if (error) throw error;
    return Response.json(template);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (!profile.nation_id) throw new Error("Only nation players can use division templates.");
    const payload = deleteSchema.parse(await request.json());
    if (demoModeEnabled) {
      const store = demoStore();
      const stats = (store.stats[profile.nation_id] ?? demoStatsForNation(profile.nation_id)) as Record<string, unknown>;
      const raw = ((stats.raw_private_json as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
      stats.raw_private_json = { ...raw, division_templates: templatesFromRaw(raw).filter((template) => template.id !== payload.id) };
      stats.updated_at = new Date().toISOString();
      store.stats[profile.nation_id] = stats as (typeof store.stats)[string];
      return Response.json({ ok: true });
    }
    const { data: current, error: fetchError } = await supabaseAdmin.from("nation_stats").select("*").eq("nation_id", profile.nation_id).maybeSingle();
    if (fetchError) throw fetchError;
    const raw = ((current?.raw_private_json as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
    const raw_private_json = { ...raw, division_templates: templatesFromRaw(raw).filter((template) => template.id !== payload.id) };
    const { error } = await supabaseAdmin.from("nation_stats").upsert({
      ...(current ?? {}),
      nation_id: profile.nation_id,
      raw_private_json,
      updated_at: new Date().toISOString()
    });
    if (error) throw error;
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
