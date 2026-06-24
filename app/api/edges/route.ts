import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse, profileFromRequest } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-server";
import { demoModeEnabled, demoStoreSnapshot } from "@/lib/demo";

const edgeSchema = z.object({
  tile_a_id: z.string().min(1),
  tile_b_id: z.string().min(1)
});

export async function GET(request: NextRequest) {
  try {
    await profileFromRequest(request);
    if (demoModeEnabled) return Response.json(demoStoreSnapshot().edges);
    const { data, error } = await supabaseAdmin.from("tile_edges").select("*");
    if (error) throw error;
    return Response.json(Array.isArray(data) ? data : []);
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    await adminFromRequest(request);
    const payload = edgeSchema.parse(await request.json());
    const sorted = [payload.tile_a_id, payload.tile_b_id].sort();
    if (demoModeEnabled) {
      const edge = {
        id: `demo-edge-${sorted[0]}-${sorted[1]}`,
        tile_a_id: sorted[0],
        tile_b_id: sorted[1]
      };
      const store = demoStoreSnapshot();
      store.edges = [...store.edges.filter((item) => item.id !== edge.id), edge];
      return Response.json(edge);
    }
    const { data, error } = await supabaseAdmin
      .from("tile_edges")
      .upsert({ tile_a_id: sorted[0], tile_b_id: sorted[1] })
      .select()
      .single();
    if (error) throw error;
    return Response.json(data);
  } catch (error) {
    return errorResponse(error);
  }
}
