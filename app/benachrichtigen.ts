// Supabase Edge Function "benachrichtigen"
// Verschickt offene Meldungen per E-Mail (IONOS):
//   an ClearDesk: neue Aufgabe oder neue Nachricht eines Kunden
//   an den Kunden: Rückfrage, Nachricht oder "erledigt" (ohne Inhalte, nur Hinweis mit Link)
// Die Meldungen legt die Datenbank selbst an (Tabelle meldungen). Die App stößt hier nur den Versand an.
// Benötigt das Secret SMTP_PASS (Passwort von info@cleardesk-service.de).
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.16";

const MAIL = "info@cleardesk-service.de";
const APP_URL = "https://www.cleardesk-service.de/app/";
const cors = {
  "Access-Control-Allow-Origin": "https://www.cleardesk-service.de",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const line = (s: unknown) => String(s ?? "").replace(/[\r\n\t]+/g, " ").trim();
const tag = (s: string) => s.split("-").reverse().join(".");

function mailCd(m: any, i: any, k: any, letzte: string) {
  const wer = line(k.firma || k.email);
  const neu = m.art === "neu";
  return {
    to: MAIL,
    replyTo: k.email,
    subject: `${neu ? "Neue Aufgabe" : "Neue Nachricht"} von ${wer} (#${i.id})`.slice(0, 180),
    text: `${wer} hat ${neu ? "etwas Neues geschickt" : "zu Vorgang #" + i.id + " geschrieben"}.\n\n` +
      `Art: ${i.art}\n${i.frist ? "Frist: " + tag(i.frist) + "\n" : ""}\n${i.titel}\n` +
      (letzte ? `\nNachricht:\n${letzte}\n` : "") + `\nZum Kundenbereich: ${APP_URL}\n`,
  };
}
function mailKunde(m: any, i: any, k: any) {
  const T: Record<string, Record<string, [string, string]>> = {
    de: {
      frage: [`ClearDesk hat eine Rückfrage (Vorgang #${i.id})`, `zu Ihrem Vorgang #${i.id} hat ClearDesk eine Rückfrage. Bitte antworten Sie im Kundenbereich, damit es weitergehen kann.`],
      nachricht: [`Neue Nachricht von ClearDesk (Vorgang #${i.id})`, `zu Ihrem Vorgang #${i.id} gibt es eine neue Nachricht im Kundenbereich.`],
      erledigt: [`Erledigt: Ihr Vorgang #${i.id}`, `Ihr Vorgang #${i.id} ist erledigt. Einzelheiten finden Sie im Kundenbereich.`],
    },
    hr: {
      frage: [`ClearDesk ima pitanje (predmet #${i.id})`, `ClearDesk ima pitanje o Vašem predmetu #${i.id}. Molimo odgovorite u korisničkom području kako bismo mogli nastaviti.`],
      nachricht: [`Nova poruka od ClearDeska (predmet #${i.id})`, `u korisničkom području čeka Vas nova poruka o predmetu #${i.id}.`],
      erledigt: [`Završeno: Vaš predmet #${i.id}`, `Vaš predmet #${i.id} je završen. Pojedinosti možete vidjeti u korisničkom području.`],
    },
    en: {
      frage: [`ClearDesk has a question (task #${i.id})`, `ClearDesk has a question about your task #${i.id}. Please reply in the client area so that work can continue.`],
      nachricht: [`New message from ClearDesk (task #${i.id})`, `There is a new message about your task #${i.id} in the client area.`],
      erledigt: [`Done: your task #${i.id}`, `Your task #${i.id} is done. You can find the details in the client area.`],
    },
  };
  const l = T[k.sprache] ? k.sprache : "de";
  const [subject, satz] = T[l][m.art] ?? T[l].nachricht;
  const [gruss, ende] = ({ de: ["Guten Tag,", "Viele Grüße"], hr: ["Poštovani,", "Srdačan pozdrav"], en: ["Hello,", "Kind regards"] } as Record<string, string[]>)[l];
  return {
    to: k.email,
    replyTo: MAIL,
    subject,
    text: `${gruss}\n\n${satz}\n\n${APP_URL}\n\n${ende}\nClearDesk\nwww.cleardesk-service.de`,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Nur POST" }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: who } = await admin.auth.getUser(token);
    if (!who?.user) return json({ error: "Nicht angemeldet" }, 401);
    const { data: me } = await admin.from("profiles").select("is_admin, aktiv").eq("id", who.user.id).single();
    if (!me || (!me.is_admin && !me.aktiv)) return json({ error: "Keine Berechtigung" }, 403);

    const pass = Deno.env.get("SMTP_PASS");
    if (!pass) return json({ error: "Secret SMTP_PASS fehlt in Supabase (Edge Functions → Secrets)." }, 500);

    // Offene Meldungen: Admin stößt alle an, ein Kunde nur seine eigenen
    let q = admin.from("meldungen").select("*").is("gesendet_at", null).lt("versuche", 5).order("id").limit(50);
    if (!me.is_admin) q = q.eq("client_id", who.user.id);
    const { data: offen, error: oe } = await q;
    if (oe) throw oe;
    if (!offen?.length) return json({ ok: true, gesendet: 0 });

    // Reservieren, damit zwei gleichzeitige Aufrufe nichts doppelt schicken
    const { data: mein, error: me2 } = await admin.from("meldungen").update({ gesendet_at: new Date().toISOString() })
      .in("id", offen.map((o: any) => o.id)).is("gesendet_at", null).select("*");
    if (me2) throw me2;

    // Je Vorgang und Empfänger nur eine E-Mail. "Neu" geht vor, sonst zählt die letzte Meldung.
    const gruppen = new Map<string, any[]>();
    for (const m of (mein ?? []).sort((a: any, b: any) => a.id - b.id)) {
      const key = m.item_id + "|" + m.an;
      gruppen.set(key, [...(gruppen.get(key) ?? []), m]);
    }
    const tr = nodemailer.createTransport({ host: "smtp.ionos.de", port: 465, secure: true, auth: { user: MAIL, pass } });
    let gesendet = 0, fehler = "";
    for (const ms of gruppen.values()) {
      const m = ms.find((x) => x.art === "neu") ?? ms[ms.length - 1];
      try {
        const { data: i } = await admin.from("items").select("*").eq("id", m.item_id).single();
        const { data: k } = await admin.from("profiles").select("*").eq("id", m.client_id).single();
        if (!i || !k) continue;
        if (m.an === "kunde" && !k.aktiv) continue; // gesperrte Kunden bekommen nichts mehr
        let letzte = "";
        if (m.an === "cd") {
          const { data: n } = await admin.from("nachrichten").select("text").eq("item_id", i.id).eq("von", "kunde").order("id", { ascending: false }).limit(1);
          letzte = n?.[0]?.text ?? "";
        }
        await tr.sendMail({ from: `"ClearDesk" <${MAIL}>`, ...(m.an === "cd" ? mailCd(m, i, k, letzte) : mailKunde(m, i, k)) });
        gesendet++;
      } catch (e) {
        fehler = String((e as Error)?.message ?? e).slice(0, 300);
        for (const x of ms) await admin.from("meldungen").update({ gesendet_at: null, versuche: x.versuche + 1, fehler }).eq("id", x.id);
      }
    }
    return fehler ? json({ error: "E-Mail konnte nicht gesendet werden: " + fehler, gesendet }, 502) : json({ ok: true, gesendet });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
