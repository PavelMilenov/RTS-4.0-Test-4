import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse, profileFromRequest } from "@/lib/api-auth";
import { demoModeEnabled, demoStore } from "@/lib/demo";

const puppetSchema = z.object({
  id: z.string().optional(),
  puppeteer_nation_id: z.string().min(1),
  puppet_nation_id: z.string().min(1),
  active: z.boolean().default(true),
  notes: z.string().optional().default(""),
  publicAnnouncement: z.boolean().optional().default(false)
});

export async function GET(request: NextRequest) {
  try {
    const profile = await profileFromRequest(request);
    if (demoModeEnabled) {
      const store = demoStore();
      const rows = profile.role === "admin"
        ? store.puppetRelations
        : store.puppetRelations.filter((row) => row.active && row.puppeteer_nation_id === profile.nation_id);
      return Response.json(rows.map((row) => ({
        ...row,
        puppeteer: store.nations.find((nation) => nation.id === row.puppeteer_nation_id) ?? null,
        puppet: store.nations.find((nation) => nation.id === row.puppet_nation_id) ?? null
      })));
    }
    return Response.json([]);
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    await adminFromRequest(request);
    const payload = puppetSchema.parse(await request.json());
    if (payload.puppeteer_nation_id === payload.puppet_nation_id) throw new Error("A nation cannot puppet itself.");
    if (demoModeEnabled) {
      const store = demoStore();
      const id = payload.id ?? crypto.randomUUID();
      const row = {
        id,
        puppeteer_nation_id: payload.puppeteer_nation_id,
        puppet_nation_id: payload.puppet_nation_id,
        active: payload.active,
        notes: payload.notes,
        updated_at: new Date().toISOString(),
        created_at: new Date().toISOString()
      };
      store.puppetRelations = [...store.puppetRelations.filter((item) => item.id !== id), row];
      if (payload.publicAnnouncement) {
        const puppeteer = store.nations.find((nation) => nation.id === payload.puppeteer_nation_id)?.name ?? payload.puppeteer_nation_id;
        const puppet = store.nations.find((nation) => nation.id === payload.puppet_nation_id)?.name ?? payload.puppet_nation_id;
        store.messages.unshift({
          id: crypto.randomUUID(),
          channel: "global_events",
          body: `${puppet} has become a puppet of ${puppeteer}.`,
          created_at: new Date().toISOString(),
          profile_id: "demo-admin-pavel",
          nation_id: payload.puppeteer_nation_id
        });
      }
      return Response.json(row);
    }
    return Response.json(payload);
  } catch (error) {
    return errorResponse(error);
  }
}
