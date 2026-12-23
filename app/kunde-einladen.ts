// Supabase Edge Function "kunde-einladen"
// Legt einen neuen Kunden an und schickt ihm den Zugangslink in seiner Sprache (über IONOS).
// Mit { nochmal: true, client_id } bekommt ein vorhandener Kunde einen neuen Link.
// Darf nur von einem Admin der ClearDesk-App aufgerufen werden. Dateien: index.ts (diese) und zugangsmail.ts.
import { createClient } from "npm:@supabase/supabase-js@2";
import { APP_URL, senden, zugangsMail } from "./zugangsmail.ts";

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
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

    // Wer ruft auf? Nur angemeldete Admins, bei eingerichtetem zweiten Faktor nur mit Code.
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: who } = await admin.auth.getUser(token);
    if (!who?.user) return json({ error: "Nicht angemeldet" }, 401);
    const { data: me } = await admin.from("profiles").select("is_admin").eq("id", who.user.id).single();
    if (!me?.is_admin) return json({ error: "Keine Berechtigung" }, 403);
    const aal = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal;
    if ((who.user.factors ?? []).some((f: any) => f.status === "verified") && aal !== "aal2") return json({ error: "Bitte mit Zwei-Faktor-Code anmelden" }, 403);

    const b = await req.json();
    let art: "invite" | "recovery" = "invite", email = "", firma = "", sprache = "de";
    if (b.nochmal) {
      const { data: k } = await admin.from("profiles").select("*").eq("id", b.client_id).single();
      if (!k || k.is_admin) return json({ error: "Kunde nicht gefunden" }, 404);
      if (!k.aktiv) return json({ error: "Der Zugang ist gesperrt" }, 400);
      const { data: u } = await admin.auth.admin.getUserById(k.id);
      art = u?.user?.email_confirmed_at ? "recovery" : "invite";
      ({ email, firma, sprache } = k);
    } else {
      email = String(b.email ?? "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return json({ error: "E-Mail-Adresse ungültig" }, 400);
      firma = String(b.firma ?? "").trim().slice(0, 120);
      sprache = ["de", "hr", "en"].includes(b.sprache) ? b.sprache : "de";
    }

    const { data, error } = await admin.auth.admin.generateLink({ type: art, email, options: { redirectTo: APP_URL } });
    if (error || !data.user) {
      const m = error?.message ?? "Link konnte nicht erstellt werden";
      return json({ error: /already|exists/i.test(m) ? "Für diese E-Mail gibt es schon einen Zugang." : m }, 400);
    }

    if (!b.nochmal) {
      const { error: pe } = await admin.from("profiles").upsert({
        id: data.user.id, email, firma, sprache,
        vertrag: ["monat", "aufwand", "projekt"].includes(b.vertrag) ? b.vertrag : "monat",
        paket_std: Math.min(200, Math.max(1, parseInt(b.paket_std, 10) || 10)),
        projekt_name: String(b.projekt_name ?? "").trim().slice(0, 300),
        land: /^[A-Z]{2}$/.test(b.land ?? "") ? b.land : "DE",
        ust_id: /^[A-Z]{2}[A-Z0-9+*]{2,12}$/.test(b.ust_id ?? "") ? b.ust_id : "",
      });
      if (pe) return json({ error: "Zugang angelegt, aber Profil nicht gespeichert: " + pe.message }, 500);
    }
    try {
      await senden(email, zugangsMail(art, sprache, data.properties.hashed_token, firma));
    } catch (e) {
      return json({ ok: true, id: data.user.id, warnung: "Die E-Mail ging nicht raus: " + String((e as Error)?.message ?? e).slice(0, 200) });
    }
    return json({ ok: true, id: data.user.id });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
