// Supabase Edge Function "passwort-link" ("Passwort vergessen?" auf der Anmeldeseite)
// Schickt einem vorhandenen, aktiven Kunden einen Link in seiner Sprache. Ohne Anmeldung erreichbar, deshalb:
// immer dieselbe Antwort (verrät nicht, ob es die Adresse gibt) und höchstens 3 E-Mails je Kunde und 30 insgesamt pro Stunde.
// Dateien: index.ts (diese) und zugangsmail.ts. "Verify JWT" ist hier bewusst aus.
import { createClient } from "npm:@supabase/supabase-js@2";
import { APP_URL, senden, zugangsMail } from "./zugangsmail.ts";

const cors = {
  "Access-Control-Allow-Origin": "https://www.cleardesk-service.de",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function arbeiten(email: string) {
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: ks } = await admin.from("profiles").select("id, email, firma, aktiv, sprache").eq("email", email).limit(1);
  const k = ks?.[0];
  if (!k || !k.aktiv) return;
  const seit = new Date(Date.now() - 36e5).toISOString();
  const { data: a, error } = await admin.from("pw_anfragen").select("user_id").gte("at", seit).limit(100);
  if (error || a.length >= 30 || a.filter((x: any) => x.user_id === k.id).length >= 3) return;
  await admin.from("pw_anfragen").insert({ user_id: k.id });
  await admin.from("pw_anfragen").delete().lt("at", new Date(Date.now() - 864e5).toISOString());
  const { data, error: e } = await admin.auth.admin.generateLink({ type: "recovery", email: k.email, options: { redirectTo: APP_URL } });
  if (e) throw e;
  await senden(k.email, zugangsMail("recovery", k.sprache, data.properties.hashed_token, k.firma));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Nur POST" }, 405);
  let email = "";
  try { email = String((await req.json()).email ?? "").trim().toLowerCase(); } catch { /* leer */ }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return json({ error: "E-Mail-Adresse ungültig" }, 400);
  const lauf = arbeiten(email).catch((e) => console.error("passwort-link:", String(e?.message ?? e)));
  // Sofort antworten und im Hintergrund weiterarbeiten: Die Antwortzeit verrät so nichts.
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(lauf); else await lauf;
  return json({ ok: true });
});
