import { demoModeEnabled, demoStore } from "@/lib/demo";
import { supabaseAdmin } from "@/lib/supabase-server";

export async function notifyAdminIdeologyBonusNeeded(nationId: string, nationName: string, reason: string) {
  const subject = `Ideology Bonus needed: ${nationName}`;
  const body = [
    `${nationName} ${reason}`,
    "Assign or review their Ideology Bonus in Admin -> Private Stats.",
    "",
    `Open: /admin/stats?nation=${nationId}`
  ].join("\n");

  if (demoModeEnabled) {
    demoStore().diplomaticMail.unshift({
      id: crypto.randomUUID(),
      from_nation_id: nationId,
      to_nation_id: nationId,
      subject,
      body,
      request_type: "general",
      status: "pending",
      created_at: new Date().toISOString(),
      responded_at: null,
      admin_only: true
    });
    return;
  }

  const { error } = await supabaseAdmin.from("diplomatic_mail").insert({
    from_nation_id: nationId,
    to_nation_id: nationId,
    subject,
    body,
    request_type: "general",
    status: "pending",
    created_at: new Date().toISOString(),
    responded_at: null
  });
  if (error) throw error;
}

