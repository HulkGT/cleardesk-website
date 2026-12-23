// Supabase Edge Function "abschluss"
// Erstellt die Auftragshistorie eines Kunden als PDF, schickt sie an den Kunden
// (Kopie an ClearDesk) und sperrt danach seinen Zugang. Nur für Admins.
// Benötigt das Secret SMTP_PASS (Passwort von info@cleardesk-service.de).
import { createClient } from "npm:@supabase/supabase-js@2";
import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";
import nodemailer from "npm:nodemailer@6.9.16";

const MAIL = "info@cleardesk-service.de";
const cors = {
  "Access-Control-Allow-Origin": "https://www.cleardesk-service.de",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const LBL: Record<string, string> = { neu: "Neu", arb: "In Arbeit", frage: "Rückfrage", ok: "Erledigt" };
const d = (s: string) => new Date(s).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" });
const hh = (m: number) => (Math.round((m / 60) * 100) / 100).toLocaleString("de-DE") + " Std.";
const eur = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
// Standard-PDF-Schrift kennt nicht alle Zeichen (z. B. č, ć, đ) -> ersetzen
const clean = (s: string) =>
  String(s ?? "").replace(/[čć]/g, "c").replace(/[ČĆ]/g, "C").replace(/đ/g, "dj").replace(/Đ/g, "Dj")
    .replace(/[„“”]/g, '"').replace(/[‚‘’]/g, "'").replace(/[–—]/g, "-").replace(/…/g, "...")
    .replace(/[^\x20-\x7E\u00a0-\u00ff€šžŠŽ\n]/g, "?");

async function makePdf(k: any, items: any[], zeiten: any[], msgs: any[]) {
  const pdf = await PDFDocument.create();
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const green = rgb(0.137, 0.251, 0.235), gold = rgb(0.85, 0.737, 0.52), grey = rgb(0.36, 0.42, 0.4);
  let page = pdf.addPage([595, 842]);
  let y = 800;
  const M = 50, W = 495;
  const newPage = () => { page = pdf.addPage([595, 842]); y = 800; };
  const wrap = (t: string, font: any, size: number, width: number) => {
    const out: string[] = [];
    for (const para of clean(t).split("\n")) {
      let line = "";
      for (const w of para.split(" ")) {
        const test = line ? line + " " + w : w;
        if (font.widthOfTextAtSize(test, size) > width && line) { out.push(line); line = w; } else line = test;
      }
      out.push(line);
    }
    return out;
  };
  const text = (t: string, o: { size?: number; bold?: boolean; color?: any; x?: number; width?: number } = {}) => {
    const size = o.size ?? 10, font = o.bold ? fb : f;
    for (const l of wrap(t, font, size, o.width ?? W)) {
      if (y < 60) newPage();
      page.drawText(l, { x: o.x ?? M, y, size, font, color: o.color ?? rgb(0.1, 0.14, 0.13) });
      y -= size + 4;
    }
  };
  const band = (t: string) => {
    if (y < 100) newPage();
    y -= 8;
    page.drawRectangle({ x: M, y: y - 6, width: W, height: 22, color: green });
    page.drawRectangle({ x: M, y: y - 6, width: 4, height: 22, color: gold });
    page.drawText(clean(t), { x: M + 12, y: y + 1, size: 11, font: fb, color: rgb(1, 1, 1) });
    y -= 28;
  };
  const row = (l: string, r: string, bold = false) => {
    const lines = wrap(l, bold ? fb : f, 10, W - 110);
    if (y - lines.length * 14 < 60) newPage();
    const top = y;
    lines.forEach((ln) => { page.drawText(ln, { x: M + 4, y, size: 10, font: bold ? fb : f }); y -= 14; });
    const rw = (bold ? fb : f).widthOfTextAtSize(clean(r), 10);
    page.drawText(clean(r), { x: M + W - 4 - rw, y: top, size: 10, font: bold ? fb : f });
    page.drawLine({ start: { x: M, y: y + 9 }, end: { x: M + W, y: y + 9 }, thickness: 0.5, color: rgb(0.88, 0.86, 0.83) });
    y -= 4;
  };

  // Kopf
  page.drawRectangle({ x: 0, y: 772, width: 595, height: 70, color: green });
  page.drawText("Clear", { x: M, y: 798, size: 24, font: fb, color: rgb(1, 1, 1) });
  page.drawText("Desk", { x: M + fb.widthOfTextAtSize("Clear", 24), y: 798, size: 24, font: fb, color: gold });
  page.drawText("Auftragshistorie", { x: 400, y: 802, size: 14, font: fb, color: rgb(1, 1, 1) });
  y = 745;
  text(k.firma || k.email, { size: 14, bold: true });
  text(`${k.email} · Kunde seit ${d(k.created_at)} · erstellt am ${d(new Date().toISOString())}`, { color: grey });
  const vt = k.vertrag === "aufwand" ? "Abrechnung nach Aufwand" : k.vertrag === "projekt" ? `Einzelauftrag: ${k.projekt_name || "-"}` : `Monatspaket ${k.paket_std} Stunden`;
  text("Vertrag: " + vt, { color: grey });

  // Vorgänge
  band(`Vorgänge (${items.length})`);
  if (!items.length) text("Keine Vorgänge.", { color: grey });
  for (const i of [...items].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const mins = zeiten.filter((z) => z.item_id === i.id).reduce((a, z) => a + z.minuten, 0);
    row(`${d(i.created_at)} · ${i.art} · #${i.id}\n${i.titel}` + (i.frist ? `\nFrist: ${d(i.frist + "T12:00:00")}` : "") +
      msgs.filter((m) => m.item_id === i.id).sort((a, b) => a.id - b.id).map((m) => `\n${m.von === "cd" ? "ClearDesk" : "Kunde"} (${d(m.created_at)}): ${m.text}`).join("") +
      (i.festpreis ? `\nFestpreis: ${i.fp_leistung || ""}${i.fp_betrag != null ? " - " + eur(+i.fp_betrag) : ""}` : ""),
      `${LBL[i.status] ?? i.status}${mins ? " · " + hh(mins) : ""}`);
  }

  // Stunden je Monat
  band("Stunden je Monat");
  const byMonth = new Map<string, { p: number; f: number }>();
  const fest = new Set(items.filter((i) => i.festpreis).map((i) => i.id));
  for (const z of zeiten) {
    const key = z.tag.slice(0, 7), e = byMonth.get(key) ?? { p: 0, f: 0 };
    if (fest.has(z.item_id)) e.f += z.minuten; else e.p += z.minuten;
    byMonth.set(key, e);
  }
  if (!byMonth.size) text("Keine Zeiten gebucht.", { color: grey });
  for (const [key, e] of [...byMonth.entries()].sort()) {
    const [yy, mm] = key.split("-");
    const name = new Date(+yy, +mm - 1, 15).toLocaleDateString("de-DE", { month: "long", year: "numeric" });
    row(name, hh(e.p) + (e.f ? ` (+ ${hh(e.f)} Festpreis)` : ""));
  }

  // Stundennachweis
  band("Stundennachweis");
  if (!zeiten.length) text("Keine Einträge.", { color: grey });
  for (const z of [...zeiten].sort((a, b) => a.tag.localeCompare(b.tag))) {
    const i = items.find((x) => x.id === z.item_id);
    row(`${d(z.tag + "T12:00:00")} · ${i ? i.titel.slice(0, 90) : "#" + z.item_id}${fest.has(z.item_id) ? " (Festpreis)" : ""}`, hh(z.minuten));
  }

  // Festpreise
  const fps = items.filter((i) => i.festpreis);
  band("Festpreis-Leistungen");
  if (!fps.length) text("Keine.", { color: grey });
  for (const i of fps) row(`${d(i.created_at)} · ${i.fp_leistung || i.titel} (${LBL[i.status] ?? i.status})`, i.fp_betrag != null ? eur(+i.fp_betrag) + " netto" : "-");
  if (fps.length) row("Summe Festpreise", eur(fps.reduce((a, i) => a + (+i.fp_betrag || 0), 0)) + " netto", true);

  y -= 10;
  text("Diese Übersicht dient Ihren Unterlagen. Maßgeblich für Beträge sind die Rechnungen von ClearDesk.", { size: 9, color: grey });
  text("ClearDesk · www.cleardesk-service.de · " + MAIL, { size: 9, color: grey });
  return await pdf.save();
}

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

    const pass = Deno.env.get("SMTP_PASS");
    if (!pass) return json({ error: "Secret SMTP_PASS fehlt in Supabase (Edge Functions → Secrets)." }, 500);

    const { client_id } = await req.json();
    const { data: k, error: ke } = await admin.from("profiles").select("*").eq("id", client_id).single();
    if (ke || !k) return json({ error: "Kunde nicht gefunden" }, 404);
    if (k.is_admin) return json({ error: "Admin kann nicht abgeschlossen werden" }, 400);
    const { data: items } = await admin.from("items").select("*").eq("client_id", client_id);
    const { data: zeiten } = await admin.from("zeiten").select("*").eq("client_id", client_id);

    const { data: msgs } = await admin.from("nachrichten").select("*").eq("client_id", client_id);

    const bytes = await makePdf(k, items ?? [], zeiten ?? [], msgs ?? []);
    const name = "ClearDesk_Auftragshistorie_" + clean(k.firma || "Kunde").replace(/[^A-Za-z0-9]+/g, "_") + ".pdf";

    const tr = nodemailer.createTransport({ host: "smtp.ionos.de", port: 465, secure: true, auth: { user: MAIL, pass } });
    await tr.sendMail({
      from: `"ClearDesk" <${MAIL}>`,
      to: k.email,
      bcc: MAIL,
      subject: "Ihre Auftragshistorie bei ClearDesk",
      text: `Guten Tag,\n\nvielen Dank für die Zusammenarbeit. Im Anhang finden Sie die Übersicht aller Vorgänge, Stunden und Festpreis-Leistungen für Ihre Unterlagen.\n\nIhr Zugang zum Kundenbereich wird damit geschlossen. Bei Fragen erreichen Sie uns weiterhin unter ${MAIL}.\n\nViele Grüße\nClearDesk\nwww.cleardesk-service.de`,
      attachments: [{ filename: name, content: bytes, contentType: "application/pdf" }],
    });

    const { error: ue } = await admin.from("profiles").update({ aktiv: false }).eq("id", client_id);
    if (ue) return json({ error: "PDF verschickt, aber Sperren fehlgeschlagen: " + ue.message }, 500);
    return json({ ok: true });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
