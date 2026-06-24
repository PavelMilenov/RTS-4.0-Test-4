import { NextRequest } from "next/server";
import { z } from "zod";
import { errorResponse, profileFromRequest } from "@/lib/api-auth";
import { demoModeEnabled, demoStore } from "@/lib/demo";
import { supabaseAdmin } from "@/lib/supabase-server";

const accessSchema = z.object({
  from_nation_id: z.string().min(1),
  to_nation_id: z.string().min(1),
  active: z.boolean().default(true)
});

export async function GET(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (demoModeEnabled) {
      const store = demoStore();
      const visible = profile.role === "admin"
        ? store.militaryAccess
        : store.militaryAccess.filter((access) => access.from_nation_id === profile.nation_id || access.to_nation_id === profile.nation_id);
      return Response.json(visible.filter((access) => access.from_nation_id !== access.to_nation_id));
    }
    const query = supabaseAdmin.from("military_access").select("*").eq("active", true);
    if (profile.role !== "admin") {
      query.or(`from_nation_id.eq.${profile.nation_id},to_nation_id.eq.${profile.nation_id}`);
    }
    const { data, error } = await query;
    if (error) throw error;
    return Response.json(Array.isArray(data) ? data.filter((access) => access.from_nation_id !== access.to_nation_id) : []);
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    const payload = accessSchema.parse(await request.json());
    if (payload.from_nation_id === payload.to_nation_id) {
      throw new Error("Cannot create diplomacy with yourself.");
    }
    if (profile.role !== "admin" && profile.nation_id !== payload.to_nation_id) {
      throw new Error("Only the receiving country can grant military access.");
    }
    if (demoModeEnabled) {
      const store = demoStore();
      const existing = store.militaryAccess.find((access) =>
        access.from_nation_id === payload.from_nation_id && access.to_nation_id === payload.to_nation_id
      );
      if (existing) {
        existing.active = payload.active;
        return Response.json(existing);
      }
      const access = {
        id: crypto.randomUUID(),
        from_nation_id: payload.from_nation_id,
        to_nation_id: payload.to_nation_id,
        active: payload.active,
        created_at: new Date().toISOString()
      };
      store.militaryAccess.unshift(access);
      return Response.json(access);
    }
    const { data, error } = await supabaseAdmin
      .from("military_access")
      .upsert(payload, { onConflict: "from_nation_id,to_nation_id" })
      .select()
      .single();
    if (error) throw error;
    return Response.json(data);
  } catch (error) {
    return errorResponse(error);
  }
}
