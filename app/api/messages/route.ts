import { NextRequest } from "next/server";
import { z } from "zod";
import { adminFromRequest, errorResponse, profileFromRequest } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-server";
import { demoModeEnabled, demoStore } from "@/lib/demo";

const messageSchema = z.object({
  channel: z.enum(["politics", "global_events"]),
  body: z.string().min(1).max(8000)
});

export async function GET(request: NextRequest) {
  try {
    await profileFromRequest(request);
    if (demoModeEnabled) {
      const channel = request.nextUrl.searchParams.get("channel");
      const store = demoStore();
      return Response.json(store.messages
        .filter((message) => !channel || message.channel === channel)
        .map((message) => ({
          ...message,
          nations: message.nation_id ? store.nations.find((nation) => nation.id === message.nation_id) ?? null : null,
          profiles: null
        }))
        .slice(0, 100));
    }
    const channel = request.nextUrl.searchParams.get("channel");
    const query = supabaseAdmin
      .from("channel_messages")
      .select("*, profiles(display_name), nations(name, color)")
      .order("created_at", { ascending: false })
      .limit(100);
    if (channel) query.eq("channel", channel);
    const { data, error } = await query;
    if (error) throw error;
    return Response.json(Array.isArray(data) ? data : []);
  } catch (error) {
    return errorResponse(error, 401);
  }
}

export async function POST(request: NextRequest) {
  try {
    const payload = messageSchema.parse(await request.json());
    if (demoModeEnabled) {
      if (payload.channel === "global_events") await adminFromRequest(request);
      const profile = await profileFromRequest(request);
      const message = {
        id: crypto.randomUUID(),
        channel: payload.channel,
        body: payload.body,
        created_at: new Date().toISOString(),
        profile_id: profile.id,
        nation_id: profile.nation_id
      };
      demoStore().messages.unshift(message);
      return Response.json(message);
    }
    if (payload.channel === "global_events") {
      await adminFromRequest(request);
    }
    const profile = await profileFromRequest(request);
    const { data, error } = await supabaseAdmin
      .from("channel_messages")
      .insert({
        channel: payload.channel,
        body: payload.body,
        profile_id: profile.id,
        nation_id: profile.nation_id
      })
      .select()
      .single();
    if (error) throw error;
    return Response.json(data);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await adminFromRequest(request);
    const id = request.nextUrl.searchParams.get("id");
    const channel = request.nextUrl.searchParams.get("channel");
    if (demoModeEnabled) {
      const store = demoStore();
      const before = store.messages.length;
      if (id) store.messages = store.messages.filter((message) => message.id !== id);
      else if (channel === "politics" || channel === "global_events") store.messages = store.messages.filter((message) => message.channel !== channel);
      else throw new Error("Select a message or channel to clear.");
      return Response.json({ deleted: before - store.messages.length });
    }
    if (id) {
      const { error } = await supabaseAdmin.from("channel_messages").delete().eq("id", id);
      if (error) throw error;
      return Response.json({ deleted: 1 });
    }
    if (channel === "politics" || channel === "global_events") {
      const { error } = await supabaseAdmin.from("channel_messages").delete().eq("channel", channel);
      if (error) throw error;
      return Response.json({ deleted: "channel" });
    }
    throw new Error("Select a message or channel to clear.");
  } catch (error) {
    return errorResponse(error);
  }
}
