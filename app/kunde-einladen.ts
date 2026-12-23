// Supabase Edge Function "kunde-einladen"
// Lädt einen neuen Kunden per E-Mail ein und legt sein Profil an.
// Darf nur von einem Admin der ClearDesk-App aufgerufen werden.
// Einrichtung: Supabase → Edge Functions → Deploy a new function → Via Editor,
// Name genau: kunde-einladen, diesen Text komplett einfügen, Deploy.
import { createClient } from "npm:@supabase/supabase-js@2";

const APP_URL = "https://www.cleardesk-service.de/app/";
const cors = {
  "Access-Control-Allow-Origin": "https://www.cleardesk-service.de",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Nur POST" }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });

    // Wer ruft auf? Nur angemeldete Admins.
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: who } = await admin.auth.getUser(token);
    if (!who?.user) return json({ error: "Nicht angemeldet" }, 401);
    const { data: me } = await admin.from("profiles").select("is_admin").eq("id", who.user.id).single();
    if (!me?.is_admin) return json({ error: "Keine Berechtigung" }, 403);
    // Zwei-Faktor: Ist ein zweiter Faktor eingerichtet, muss die Anmeldung mit Code erfolgt sein
    const aal = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal;
    if ((who.user.factors ?? []).some((f: any) => f.status === "verified") && aal !== "aal2") return json({ error: "Bitte mit Zwei-Faktor-Code anmelden" }, 403);

    // Eingaben prüfen
    const b = await req.json();
    const email = String(b.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return json({ error: "E-Mail-Adresse ungültig" }, 400);
    const firma = String(b.firma ?? "").trim().slice(0, 120);
    const vertrag = ["monat", "aufwand", "projekt"].includes(b.vertrag) ? b.vertrag : "monat";
    const paket_std = Math.min(200, Math.max(1, parseInt(b.paket_std, 10) || 10));
    const projekt_name = String(b.projekt_name ?? "").trim().slice(0, 120);

    // Einladen (Kunde legt sein Passwort über den Link selbst fest)
    const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: APP_URL });
    if (error) {
      const msg = /already been registered|already registered|exists/i.test(error.message)
        ? "Für diese E-Mail gibt es schon einen Zugang."
        : /rate limit/i.test(error.message) ? "Zu viele E-Mails in kurzer Zeit. Bitte später erneut versuchen." : error.message;
      return json({ error: msg }, 400);
    }

    const { error: pe } = await admin.from("profiles").upsert({ id: data.user.id, email, firma, vertrag, paket_std, projekt_name });
    if (pe) return json({ error: "Eingeladen, aber Profil nicht gespeichert: " + pe.message }, 500);
    return json({ ok: true });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
