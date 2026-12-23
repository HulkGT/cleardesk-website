// Supabase Edge Function "abschluss"
// Schickt dem Kunden zum Vertragsende seine Auftragshistorie (das PDF erstellt die App in seiner Sprache),
// Kopie an ClearDesk, und sperrt danach seinen Zugang. Nur für Admins.
// Dateien: index.ts (diese) und zugangsmail.ts.
import { createClient } from "npm:@supabase/supabase-js@2";
import { MAIL, senden } from "./zugangsmail.ts";

const cors = {
  "Access-Control-Allow-Origin": "https://www.cleardesk-service.de",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const T: Record<string, { s: string; d: string; t: string }> = {
  de: { s: "Ihre Auftragshistorie bei ClearDesk", d: "Auftragshistorie", t: `Guten Tag,\n\nvielen Dank für die Zusammenarbeit. Im Anhang finden Sie die Übersicht aller Vorgänge, Stunden und Festpreis-Leistungen für Ihre Unterlagen.\n\nIhr Zugang zum Kundenbereich wird damit geschlossen. Bei Fragen erreichen Sie ClearDesk weiterhin unter ${MAIL}.\n\nViele Grüße` },
  hr: { s: "Vaša povijest naloga kod ClearDeska", d: "Povijest_naloga", t: `Poštovani,\n\nhvala Vam na suradnji. U prilogu se nalazi pregled svih predmeta, sati i usluga s fiksnom cijenom za Vašu evidenciju.\n\nVaš pristup korisničkom području time se zatvara. Za pitanja je ClearDesk i dalje dostupan na ${MAIL}.\n\nSrdačan pozdrav` },
  en: { s: "Your order history with ClearDesk", d: "Order_history", t: `Hello,\n\nThank you for working with ClearDesk. Attached you will find an overview of all tasks, hours and fixed-price services for your records.\n\nYour access to the client area will now be closed. If you have any questions, you can still reach ClearDesk at ${MAIL}.\n\nKind regards` },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Nur POST" }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: who } = await admin.auth.getUser(token);
    if (!who?.user) return json({ error: "Nicht angemeldet" }, 401);
    const { data: me } = await admin.from("profiles").select("is_admin").eq("id", who.user.id).single();
    if (!me?.is_admin) return json({ error: "Keine Berechtigung" }, 403);
    // Zwei-Faktor: Ist ein zweiter Faktor eingerichtet, muss die Anmeldung mit Code erfolgt sein
    const aal = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal;
    if ((who.user.factors ?? []).some((f: any) => f.status === "verified") && aal !== "aal2") return json({ error: "Bitte mit Zwei-Faktor-Code anmelden" }, 403);

    const { client_id, pdf } = await req.json();
    if (typeof pdf !== "string" || !pdf.startsWith("JVBERi") || pdf.length > 14e6) return json({ error: "PDF fehlt" }, 400);
    const { data: k, error: ke } = await admin.from("profiles").select("*").eq("id", client_id).single();
    if (ke || !k) return json({ error: "Kunde nicht gefunden" }, 404);
    if (k.is_admin) return json({ error: "Admin kann nicht abgeschlossen werden" }, 400);

    const t = T[k.sprache] ?? T.de;
    const firma = String(k.firma || "").replace(/đ/g, "d").replace(/Đ/g, "D").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    await senden(k.email, {
      bcc: MAIL, subject: t.s, text: `${t.t}\nClearDesk\nwww.cleardesk-service.de`,
      attachments: [{ filename: `ClearDesk_${t.d}${firma ? "_" + firma : ""}.pdf`, content: pdf, encoding: "base64", contentType: "application/pdf" }],
    });
    const { error: ue } = await admin.from("profiles").update({ aktiv: false }).eq("id", client_id);
    if (ue) return json({ error: "PDF verschickt, aber Sperren fehlgeschlagen: " + ue.message }, 500);
    return json({ ok: true });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
