// Gemeinsamer Baustein: E-Mails mit Zugangslink (Einladung, neues Passwort) auf Deutsch, Kroatisch und Englisch.
// Wird von den Funktionen "kunde-einladen" und "passwort-link" benutzt und mit beiden hochgeladen.
import nodemailer from "npm:nodemailer@6.9.16";

export const MAIL = "info@cleardesk-service.de";
export const APP_URL = "https://www.cleardesk-service.de/app/";
export type Art = "invite" | "recovery";

const T: Record<string, any> = {
  de: {
    invite: { s: "Ihr Zugang zum Kundenbereich von ClearDesk", h: "Willkommen bei ClearDesk", b: "Passwort festlegen",
      p: ["ClearDesk hat für {wer} einen persönlichen Kundenbereich eingerichtet. Dort schicken Sie Aufgaben, sehen den aktuellen Stand und Ihre Stunden.", "Bitte legen Sie jetzt Ihr Passwort fest:"] },
    recovery: { s: "Neues Passwort für den Kundenbereich von ClearDesk", h: "Neues Passwort", b: "Neues Passwort festlegen",
      p: ["für Ihren Zugang zum Kundenbereich wurde ein neues Passwort angefordert.", "Hier legen Sie es fest:"] },
    g: "Guten Tag,", sie: "Sie", ende: ["Der Link gilt nur kurze Zeit und nur einmal. Ist er abgelaufen? Öffnen Sie {app} und tippen Sie auf „Passwort vergessen?“, dann kommt ein neuer.", "Sie haben diese E-Mail nicht erwartet? Dann brauchen Sie nichts zu tun."], gr: "Viele Grüße", imp: "Impressum",
  },
  hr: {
    invite: { s: "Vaš pristup korisničkom području ClearDeska", h: "Dobro došli u ClearDesk", b: "Postavi lozinku",
      p: ["ClearDesk je za {wer} otvorio osobno korisničko područje. Ondje šaljete zadatke te vidite trenutačno stanje i svoje sate.", "Molimo sada postavite svoju lozinku:"] },
    recovery: { s: "Nova lozinka za korisničko područje ClearDeska", h: "Nova lozinka", b: "Postavi novu lozinku",
      p: ["za Vaš pristup korisničkom području zatražena je nova lozinka.", "Ovdje je možete postaviti:"] },
    g: "Poštovani,", sie: "Vas", ende: ["Poveznica vrijedi samo kratko i samo jednom. Istekla je? Otvorite {app} i dodirnite „Zaboravili ste lozinku?“, pa ćete dobiti novu.", "Niste očekivali ovu e-poruku? Tada ne morate ništa učiniti."], gr: "Srdačan pozdrav", imp: "Impressum",
  },
  en: {
    invite: { s: "Your access to the ClearDesk client area", h: "Welcome to ClearDesk", b: "Set password",
      p: ["ClearDesk has set up a personal client area for {wer}. There you can send tasks, check their progress and see your hours.", "Please set your password now:"] },
    recovery: { s: "New password for the ClearDesk client area", h: "New password", b: "Set new password",
      p: ["A new password was requested for your access to the client area.", "You can set it here:"] },
    g: "Hello,", sie: "you", ende: ["The link is valid for a short time and can be used once. Has it expired? Open {app} and tap “Forgot your password?” to get a new one.", "Were you not expecting this email? Then you do not need to do anything."], gr: "Kind regards", imp: "Legal notice",
  },
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

export function zugangsMail(art: Art, sprache: string, hash: string, firma: string) {
  const l = T[sprache] ? sprache : "de", t = T[l], a = t[art];
  // Token hinter dem #, damit er nie in Server-Protokollen landet. Eingelöst wird er erst beim Speichern des Passworts.
  const link = `${APP_URL}#token_hash=${encodeURIComponent(hash)}&type=${art}&lang=${l}`;
  const wer = firma.replace(/[\r\n]+/g, " ").trim() || t.sie;
  const p = a.p.map((x: string) => x.replace("{wer}", wer)), ende = t.ende.map((x: string) => x.replace("{app}", APP_URL));
  const imp = `https://www.cleardesk-service.de/${l === "de" ? "" : l + "/"}impressum.html`;
  const text = [t.g, ...p, link, ...ende, `${t.gr}\nClearDesk\nwww.cleardesk-service.de`, `${t.imp}: ${imp}`].join("\n\n");
  const abs = (x: string) => `<p style="margin:0 0 14px">${esc(x)}</p>`;
  const html = `<!DOCTYPE html><html lang="${l}"><body style="margin:0;background:#f3f1ec;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#1b2422">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#1B3330;padding:18px 28px;font-family:Georgia,serif;font-size:22px;font-weight:bold;color:#ffffff">Clear<span style="color:#D9BC85">Desk</span></td></tr>
<tr><td style="padding:26px 28px"><h1 style="margin:0 0 16px;font-family:Georgia,serif;font-size:22px">${esc(a.h)}</h1>${abs(t.g)}${p.map(abs).join("")}
<p style="margin:22px 0"><a href="${esc(link)}" style="display:inline-block;background:#23403C;color:#ffffff;text-decoration:none;font-weight:bold;padding:13px 24px;border-radius:10px">${esc(a.b)}</a></p>
<div style="font-size:14px;color:#5d6b67">${ende.map(abs).join("")}</div><p style="margin:18px 0 0">${esc(t.gr)}<br>ClearDesk</p></td></tr>
<tr><td style="padding:14px 28px;border-top:1px solid #e1ddd3;font-size:12px;color:#5d6b67">${MAIL} · <a href="https://www.cleardesk-service.de" style="color:#23403C">www.cleardesk-service.de</a> · <a href="${imp}" style="color:#23403C">${esc(t.imp)}</a></td></tr>
</table></td></tr></table></body></html>`;
  return { subject: a.s as string, text, html };
}

export async function senden(to: string, mail: { subject: string; text: string; html?: string; attachments?: any[]; bcc?: string }) {
  const pass = Deno.env.get("SMTP_PASS");
  if (!pass) throw new Error("Secret SMTP_PASS fehlt in Supabase (Edge Functions → Secrets).");
  const tr = nodemailer.createTransport({ host: "smtp.ionos.de", port: 465, secure: true, auth: { user: MAIL, pass } });
  await tr.sendMail({ from: `"ClearDesk" <${MAIL}>`, to, replyTo: MAIL, ...mail });
}
