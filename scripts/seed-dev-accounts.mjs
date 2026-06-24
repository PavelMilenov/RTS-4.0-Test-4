import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";

const nations = [
  "USSR",
  "Serbia",
  "Rome",
  "Israel",
  "Egypt",
  "Yugoslavia",
  "Ukraine",
  "Poland",
  "Burgundy",
  "Morocco",
  "China",
  "North Korea",
  "Japan",
  "USA",
  "USSN",
  "The Empire of the United Netherlands",
  "Estonia",
  "Sweden",
  "Norway"
];

function loadEnvFile(fileName) {
  const envPath = resolve(process.cwd(), fileName);
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index === -1) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

function slug(name) {
  return name
    .toLowerCase()
    .replace(/the empire of the united netherlands/g, "united-netherlands")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

loadEnvFile(".env.local");

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
const adminEmail = process.env.DEV_ADMIN_EMAIL ?? "pavel@example.com";
const adminPassword = process.env.DEV_ADMIN_PASSWORD ?? "Pavel-dev-password-ChangeMe1!";
const playerPassword = process.env.DEV_PLAYER_PASSWORD ?? "Nation-dev-password-ChangeMe1!";
const emailDomain = process.env.DEV_PLAYER_EMAIL_DOMAIN ?? "example.test";

if (!url || !serviceRole) {
  throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local.");
}

const supabase = createClient(url, serviceRole, {
  auth: { persistSession: false }
});

async function upsertUser(email, password) {
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true
  });

  if (!error && data.user) return data.user;

  if (!error?.message?.toLowerCase().includes("already")) {
    throw error;
  }

  const { data: users, error: listError } = await supabase.auth.admin.listUsers();
  if (listError) throw listError;
  const existing = users.users.find((user) => user.email === email);
  if (!existing) throw new Error(`Could not find existing auth user for ${email}.`);

  const { data: updated, error: updateError } = await supabase.auth.admin.updateUserById(existing.id, {
    password,
    email_confirm: true
  });
  if (updateError) throw updateError;
  return updated.user;
}

const admin = await upsertUser(adminEmail, adminPassword);
await supabase.from("profiles").upsert({
  id: admin.id,
  display_name: "Pavel",
  role: "admin",
  nation_id: null
});

for (const nationName of nations) {
  const email = `${slug(nationName)}@${emailDomain}`;
  const user = await upsertUser(email, playerPassword);
  const { data: nation, error: nationError } = await supabase
    .from("nations")
    .select("id")
    .eq("name", nationName)
    .single();
  if (nationError) throw nationError;

  await supabase.from("profiles").upsert({
    id: user.id,
    display_name: `${nationName} Player`,
    role: "player",
    nation_id: nation.id
  });

  await supabase
    .from("nations")
    .update({ player_profile_id: user.id })
    .eq("id", nation.id);
}

console.log(`Seeded Pavel admin: ${adminEmail}`);
console.log(`Seeded ${nations.length} nation player accounts using password from DEV_PLAYER_PASSWORD.`);
