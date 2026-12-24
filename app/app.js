/* ClearDesk Kunden-App: Login, Vorgänge, Rückfragen, Stundenstand.
   Dokumente werden NICHT hier gespeichert, sondern per E-Mail geschickt. */
(function () {
  'use strict';
  if (location.protocol === 'http:' && /(^|\.)cleardesk-service\.de$/.test(location.hostname)) return; // index.html leitet gerade auf https um
  var CFG = window.CD_CFG || {};
  var MAIL = CFG.mail || 'info@cleardesk-service.de';
  var $app = document.getElementById('app');
  var $who = document.getElementById('who');

  // Einladungs- oder Passwort-Link erkennen, bevor Supabase die Adresse aufräumt
  var LINK = (location.hash + location.search).match(/type=(invite|recovery)/);
  var linkType = LINK ? LINK[1] : null;
  // Neue Zugangs-E-Mails: #token_hash=…&type=…&lang=… (eingelöst wird erst beim Speichern des Passworts)
  var LP = new URLSearchParams(location.hash.replace(/^#/, ''));
  var linkToken = linkType ? LP.get('token_hash') || '' : '';

  // Sprache: Kunden wählen Deutsch, Kroatisch oder Englisch, der Admin-Bereich bleibt deutsch.
  // Texte stehen deutsch im Code; T() sucht die Übersetzung in lang-hr.js bzw. lang-en.js.
  var SPR = [['de', 'DE', 'Deutsch'], ['hr', 'HR', 'Hrvatski'], ['en', 'EN', 'English']];
  var LANG = 'de', TX = { hr: window.CD_HR || {}, en: window.CD_EN || {} };
  function gemerkt() { try { return localStorage.getItem('cd-lang') || ''; } catch (e) { return ''; } }
  function setLang(l) { LANG = TX[l] ? l : 'de'; document.documentElement.lang = LANG; }
  if (linkToken && LP.get('lang')) { try { localStorage.setItem('cd-lang', LP.get('lang')); } catch (e) {} }
  setLang(gemerkt() || (/^(hr|bs|sr)/i.test(navigator.language || '') ? 'hr' : /^en/i.test(navigator.language || '') ? 'en' : 'de'));
  function T(t, v) { var r = (LANG !== 'de' && Object.prototype.hasOwnProperty.call(TX[LANG], t) && TX[LANG][t]) || t; if (v) Object.keys(v).forEach(function (k) { r = r.split('{' + k + '}').join(v[k]); }); return r; }
  function loc() { return { de: 'de-DE', hr: 'hr-HR', en: 'en-GB' }[LANG]; }

  var ARTEN_DOK = ['Beleg / Quittung', 'Eingangsrechnung', 'Behördenpost', 'Vertrag', 'Sonstiges'];
  // Dritter Wert 'std' = Preis je Stunde (gebuchte Zeit × Preis), sonst Festpreis
  var LEISTUNGEN = [['Umstellung auf E-Rechnung', 160], ['Vorlagenpaket Geschäftspapiere', 250], ['Starterpaket „Online sichtbar“', 330], ['Logo-Gestaltung', 130], ['Gründungspaket „Firma in Deutschland starten“', 500], ['Einzelnes Schreiben (bis 1 Seite)', 30], ['Excel-Liste aufräumen', 45], ['Excel-Arbeiten', 55, 'std'], ['Sonstiges (eigener Preis)', 0]];
  function eur(n) { n = Number(n); return n.toLocaleString(loc(), { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }) + '\u00a0€'; }
  function jeStd(i) { return i.fp_einheit === 'std'; } // eigener Stundensatz statt Festpreis
  function fpArt(i) { return T(jeStd(i) ? 'Eigener Stundensatz' : 'Festpreis'); }
  function fpText(i, mw) { return i.festpreis ? T(i.fp_leistung || 'Festpreis') + (i.fp_betrag ? ' · ' + eur(i.fp_betrag) + (jeStd(i) ? '/' + T('Std.') : '') + (mw === false ? '' : ' ' + T('zzgl. MwSt.')) : '') : ''; }
  function fpSumme(i, min) { return i.fp_betrag == null ? null : jeStd(i) ? r2(min / 60 * i.fp_betrag) : +i.fp_betrag; }
  function minutenVon(id, liste) { return liste.reduce(function (a, z) { return a + (z.item_id === id ? z.minuten : 0); }, 0); }
  var LBL = { neu: 'Neu', arb: 'In Arbeit', frage: 'Rückfrage', ok: 'Erledigt' };
  function offline() { return T('Der Kundenbereich ist gerade kurz nicht erreichbar. Schicken Sie Ihre Unterlagen und Aufgaben bitte per E-Mail an {mail} – es geht nichts verloren.', { mail: MAIL }); }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function hh(min) { return (Math.round(min / 60 * 100) / 100).toLocaleString(loc()) + '\u00a0' + T('Std.'); }
  function dt(s) { return new Date(s).toLocaleDateString(loc(), { day: '2-digit', month: '2-digit', year: 'numeric' }); }
  function dtag(tag) { return dt(tag + 'T12:00'); }
  function dkurz(tag) { return new Date(tag + 'T12:00').toLocaleDateString(loc(), { day: '2-digit', month: '2-digit' }); }
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function mStart(off) { var d = new Date(); return new Date(d.getFullYear(), d.getMonth() + (off || 0), 1); }
  function inMonth(tag, off) { return tag >= ymd(mStart(off)) && tag < ymd(mStart((off || 0) + 1)); }
  function monthName(off) { return mStart(off).toLocaleDateString(loc(), { month: 'long', year: 'numeric' }); }
  // Vertrag, der im Monat "off" galt (Vertragsverlauf, sonst Profil). Vor dem ersten Vertrag gibt es kein Paket.
  function V(k, off) {
    var ms = ymd(mStart(off || 0)), best = null, hat = false;
    (S.vertraege || []).forEach(function (r) { if (r.client_id !== k.id) return; hat = true; if (r.ab <= ms && (!best || r.ab > best.ab)) best = r; });
    if (!best) return hat ? Object.assign({}, k, { vertrag: 'projekt', projekt_name: '', monatspreis: null, stundensatz: null, vor: true }) : k;
    return Object.assign({}, k, { vertrag: best.vertrag, paket_std: best.paket_std, monatspreis: best.monatspreis, stundensatz: best.stundensatz, projekt_name: best.projekt_name });
  }
  function kuenftig(k) {
    var heute = ymd(new Date()), r = (S.vertraege || []).filter(function (x) { return x.client_id === k.id && x.ab > heute; }).sort(function (a, b) { return a.ab < b.ab ? -1 : 1; })[0];
    return r || null;
  }
  function vText(v) { return v.vertrag === 'aufwand' ? T('Nach Aufwand ({p}/Std.)', { p: eur(satz(v)) }) : v.vertrag === 'projekt' ? T('Nur Einzelleistungen') + (v.projekt_name ? ': ' + v.projekt_name.split(', ').map(function (x) { return T(x); }).join(', ') : '') : T('Monatspaket {n} Std. ({p}/Monat)', { n: v.paket_std, p: eur(monatspreis(v)) }); }
  function monatspreis(k) { return k.monatspreis != null ? +k.monatspreis : (k.paket_std === 10 ? 360 : k.paket_std === 20 ? 680 : k.paket_std * 36); }
  function satz(k) { return k.stundensatz != null ? +k.stundensatz : 38; }
  function r2(n) { return Math.round(n * 100) / 100; }
  // Umsatzsteuer nach Land (Büroleistungen an Unternehmen, § 3a Abs. 2 UStG):
  //   Deutschland 19 % · EU-Land mit USt-IdNr. 0 % (Steuerschuld beim Kunden) · EU ohne USt-IdNr. 19 % · Nicht-EU 0 %
  var EU = ['HR', 'AT', 'BE', 'BG', 'CY', 'CZ', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'];
  var DRITT = ['CH', 'BA', 'RS', 'ME', 'MK', 'GB', 'US', 'XX'];
  var LN = {};
  function landName(c) { if (c === 'XX') return T('Anderes Land'); try { return (LN[LANG] = LN[LANG] || new Intl.DisplayNames([loc()], { type: 'region' })).of(c); } catch (e) { return c; } }
  function ust(k) {
    var l = k.land || 'DE';
    if (l === 'DE') return { satz: 0.19, art: 'de' };
    if (EU.indexOf(l) >= 0) return k.ust_id ? { satz: 0, art: 'rc' } : { satz: 0.19, art: 'fehlt' };
    return { satz: 0, art: 'dritt' };
  }
  function ustId(v) { return String(v || '').toUpperCase().replace(/[^A-Z0-9+*]/g, ''); }
  function ustFehler(land, id) { // leer = in Ordnung
    if (!id || EU.indexOf(land) < 0) return '';
    var pre = land === 'GR' ? 'EL' : land, muster = { HR: /^HR\d{11}$/, AT: /^ATU\d{8}$/, SI: /^SI\d{8}$/, IT: /^IT\d{11}$/, PL: /^PL\d{10}$/ }[land] || new RegExp('^' + pre + '[A-Z0-9+*]{2,12}$');
    return muster.test(id) ? '' : 'Die USt-IdNr. passt nicht zu ' + landName(land) + ' (' + (land === 'HR' ? 'HR und die 11 Ziffern der OIB' : 'beginnt mit ' + pre) + ').';
  }
  function landFelder(attL, attU, land, id) {
    var op = function (c) { return '<option value="' + c + '"' + (c === (land || 'DE') ? ' selected' : '') + '>' + esc(landName(c)) + '</option>'; };
    var alph = EU.slice(1).sort(function (a, b) { return landName(a).localeCompare(landName(b), 'de'); });
    return '<div data-landbox style="display:grid;gap:10px"><label>Land des Kunden<select ' + attL + '>' + op('DE') + op('HR') + '<optgroup label="Weitere EU-Länder">' + alph.map(op).join('') + '</optgroup><optgroup label="Nicht in der EU">' + DRITT.map(op).join('') + '</optgroup></select></label>' +
      '<label data-ustwrap>USt-IdNr. des Kunden<input type="text" ' + attU + ' maxlength="20" autocapitalize="characters" placeholder="z. B. HR12345678901" value="' + esc(id || '') + '"></label><p class="m small" data-usthinw></p></div>';
  }
  function landZeigen(box) {
    var l = box.querySelector('select').value, id = ustId(box.querySelector('input').value), u = ust({ land: l, ust_id: id }), eu = EU.indexOf(l) >= 0;
    box.querySelector('[data-ustwrap]').classList.toggle('hidden', !eu);
    box.querySelector('[data-usthinw]').innerHTML = u.art === 'de' ? '' : u.art === 'dritt' ? 'Rechnung ohne deutsche MwSt. Gilt nur für Unternehmen, nicht für Privatpersonen.' :
      esc(ustFehler(l, id)) || (u.art === 'rc' ? 'Rechnung ohne MwSt., die Steuer schuldet der Kunde (Reverse Charge). ' : 'Ohne USt-IdNr. werden 19 % MwSt. berechnet. ') +
      '<a href="https://www.bzst.de/DE/Unternehmen/Identifikationsnummern/Umsatzsteuer-Identifikationsnummer/eVatR/eVatR_node.html" target="_blank" rel="noopener">Nummer beim BZSt prüfen</a>';
  }
  // Voraussichtliche Abrechnung (netto) für Monat "off"
  function abrechnung(k0, off) {
    var k = V(k0, off), v = k.vertrag || 'monat', ko = konto(k0, off), zeilen = [];
    if (v === 'monat') {
      zeilen.push([T('Monatspaket {n} Std.', { n: k.paket_std }), monatspreis(k)]);
      var ueber = Math.max(0, ko.used - ko.pak - ko.carry);
      if (ueber) { var ps = monatspreis(k) / (k.paket_std || 1); zeilen.push([T('Zusatzstunden') + ' ' + hh(ueber) + ' × ' + eur(r2(ps)), r2(ueber / 60 * ps)]); }
    } else if (v === 'aufwand') {
      if (ko.used) zeilen.push([hh(ko.used) + ' × ' + eur(satz(k)), r2(ko.used / 60 * satz(k))]);
    } else if (ko.used) {
      zeilen.push([T('Weitere Arbeiten nach Aufwand') + ': ' + hh(ko.used) + ' × ' + eur(satz(k)), r2(ko.used / 60 * satz(k))]);
    }
    S.items.filter(function (i) { return i.client_id === k.id && i.festpreis && jeStd(i); }).forEach(function (i) {
      var min = minutenVon(i.id, ko.eintraege);
      if (min) zeilen.push([T(i.fp_leistung || 'Eigener Stundensatz') + ' (#' + i.id + '): ' + hh(min) + ' × ' + eur(i.fp_betrag || 0), fpSumme(i, min) || 0]);
    });
    // Festpreis zählt in dem Monat, in dem der Vorgang erledigt wurde. Späteres Wieder-Öffnen verschiebt ihn nicht.
    S.items.filter(function (i) { return i.client_id === k.id && i.festpreis && !jeStd(i) && i.fp_betrag != null && i.erledigt_am && inMonth(ymd(new Date(i.erledigt_am)), off); })
      .forEach(function (i) { zeilen.push([T(i.fp_leistung || 'Festpreis') + ' (' + T('Festpreis') + ')', +i.fp_betrag]); });
    var offen = S.items.filter(function (i) { return i.client_id === k.id && i.festpreis && !jeStd(i) && i.status !== 'ok' && !i.erledigt_am; });
    var netto = r2(zeilen.reduce(function (a, z) { return a + z[1]; }, 0));
    var u = ust(k0), mwst = r2(netto * u.satz);
    return { zeilen: zeilen, netto: netto, ust: u, mwst: mwst, brutto: r2(netto + mwst), offen: offen };
  }
  function abrHtml(k, off) {
    var a = abrechnung(k, off);
    var h = '<div class="card"><div class="sech">' + T('Voraussichtliche Rechnung') + ' · ' + esc(monthName(off)) + '</div>';
    if (!a.zeilen.length) h += '<p class="m">' + T('Für diesen Monat fällt bisher nichts an.') + '</p>';
    else h += '<table class="tbl">' + a.zeilen.map(function (z) { return '<tr><td>' + esc(z[0]) + '</td><td>' + eur(z[1]) + '</td></tr>'; }).join('') +
      '<tr><td>' + T('Summe netto') + '</td><td>' + eur(a.netto) + '</td></tr>' +
      '<tr><td>' + (a.ust.satz ? T('zzgl. 19 % MwSt.') + (a.ust.art === 'fehlt' && S.me.is_admin ? ' <span class="err">(USt-IdNr. fehlt)</span>' : '') : T(a.ust.art === 'rc' ? 'MwSt.: Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge)' : 'MwSt.: in Deutschland nicht steuerbar')) + '</td><td>' + eur(a.mwst) + '</td></tr>' +
      '<tr><td><b>' + T('Gesamt') + '</b></td><td><b>' + eur(a.brutto) + '</b></td></tr></table>';
    if (a.offen.length) h += '<p class="m">' + T('Noch in Arbeit (wird bei Abschluss berechnet)') + ': ' + a.offen.map(function (i) { return esc(T(i.fp_leistung || i.titel)) + (i.fp_betrag != null ? ' – ' + eur(i.fp_betrag) : ''); }).join(', ') + '</p>';
    return h + '<p class="m small">' + T('Unverbindliche Übersicht. Maßgeblich ist die Rechnung von ClearDesk.') + '</p></div>';
  }
  // Minuten eines Kunden in Monat "off" aus den Monatssummen der Datenbank. art: normal (Paket/Aufwand), fest (Festpreis), extra (eigener Stundensatz)
  function summe(id, off, art) {
    var m = ymd(mStart(off)).slice(0, 7);
    return S.summen.reduce(function (a, x) { return a + (x.client_id === id && x.monat === m && x.art === art ? x.minuten : 0); }, 0);
  }
  // Mitgenommene Minuten (AGB § 7): nur aus dem direkten Vormonat, sie werden zuerst verbraucht und verfallen am Monatsende.
  function uebertrag(k0, off) {
    var key = k0.id + off; if (key in S.ueb) return S.ueb[key];
    var k = V(k0, off), kv = V(k0, off - 1), n = 0;
    if ((k.vertrag || 'monat') === 'monat' && (kv.vertrag || 'monat') === 'monat' && new Date(k0.created_at) < mStart(off)) {
      var neu = (kv.paket_std || 0) * 60, ausNeuen = Math.max(0, summe(k0.id, off - 1, 'normal') - uebertrag(k0, off - 1));
      n = Math.max(0, neu - ausNeuen);
    }
    return (S.ueb[key] = n);
  }
  // Stundenkonto eines Kunden für Monat "off" (0 = aktuell, -1 = Vormonat ...)
  function konto(k0, off) {
    var k = V(k0, off), pak = (k.vertrag || 'monat') === 'monat' ? (k.paket_std || 0) * 60 : 0;
    return { pak: pak, carry: pak ? uebertrag(k0, off) : 0, used: summe(k0.id, off, 'normal'), fest: summe(k0.id, off, 'fest'), extra: summe(k0.id, off, 'extra'),
      eintraege: S.zeiten.filter(function (x) { return x.client_id === k0.id && inMonth(x.tag, off); }) };
  }

  if (!window.supabase || !CFG.url || CFG.url === 'EINTRAGEN') {
    $app.innerHTML = '<div class="banner">' + (window.supabase ? T('Die App ist noch nicht eingerichtet.') : esc(offline())) + '</div>';
    return;
  }

  // App-Installation anbieten
  var instEvt = null;
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  function instWeg() { try { return localStorage.getItem('cd-inst-weg') === '1'; } catch (e) { return false; } }
  function instHtml() {
    if (standalone || instWeg()) return '';
    var zu = '<button class="btn2" data-inst="0" aria-label="' + T('Hinweis schließen') + '">✕</button>';
    if (instEvt) return '<div class="inst"><span><b>' + T('ClearDesk als App installieren') + '</b><br><span class="m small">' + T('Eigenes Symbol auf Handy oder PC, ohne Browserleiste.') + '</span></span><span class="row"><button class="btn" data-inst="1">' + T('Installieren') + '</button>' + zu + '</span></div>';
    if (isIOS) return '<div class="inst"><span><b>' + T('Als App auf den Home-Bildschirm') + '</b><br><span class="m small">' + T('In Safari unten auf <b>Teilen</b> ⬆ tippen, dann <b>„Zum Home-Bildschirm“</b>.') + '</span></span>' + zu + '</div>';
    return '';
  }
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); instEvt = e; instNeu(); });
  window.addEventListener('appinstalled', function () { instEvt = null; standalone = true; instNeu(); });
  function instNeu() { var b = document.getElementById('instb'); if (b) b.innerHTML = instHtml(); }
  document.addEventListener('click', async function (e) {
    var b = e.target.closest('[data-inst]'); if (!b) return;
    if (b.dataset.inst === '1' && instEvt) { instEvt.prompt(); try { await instEvt.userChoice; } catch (x) {} instEvt = null; }
    else { try { localStorage.setItem('cd-inst-weg', '1'); } catch (x) {} }
    instNeu();
  });

  var sb = window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  var S = { user: null, me: null, tab: 'senden', items: [], zeiten: [], msgs: [], kunden: [], summen: [], ueb: {}, nr: 0, sich: null, filter: 'offen', note: '', banner: '', off: 0, drafts: {}, mfa: false, faktoren: [], enr: null, doc: null, sig: '', last: 0 };

  // Entwürfe: Getippter Text überlebt jedes Neuzeichnen (nur im Arbeitsspeicher, nie auf dem Gerät)
  function dkey(el) {
    if (el.type === 'password' || el.hasAttribute('data-nodraft')) return '';
    var c = el.closest('[data-k]');
    return (el.id || [].filter.call(el.attributes, function (a) { return a.name.indexOf('data-') === 0; }).map(function (a) { return a.name + '=' + a.value; }).join('|')) + '@' + (c ? c.dataset.k : '');
  }
  function merken(e) {
    var el = e.target;
    if (!el.matches || !el.matches('#pane input, #pane textarea, #pane select')) return;
    var k = dkey(el); if (k) S.drafts[k] = el.type === 'checkbox' ? el.checked : el.value;
  }
  $app.addEventListener('input', merken); $app.addEventListener('change', merken);
  function entwuerfeZurueck(p) {
    // erst Auswahlfelder (schalten andere Felder um), dann Texte
    ['select', 'input, textarea'].forEach(function (sel) {
      [].forEach.call(p.querySelectorAll(sel), function (el) {
        var k = dkey(el); if (!k || !(k in S.drafts)) return;
        var v = S.drafts[k];
        if (el.type === 'checkbox') el.checked = v; else el.value = v;
        if (el.tagName === 'SELECT') el.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });
  }
  function fertig(el) { // Entwürfe dieser Karte verwerfen (nach dem Speichern oder Senden)
    var c = el.closest('.card'); if (!c) return;
    [].forEach.call(c.querySelectorAll('input, textarea, select'), function (x) { delete S.drafts[dkey(x)]; });
  }
  function tippt() { var a = document.activeElement; return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); }
  function kopieren(b, text) {
    var ok = function () { var alt = b.textContent; b.textContent = T('Kopiert ✓'); setTimeout(function () { b.textContent = alt; }, 1800); };
    var alt = function () { var t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); try { if (document.execCommand('copy')) ok(); } catch (e) {} t.remove(); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, alt); else alt();
  }
  // E-Mail-Versand anstoßen. Die Meldungen selbst legt die Datenbank an; klappt der Versand nicht, wird er später wiederholt.
  async function melden() {
    try {
      var r = await sb.functions.invoke('benachrichtigen', { body: {} });
      if (r.error && S.me && S.me.is_admin) {
        var m = ''; try { m = (await r.error.context.json()).error; } catch (x) { m = r.error.message; }
        S.banner = 'E-Mail-Benachrichtigung nicht verschickt: ' + m; if (!tippt()) render();
      }
    } catch (e) { console.error(e); }
  }

  function fail(e) {
    console.error(e);
    var msg = (e && e.message) || '';
    if (/fetch|network|Failed|503|502|504|paused/i.test(msg) || !navigator.onLine) S.banner = offline();
    else S.banner = T('Das hat nicht geklappt') + ': ' + msg;
    render();
  }

  // ---------- Daten ----------
  // Supabase liefert höchstens 1.000 Zeilen je Abfrage: in Schritten holen, bis alles da ist
  async function alle(frage) {
    for (var out = [], n = 1000, v = 0; ; v += n) {
      var r = await frage().range(v, v + n - 1); if (r.error) throw r.error;
      out = out.concat(r.data); if (r.data.length < n) return out;
    }
  }
  // leise = im Hintergrund: zeichnet nur neu, wenn sich etwas geändert hat und niemand gerade tippt
  async function load(leise) {
    leise = leise === true;
    if (linkType) { if (!leise) render(); return; }
    if (!S.user || (leise && (S.mfa || tippt()))) return;
    if (!leise) { S.banner = ''; S.nr++; }
    S.last = Date.now();
    var uid = S.user.id, nr = S.nr, me, items, zeiten, msgs, vertraege, summen, kunden = [];
    try {
      if (!leise) {
        var al = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
        S.mfa = !al.error && al.data.nextLevel === 'aal2' && al.data.currentLevel !== 'aal2';
        if (S.mfa) return viewCode();
      }
      var p = await sb.from('profiles').select('*').eq('id', uid).single();
      if (p.error) throw p.error;
      me = p.data;
      if (!me.is_admin && me.aktiv === false) {
        S.me = null; S.locked = true; await sb.auth.signOut();
        $app.innerHTML = '<div class="login card"><h2>' + T('Zugang gesperrt') + '</h2><p class="m">' + T('Ihr Zugang zum ClearDesk-Kundenbereich ist derzeit nicht aktiv. Bei Fragen: {mail}', { mail: esc(MAIL) }) + '</p></div>';
        return;
      }
      var a = await Promise.all([
        alle(function () { return sb.from('items').select('*').order('id', { ascending: false }); }),
        alle(function () { return sb.from('zeiten').select('*').gte('tag', ymd(mStart(-13))).order('tag').order('id'); }),
        alle(function () { return sb.from('nachrichten').select('*').order('id'); }),
        alle(function () { return sb.from('vertraege').select('*').order('ab').order('id'); }),
        alle(function () { return sb.from('monatsstunden').select('*').order('monat').order('client_id').order('art'); }),
        me.is_admin ? alle(function () { return sb.from('profiles').select('*').order('firma').order('id'); }) : []
      ]);
      items = a[0]; zeiten = a[1]; msgs = a[2]; vertraege = a[3]; summen = a[4]; kunden = a[5];
    } catch (e) { if (leise) return; return fail(e); }
    if (!S.user || S.user.id !== uid || nr !== S.nr) return; // inzwischen abgemeldet oder schon neuer geladen
    var sig = JSON.stringify([me, items, zeiten, msgs, vertraege, summen, kunden]);
    if (leise && (sig === S.sig || tippt())) return;
    var erst = !S.me;
    S.sig = sig; S.me = me; S.items = items; S.zeiten = zeiten; S.msgs = msgs; S.vertraege = vertraege; S.summen = summen; S.ueb = {}; S.kunden = kunden;
    if (me.is_admin) {
      setLang('de');
      if (S.tab === 'senden') S.tab = 'eingang';
      if (erst) { faktorenLaden(); melden(); } // liegengebliebene E-Mails nachholen
      sicherungPruefen(erst);
    } else {
      var g = gemerkt();
      if (!g) setLang(me.sprache); else if (g !== me.sprache) { setLang(g); sb.rpc('sprache_setzen', { p_sprache: g }).then(function () {}); }
    }
    render();
  }
  async function faktorenLaden() {
    var f = await sb.auth.mfa.listFactors();
    S.faktoren = f.error ? [] : (f.data.all || []).filter(function (x) { return x.status === 'verified'; });
    if (S.tab === 'kunden' && !tippt()) render();
  }
  // Beim Zurückkommen in die App und alle 2 Minuten nachsehen, ob es etwas Neues gibt
  document.addEventListener('toggle', function (e) {
    var d = e.target; if (!d.open || !d.closest || !d.closest('#pane')) return;
    if (d.matches('.auf')) ladePdfLib().catch(function () {});
    var r = d.getBoundingClientRect(); // geöffneter Inhalt liegt (teilweise) unter dem Bildschirmrand
    if (r.bottom > innerHeight - 8 && r.top > 80) window.scrollBy({ top: Math.min(r.top - 70, r.bottom - innerHeight + 24), behavior: 'smooth' });
  }, true);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && Date.now() - S.last > 15000) load(true); });
  setInterval(function () { if (document.visibilityState === 'visible') load(true); }, 120000);

  function langHtml() {
    return '<span class="lang" role="group" aria-label="Sprache / Jezik / Language">' + SPR.map(function (l) {
      return '<button data-lang="' + l[0] + '" lang="' + l[0] + '" aria-label="' + l[2] + '" aria-pressed="' + (LANG === l[0]) + '">' + l[1] + '</button>'; }).join('') + '</span>';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-lang]'); if (!b) return;
    try { localStorage.setItem('cd-lang', b.dataset.lang); } catch (x) {}
    setLang(b.dataset.lang); S.note = ''; S.banner = '';
    if (S.me) { S.me.sprache = LANG; sb.rpc('sprache_setzen', { p_sprache: LANG }).then(function () {}); }
    if (document.getElementById('p1')) $app.innerHTML = ''; // Passwort-Formular in neuer Sprache zeigen
    render();
  });

  // ---------- Anmeldung ----------
  function viewLogin(mode) {
    $who.innerHTML = langHtml();
    var reset = mode === 'reset';
    $app.innerHTML = '<div id="instb" style="max-width:420px;margin:0 auto">' + instHtml() + '</div>' +
      '<div class="login card"><h2>' + T(reset ? 'Passwort zurücksetzen' : 'Anmelden') + '</h2>' +
      '<p class="m">' + T(reset ? 'Sie bekommen einen Link per E-Mail, mit dem Sie ein neues Passwort festlegen.' : 'Ihr Kundenbereich bei ClearDesk.') + '</p>' +
      '<label>' + T('E-Mail') + '<input type="email" id="em" autocomplete="username" required></label>' +
      (reset ? '' : '<label>' + T('Passwort') + '<input type="password" id="pw" autocomplete="current-password" required></label>') +
      '<button class="btn" id="go">' + T(reset ? 'Link senden' : 'Anmelden') + '</button>' +
      '<p class="err" id="er" role="alert"></p>' +
      '<button class="btn2" id="sw">' + T(reset ? 'Zurück zur Anmeldung' : 'Passwort vergessen?') + '</button>' +
      '<p class="m small">' + T('Noch kein Zugang? Den Zugang richtet ClearDesk für Sie ein: {mail}', { mail: esc(MAIL) }) + '</p></div>';
    document.getElementById('sw').onclick = function () { viewLogin(reset ? '' : 'reset'); };
    var go = document.getElementById('go');
    go.onclick = async function () {
      var em = document.getElementById('em').value.trim(), er = document.getElementById('er');
      er.style.color = '';
      if (!em) { er.textContent = T('Bitte E-Mail eingeben.'); return; }
      go.disabled = true; er.textContent = '';
      try {
        if (reset) {
          var r = await sb.functions.invoke('passwort-link', { body: { email: em } });
          if (r.error) r = await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + location.pathname }); // Ersatzweg
          if (r.error) throw r.error;
          er.style.color = '#1f6a43'; er.textContent = T('Wenn die Adresse bei uns hinterlegt ist, ist der Link unterwegs.');
        } else {
          var pw = document.getElementById('pw').value;
          var r2 = await sb.auth.signInWithPassword({ email: em, password: pw });
          if (r2.error) throw r2.error;
        }
      } catch (e) {
        er.textContent = /Invalid login/i.test(e.message) ? T('E-Mail oder Passwort stimmt nicht.') : /rate limit/i.test(e.message) ? T('Gerade wurden zu viele E-Mails verschickt. Bitte in einer Stunde noch einmal versuchen oder {mail} schreiben.', { mail: MAIL }) : (/fetch|network/i.test(e.message) ? offline() : e.message);
      }
      go.disabled = false;
    };
    [].forEach.call($app.querySelectorAll('input'), function (inp) { inp.onkeydown = function (e) { if (e.key === 'Enter') go.click(); }; });
  }

  // Zwei-Faktor: Code aus der Authenticator-App abfragen
  function viewCode() {
    if (document.getElementById('mfc')) return; // steht schon da, Eingabe nicht löschen
    $who.innerHTML = '<button id="out">' + T('Abmelden') + '</button>';
    document.getElementById('out').onclick = function () { sb.auth.signOut(); };
    $app.innerHTML = '<div class="login card"><h2>' + T('Code eingeben') + '</h2>' +
      '<p class="m">' + T('Öffnen Sie Ihre Authenticator-App und geben Sie den 6-stelligen Code für ClearDesk ein.') + '</p>' +
      '<label>' + T('Code') + '<input type="text" id="mfc" inputmode="numeric" autocomplete="one-time-code" maxlength="7" style="font-size:24px;letter-spacing:.2em"></label>' +
      '<button class="btn" id="go">' + T('Weiter') + '</button><p class="err" id="er" role="alert"></p></div>';
    var go = document.getElementById('go'), inp = document.getElementById('mfc'), er = document.getElementById('er');
    inp.focus();
    inp.onkeydown = function (e) { if (e.key === 'Enter') go.click(); };
    go.onclick = async function () {
      var c = inp.value.replace(/\D/g, '');
      if (c.length !== 6) { er.textContent = T('Der Code hat 6 Ziffern.'); return; }
      go.disabled = true; er.textContent = '';
      var pr = await codePruefen(c), ok = pr.ok, msg = pr.msg;
      if (ok) { S.mfa = false; $app.innerHTML = '<p class="m">' + T('Wird geladen …') + '</p>'; load(); return; }
      go.disabled = false; inp.value = ''; inp.focus();
      er.textContent = /fetch|network/i.test(msg) ? offline() : T('Der Code stimmt nicht oder ist abgelaufen.');
    };
  }

  function viewSetPassword() {
    if (document.getElementById('p1')) return; // steht schon da, Eingabe nicht löschen
    $who.innerHTML = langHtml();
    $app.innerHTML =
      '<div class="login card"><h2>' + T('Passwort festlegen') + '</h2>' +
      '<p class="m">' + T('Mindestens 10 Zeichen. Danach melden Sie sich immer mit E-Mail und diesem Passwort an.') + '</p>' +
      '<label>' + T('Neues Passwort') + '<input type="password" id="p1" autocomplete="new-password"></label>' +
      '<label>' + T('Wiederholen') + '<input type="password" id="p2" autocomplete="new-password"></label>' +
      '<label id="p3w" class="hidden">' + T('Code aus Ihrer Authenticator-App') + '<input type="text" id="p3" inputmode="numeric" autocomplete="one-time-code" maxlength="7"></label>' +
      '<button class="btn" id="go">' + T('Speichern') + '</button><p class="err" id="er" role="alert"></p></div>';
    var go = document.getElementById('go'), er = document.getElementById('er'), p3 = document.getElementById('p3');
    go.onclick = async function () {
      var a = document.getElementById('p1').value, b = document.getElementById('p2').value;
      if (a.length < 10) { er.textContent = T('Bitte mindestens 10 Zeichen.'); return; }
      if (a !== b) { er.textContent = T('Die beiden Passwörter sind nicht gleich.'); return; }
      go.disabled = true; er.textContent = ''; S.setzt = true;
      try {
        if (linkToken) {
          var v = await sb.auth.verifyOtp({ token_hash: linkToken, type: linkType });
          if (v.error) { if (/fetch|network/i.test(v.error.message)) throw v.error; S.setzt = false; return linkAbgelaufen(); }
          linkToken = ''; history.replaceState(null, '', location.pathname);
        }
        // Wer die Zwei-Faktor-Anmeldung nutzt, braucht auch zum Ändern des Passworts den Code
        var al = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
        if (!al.error && al.data.nextLevel === 'aal2' && al.data.currentLevel !== 'aal2') {
          var c = p3.value.replace(/\D/g, '');
          if (c.length !== 6) { document.getElementById('p3w').classList.remove('hidden'); p3.focus(); go.disabled = false; er.textContent = T('Bitte noch den 6-stelligen Code eingeben.'); return; }
          if (!(await codePruefen(c)).ok) { p3.value = ''; go.disabled = false; er.textContent = T('Der Code stimmt nicht oder ist abgelaufen.'); return; }
        }
        var r = await sb.auth.updateUser({ password: a });
        if (r.error && !/different from the old/i.test(r.error.message)) throw r.error;
      } catch (e) {
        go.disabled = false;
        er.textContent = /fetch|network/i.test(e.message) ? offline() : /weak|should|leaked|pwned/i.test(e.message) ? T('Dieses Passwort ist zu einfach. Bitte ein anderes wählen.') : e.message;
        return;
      }
      S.setzt = false; linkType = null; history.replaceState(null, '', location.pathname);
      S.me = null; S.note = T('Passwort gespeichert.'); $app.innerHTML = '<p class="m">' + T('Wird geladen …') + '</p>'; load();
    };
  }
  function linkAbgelaufen() {
    linkType = null; linkToken = ''; history.replaceState(null, '', location.pathname);
    viewLogin('reset');
    document.getElementById('er').textContent = T('Der Link ist abgelaufen oder wurde schon benutzt. Fordern Sie hier einen neuen an.');
  }
  async function codePruefen(c) {
    var ok = false, msg = '';
    try {
      var f = await sb.auth.mfa.listFactors(); if (f.error) throw f.error;
      var fs = (f.data.all || []).filter(function (x) { return x.status === 'verified' && x.factor_type === 'totp'; });
      for (var n = 0; n < fs.length && !ok; n++) { var r = await sb.auth.mfa.challengeAndVerify({ factorId: fs[n].id, code: c }); ok = !r.error; if (r.error) msg = r.error.message; }
    } catch (e) { msg = e.message; }
    return { ok: ok, msg: msg };
  }

  // ---------- Ansicht ----------
  function render() {
    if (linkType && (linkToken || S.user)) return viewSetPassword();
    if (!S.user) { if (S.locked) { S.locked = false; return; } return viewLogin(); }
    if (S.mfa) return viewCode();
    if (!S.me) { $app.innerHTML = S.banner ? '<div class="banner">' + esc(S.banner) + '</div>' : '<p class="m">' + T('Wird geladen …') + '</p>'; return; }
    $who.innerHTML = '<span class="firma">' + esc(S.me.is_admin ? 'ClearDesk (Admin)' : (S.me.firma || S.me.email)) + '</span>' + (S.me.is_admin ? '' : langHtml()) +
      '<button id="neu" aria-label="' + T('Aktualisieren') + '" title="' + T('Aktualisieren') + '">↻</button><button id="out">' + T('Abmelden') + '</button>';
    document.getElementById('out').onclick = function () { sb.auth.signOut(); };
    document.getElementById('neu').onclick = function () { this.disabled = true; S.note = ''; load(); };
    var tabs = S.me.is_admin
      ? [['eingang', 'Eingang'], ['kunden', 'Kunden']]
      : [['senden', T('Senden')], ['vorgaenge', T('Vorgänge')], ['stunden', T('Stunden')]];
    var h = '<div id="instb">' + instHtml() + '</div>' + (S.banner ? '<div class="banner fest" role="alert">' + esc(S.banner) + '</div>' : '') +
      (S.note ? '<div class="okm fest" role="status">' + esc(S.note) + '</div>' : '') +
      '<div class="tabs" role="tablist">' + tabs.map(function (t) {
        var badge = (t[0] === 'vorgaenge' && S.items.some(function (i) { return i.status === 'frage'; })) ||
                    (t[0] === 'eingang' && S.items.some(function (i) { return i.status === 'neu' || i.kunde_neu; })) ? ' ●' : '';
        return '<button role="tab" data-tab="' + t[0] + '" aria-selected="' + (S.tab === t[0]) + '">' + t[1] + badge + '</button>';
      }).join('') + '</div><div id="pane"></div>';
    $app.innerHTML = h;
    var pane = document.getElementById('pane');
    ({ senden: paneSenden, vorgaenge: paneVorgaenge, stunden: paneStunden, eingang: paneEingang, kunden: paneKunden })[S.tab](pane);
    entwuerfeZurueck(pane);
  }

  $app.addEventListener('click', function (e) {
    var t = e.target.closest('[data-tab]');
    if (t) { S.tab = t.dataset.tab; S.note = ''; S.off = 0; render(); return; }
    var d = e.target.closest('[data-doc]'); // Datei zu einem bestehenden Vorgang schicken
    if (d) { S.doc = +d.dataset.doc; S.tab = 'senden'; S.note = ''; render(); window.scrollTo(0, 0); }
  });

  // --- Kunde: Senden
  function mailDaten(i) { // Betreff immer deutsch, damit ClearDesk die E-Mail sofort zuordnen kann
    var t = i.titel.replace(/\s+/g, ' '); if (t.length > 90) t = t.slice(0, 90) + '…';
    var subj = '[ClearDesk #' + i.id + '] ' + i.art + ': ' + t;
    return { subj: subj, href: 'mailto:' + MAIL + '?subject=' + encodeURIComponent(subj) + '&body=' + encodeURIComponent(T('Hallo ClearDesk,') + '\n\n' + T('anbei') + ': ' + t + '\n\n' + T('(Bitte Datei oder Foto anhängen.)') + '\n') };
  }
  function docHtml(i) {
    var m = mailDaten(i);
    return '<div class="card box-d"><div class="boxh"><span class="ico">✉</span><div><b>' + T('Jetzt die Datei per E-Mail schicken') + '</b><div class="m small">' + T('Vorgang #{id}', { id: i.id }) + ' · ' + esc(T(i.art)) + '</div></div></div>' +
      '<a class="btn" href="' + esc(m.href) + '">' + T('E-Mail-Programm öffnen') + '</a>' +
      '<p class="m">' + T('Es öffnet sich nichts oder Sie lesen Ihre E-Mails im Browser? Dann kopieren Sie Adresse und Betreff in eine neue E-Mail und hängen die Datei an:') + '</p>' +
      '<div class="kopf"><div><span class="m small">' + T('An') + '</span><br><b>' + esc(MAIL) + '</b></div><button class="btn2" data-kopie="' + esc(MAIL) + '">' + T('Kopieren') + '</button></div>' +
      '<div class="kopf"><div><span class="m small">' + T('Betreff') + '</span><br><b>' + esc(m.subj) + '</b></div><button class="btn2" data-kopie="' + esc(m.subj) + '">' + T('Kopieren') + '</button></div>' +
      '<button class="btn2" id="dfertig">' + T('Fertig, Datei ist verschickt') + '</button></div>';
  }
  function fristFeld(id) { return '<label>' + T('Bis wann? (freiwillig)') + '<input type="date" id="' + id + '" min="' + ymd(new Date()) + '"></label>'; }
  function paneSenden(p) {
    var di = S.doc && S.items.find(function (x) { return x.id === S.doc; });
    p.innerHTML = (di ? docHtml(di) : '') +
      '<p class="m" style="margin:0 0 10px">' + T('Was möchten Sie schicken?') + '</p>' +
      '<div class="card box-a"><div class="boxh"><span class="ico">✍</span><div><b>' + T('Aufgabe an ClearDesk') + '</b><div class="m small">' + T('Sie beschreiben, was erledigt werden soll.') + '</div></div></div>' +
      '<label>' + T('Was soll erledigt werden?') + '<textarea id="ta" maxlength="2000" placeholder="' + T('z. B. Bitte Mahnung an Kunde Müller schreiben, Rechnung 2026-041') + '"></textarea></label>' + fristFeld('tf') +
      '<button class="btn" id="sa">' + T('Aufgabe senden') + '</button></div>' +
      '<div class="or">' + T('oder') + '</div>' +
      '<div class="card box-d"><div class="boxh"><span class="ico">📄</span><div><b>' + T('Dokument schicken') + '</b><div class="m small">' + T('Beleg, Rechnung, Brief oder Vertrag per E-Mail.') + '</div></div></div>' +
      '<p class="m">' + T('Dokumente werden aus Datenschutzgründen nicht in der App gespeichert. Sie tragen das Dokument hier ein und schicken es dann per E-Mail. Ist auf Ihrem Gerät ein E-Mail-Programm eingerichtet, öffnet es sich mit dem richtigen Betreff. Sonst können Sie Adresse und Betreff kopieren.') + '</p>' +
      '<label>' + T('Art') + '<select id="dk">' + ARTEN_DOK.map(function (k) { return '<option value="' + esc(k) + '">' + esc(T(k)) + '</option>'; }).join('') + '</select></label>' +
      '<label>' + T('Kurze Beschreibung') + '<input type="text" id="dt" maxlength="300" placeholder="' + T('z. B. Rechnung Druckerei Dezember') + '"></label>' + fristFeld('df') +
      '<p class="m small">' + T('Steht in einem Brief eine Frist? Bitte unbedingt hier eintragen.') + '</p>' +
      '<button class="btn" id="sd">' + T('Weiter zur E-Mail') + '</button></div>';
    p.onclick = function (e) { var b = e.target.closest('[data-kopie]'); if (b) kopieren(b, b.dataset.kopie); };
    if (di) document.getElementById('dfertig').onclick = function () { S.doc = null; S.note = T('Danke. ClearDesk meldet sich, sobald die Datei da ist oder etwas fehlt.'); render(); window.scrollTo(0, 0); };
    var anlegen = async function (b, feld, art, frist) {
      var v = document.getElementById(feld).value.trim();
      if (!v) { document.getElementById(feld).focus(); return null; }
      b.disabled = true;
      var r = await sb.from('items').insert({ client_id: S.user.id, art: art, titel: v, frist: document.getElementById(frist).value || null }).select().single();
      if (r.error) { b.disabled = false; fail(r.error); return null; }
      fertig(b); melden(); window.scrollTo(0, 0);
      return r.data;
    };
    document.getElementById('sa').onclick = async function () {
      var i = await anlegen(this, 'ta', 'Aufgabe', 'tf'); if (!i) return;
      S.doc = null; S.note = T('Aufgabe gesendet – ClearDesk hat sie erhalten.'); load();
    };
    document.getElementById('sd').onclick = async function () {
      var i = await anlegen(this, 'dt', document.getElementById('dk').value, 'df'); if (!i) return;
      S.doc = i.id; S.note = T('Eingetragen als Vorgang #{id}. Bitte die Datei in der E-Mail anhängen und senden.', { id: i.id });
      location.href = mailDaten(i).href;
      load();
    };
  }

  function fristHtml(i) {
    if (!i.frist) return '';
    var tage = Math.round((new Date(i.frist + 'T12:00') - new Date(ymd(new Date()) + 'T12:00')) / 864e5), eilig = i.status !== 'ok' && tage <= 3;
    return '<span class="kind frist' + (eilig ? ' eilig' : '') + '">' + T('Frist') + ': ' + dtag(i.frist) + (i.status === 'ok' ? '' : tage < 0 ? ' · ' + T('überfällig') : tage === 0 ? ' · ' + T('heute') : tage === 1 ? ' · ' + T('morgen') : '') + '</span>';
  }
  function zeitHtml(i) { // Zeit buchen, auch nachträglich für diesen oder den letzten Monat
    return '<div class="zeitb"><label>Zeit buchen für<input type="date" data-ztag="' + i.id + '" data-nodraft min="' + ymd(mStart(-1)) + '" max="' + ymd(new Date()) + '" value="' + ymd(new Date()) + '"></label>' +
      '<button class="btn2" data-a="15" data-id="' + i.id + '">+15 Min.</button><button class="btn2" data-a="60" data-id="' + i.id + '">+1 Std.</button></div>';
  }
  function itemCard(i, admin) {
    var kunde = admin ? (S.kunden.find(function (k) { return k.id === i.client_id; }) || {}) : null;
    var zs = S.zeiten.filter(function (z) { return z.item_id === i.id && z.tag >= ymd(mStart(-1)); }); // dieser Monat und Vormonat
    var mins = minutenVon(i.id, zs.filter(function (z) { return inMonth(z.tag, 0); }));
    var ms = S.msgs.filter(function (m) { return m.item_id === i.id; });
    var h = '<div class="card vg vg-' + i.status + (admin && (i.status === 'neu' || i.kunde_neu) ? ' isnew' : '') + '">' +
      '<div class="row sp"><span class="st s-' + i.status + '">' + T(LBL[i.status]) + '</span><span class="m small">#' + i.id + ' · ' + dt(i.created_at) + '</span></div>' +
      (admin ? '<div><b>' + esc(kunde.firma || kunde.email || '?') + '</b>' + (i.kunde_neu ? ' <span class="st s-neu">Neue Nachricht vom Kunden</span>' : '') + '</div>' : '') +
      '<div class="vg-t">' + esc(i.titel === i.fp_leistung ? T(i.titel) : i.titel) + '</div>' +
      '<div class="row"><span class="kind">' + esc(T(i.art)) + '</span>' + fristHtml(i) + (i.festpreis ? '<span class="kind" style="background:#f4ead6;color:#6b4f12">' + fpArt(i) + ': ' + esc(fpText(i, ust(admin ? kunde : S.me).satz > 0)) + '</span>' : '') + '</div>' +
      (ms.length ? '<div class="chat">' + ms.map(function (m) {
        return '<div class="bub ' + (m.von === 'cd' ? 'cd' : 'ku') + '"><span class="small">' + (m.von === 'cd' ? 'ClearDesk' : admin ? 'Kunde' : T('Sie')) + ' · ' + dt(m.created_at) + '</span>' + esc(m.text) + '</div>'; }).join('') + '</div>' : '') +
      (admin && zs.length ? '<div class="m">Diesen Monat gebucht: <b>' + hh(mins) + '</b> – ' + (i.festpreis ? (jeStd(i) ? 'eigener Stundensatz, nicht aufs Paket' : 'Festpreis, nicht aufs Paket') : (function () { var kd = V(S.kunden.find(function (x) { return x.id === i.client_id; }) || {}, 0); return (kd.vertrag || 'monat') === 'monat' ? 'zählt aufs Monatspaket' : 'nach Aufwand (kein Paket)'; })()) + '</div>' +
        '<div class="act">' + zs.map(function (z) {
          return '<button class="btn2" data-dz="' + z.id + '" title="Diese Zeit löschen">' + dkurz(z.tag) + ' · ' + hh(z.minuten) + ' ✕</button>';
        }).join('') + '</div>' : '');
    if (!admin && i.status !== 'ok') {
      var antw = '<label>' + T(i.status === 'frage' ? 'Ihre Antwort' : 'Ihre Nachricht') + '<textarea data-r="' + i.id + '" maxlength="2000"></textarea></label><button class="btn" data-ans="' + i.id + '">' + T(i.status === 'frage' ? 'Antwort senden' : 'Nachricht senden') + '</button>';
      h += i.status === 'frage' ? antw : '<details' + (S.drafts['data-r=' + i.id + '@'] ? ' open' : '') + '><summary class="m" style="cursor:pointer">' + T('Etwas ergänzen oder nachfragen') + '</summary><div style="display:grid;gap:10px;margin-top:8px">' + antw + '</div></details>';
      h += '<button class="btn2" data-doc="' + i.id + '">' + T('Datei dazu per E-Mail schicken') + '</button>';
    }
    if (admin && i.status !== 'ok') {
      h += '<textarea data-t="' + i.id + '" maxlength="2000" placeholder="Text an den Kunden (bei „Erledigt“ freiwillig)"></textarea>' +
        '<div class="act">' +
        (i.kunde_neu ? '<button class="gold" data-a="gelesen" data-id="' + i.id + '">Gelesen ✓</button>' : '') +
        (i.status !== 'arb' ? '<button class="btn2" data-a="arb" data-id="' + i.id + '">In Arbeit</button>' : '') +
        '<button class="btn2" data-a="frage" data-id="' + i.id + '">Rückfrage senden</button>' +
        '<button class="btn2" data-a="info" data-id="' + i.id + '">Nur Info senden</button>' +
        '<button class="btn" data-a="ok" data-id="' + i.id + '">Erledigt</button>' +
        '</div>' + zeitHtml(i) +
        '<label style="max-width:220px">Frist<input type="date" data-frist="' + i.id + '" data-nodraft value="' + esc(i.frist || '') + '"></label>' +
        '<details><summary class="m" style="cursor:pointer">' + (i.festpreis ? 'Preis ändern / zurück aufs Paket' : 'Leistung mit eigenem Preis (Festpreis oder Excel je Std.)') + '</summary>' +
        '<div class="row" style="margin-top:8px"><label style="flex:2">Leistung<select data-fpl="' + i.id + '">' + LEISTUNGEN.map(function (l) {
          return '<option value="' + esc(l[0]) + '" data-p="' + l[1] + '" data-e="' + (l[2] || 'fix') + '"' + (i.fp_leistung === l[0] ? ' selected' : '') + '>' + esc(l[0]) + (l[2] ? ' (je Stunde)' : '') + '</option>'; }).join('') + '</select></label>' +
        '<label style="flex:1">Preis netto (€)<input type="number" min="0" step="0.01" data-fpb="' + i.id + '" value="' + (i.fp_betrag != null && i.festpreis ? i.fp_betrag : LEISTUNGEN[0][1]) + '"></label></div>' +
        ((V(kunde, 0).vertrag || 'monat') === 'monat' ? '<p class="m small">Dieser Kunde hat ein Monatspaket. Excel-Arbeiten sind darin laut Webseite schon enthalten, dafür also nichts auswählen.</p>' : '') +
        '<div class="act"><button class="btn" data-a="fp" data-id="' + i.id + '">Preis speichern</button>' +
        (i.festpreis ? '<button class="btn2" data-a="fpoff" data-id="' + i.id + '">Doch aufs Paket</button>' : '') + '</div></details>';
    }
    if (admin && i.status === 'ok') {
      h += zeitHtml(i) + '<div class="act"><button class="btn2" data-a="arb" data-id="' + i.id + '">Wieder öffnen</button></div>';
    }
    return h + '</div>';
  }

  // --- Kunde: Vorgänge
  function paneVorgaenge(p) {
    var frage = S.items.filter(function (i) { return i.status === 'frage'; });
    var lauf = S.items.filter(function (i) { return i.status === 'neu' || i.status === 'arb'; });
    var fert = S.items.filter(function (i) { return i.status === 'ok'; });
    var card = function (i) { return itemCard(i, false); };
    p.innerHTML = !S.items.length ? '<p class="m">' + T('Noch keine Vorgänge. Unter „Senden“ schicken Sie die erste Aufgabe.') + '</p>' :
      (frage.length ? '<div class="sech" style="background:#1f4f82">' + T('Ihre Antwort wird benötigt') + ' (' + frage.length + ')</div>' + frage.map(card).join('') : '') +
      '<div class="sech sech-lauf">' + T('In Bearbeitung') + ' (' + lauf.length + ')</div>' + (lauf.length ? lauf.map(card).join('') : '<p class="m">' + T('Nichts offen.') + '</p>') +
      (fert.length ? '<details class="card erl"><summary style="cursor:pointer"><b>' + T('Erledigt') + ' (' + fert.length + ')</b> <span class="m">– ' + T('antippen zum Anzeigen') + '</span></summary><div style="margin-top:10px">' + fert.map(card).join('') + '</div></details>' : '');
    p.onclick = async function (e) {
      var b = e.target.closest('[data-ans]'); if (!b) return;
      var id = +b.dataset.ans, ta = p.querySelector('[data-r="' + id + '"]'), t = ta.value.trim();
      if (!t) { ta.focus(); return; }
      b.disabled = true;
      var r = await sb.rpc('kunde_schreibt', { p_item: id, p_text: t });
      if (r.error) { b.disabled = false; return fail(r.error); }
      fertig(b); melden(); S.note = T('Nachricht gesendet.'); load();
    };
  }

  // --- Kunde: Stunden
  function paneStunden(p) {
    var off = S.off, k = konto(S.me, off);
    var rows = k.eintraege.map(function (z) {
      var i = S.items.find(function (x) { return x.id === z.item_id; }) || { titel: '' };
      var t = i.titel.length > 40 ? i.titel.slice(0, 40) + '…' : i.titel;
      return '<tr><td>' + dkurz(z.tag) + ' · ' + esc(i.titel === i.fp_leistung ? T(t) : t) +
        (i.festpreis ? ' <span class="m">(' + fpArt(i) + ': ' + esc(T(i.fp_leistung || '')) + ')</span>' : ' <span class="m">(' + T(({ monat: 'aus dem Paket', aufwand: 'nach Aufwand', projekt: 'nach Aufwand' })[V(S.me, off).vertrag || 'monat']) + ')</span>') + '</td><td>' + hh(z.minuten) + '</td></tr>';
    }).join('');
    var nav = '<div class="row sp"><button class="btn2" data-m="-1" aria-label="' + T('Vormonat') + '">‹</button><b>' + esc(monthName(off)) + '</b>' +
      '<button class="btn2" data-m="1" aria-label="' + T('Nächster Monat') + '"' + (off >= 0 ? ' disabled' : '') + '>›</button></div>';
    var vm = V(S.me, off), art = vm.vertrag || 'monat', top, tb = function (rs) { return '<table class="tbl">' + rs.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td></tr>'; }).join('') + '</table>'; };
    var nx = off === 0 ? kuenftig(S.me) : null;
    var hinweis = nx ? '<div class="msg">' + T('Ab {d} gilt', { d: esc(new Date(nx.ab + 'T12:00').toLocaleDateString(loc(), { day: 'numeric', month: 'long', year: 'numeric' })) }) + ': ' + esc(vText(nx)) + '</div>' : '';
    if (art === 'monat') {
      var ges = k.pak + k.carry, ausPaket = Math.min(k.used, ges), zus = Math.max(0, k.used - ges);
      var rs = [[T('Paket {n} Std.', { n: vm.paket_std }) + (k.carry ? ' + ' + hh(k.carry) + ' ' + T('Übertrag aus dem Vormonat') : ''), '<b>' + hh(ges) + '</b> ' + T('verfügbar')],
        [T('Davon genutzt (aus dem Paket)'), hh(ausPaket)], [T('Noch frei im Paket'), hh(Math.max(0, ges - k.used))]];
      if (zus) rs.push([T('Zusatzstunden über dem Paket (werden extra berechnet)'), '<b>' + hh(zus) + '</b>']);
      if (k.fest) rs.push([T('Stunden für Festpreis-Aufträge (separat, nicht aus dem Paket)'), hh(k.fest)]);
      if (k.extra) rs.push([T('Stunden mit eigenem Stundensatz (separat)'), hh(k.extra)]);
      top = '<div class="sech">' + T('Monatspaket {n} Stunden', { n: vm.paket_std }) + '</div>' +
        '<div class="big">' + hh(ausPaket) + ' <span class="m" style="font-size:16px">' + T('von {h} aus dem Paket', { h: hh(ges) }) + '</span></div>' +
        '<div class="meter"><i style="width:' + Math.min(100, ges ? ausPaket / ges * 100 : 0) + '%"></i></div>' + tb(rs) +
        '<div class="m small">' + T('Nicht genutzte Paketstunden können einmalig in den Folgemonat übertragen werden.') + ' ' + T('Mitgenommene Stunden werden zuerst verbraucht und verfallen am Ende des Folgemonats.') + '</div>';
    } else if (art === 'aufwand') {
      var ra = [[T('Stunden nach Aufwand (je {p})', { p: eur(satz(vm)) }), '<b>' + hh(k.used) + '</b>']];
      if (k.fest) ra.push([T('Stunden für Festpreis-Aufträge (separat)'), hh(k.fest)]);
      if (k.extra) ra.push([T('Stunden mit eigenem Stundensatz (separat)'), hh(k.extra)]);
      top = '<div class="sech">' + T('Abrechnung nach Aufwand') + '</div>' + tb(ra);
    } else {
      var rp = [[T('Stunden für Festpreis-Leistungen (im Festpreis enthalten)'), hh(k.fest)]];
      if (k.used) rp.push([T('Weitere Arbeiten außerhalb der Festpreise (nach Aufwand, je {p})', { p: eur(satz(vm)) }), '<b>' + hh(k.used) + '</b>']);
      if (k.extra) rp.push([T('Stunden mit eigenem Stundensatz (separat)'), hh(k.extra)]);
      top = '<div class="sech">' + T('Kein Monatspaket – Einzelleistungen') + '</div><div class="m">' + T('Festpreis-Leistungen werden zum vereinbarten Preis berechnet, egal wie lange sie dauern.') + '</div>' + tb(rp);
    }
    top += hinweis;
    p.innerHTML = '<div class="card">' + nav + top + '</div>' + abrHtml(S.me, off) +
      '<div class="card"><div class="sech">' + T('Stundennachweis') + '</div>' + (rows ? '<table class="tbl">' + rows + '</table><button class="btn2" data-spdf="1">' + T('Als PDF speichern') + '</button>' : '<p class="m">' + T('Keine Zeiten in diesem Monat.') + '</p>') + '</div>';
    p.onclick = function (e) { var pb = e.target.closest('[data-spdf]'); if (pb) { stundenPdf(pb, S.me, S.off); return; } var m = e.target.closest('[data-m]'); if (!m || m.disabled) return; S.off = Math.min(0, Math.max(-12, S.off + +m.dataset.m)); render(); };
  }

  // --- Admin: Eingang
  function paneEingang(p) {
    var kunden = S.kunden.filter(function (k) { return !k.is_admin; });
    var list = S.items.filter(function (i) {
      if (S.filter === 'offen') return i.status !== 'ok';
      if (S.filter === 'alle') return true;
      return i.client_id === S.filter;
    }).sort(function (a, b) { // Neues zuerst, dann nach Frist, dann das Jüngste
      var n = function (i) { return i.status === 'neu' || i.kunde_neu ? 0 : 1; }, f = function (i) { return i.status !== 'ok' && i.frist ? i.frist : '9999'; };
      return n(a) - n(b) || (f(a) < f(b) ? -1 : f(a) > f(b) ? 1 : 0);
    });
    p.innerHTML = '<div class="filt">' + [['offen', 'Offen'], ['alle', 'Alle']].concat(kunden.map(function (k) { return [k.id, k.firma || k.email]; }))
      .map(function (f) { return '<button data-f="' + esc(f[0]) + '" aria-pressed="' + (S.filter === f[0]) + '">' + esc(f[1]) + '</button>'; }).join('') + '</div>' +
      (list.length ? list.map(function (i) { return itemCard(i, true); }).join('') : '<p class="m">Keine Vorgänge.</p>');
    p.onchange = async function (e) {
      if (e.target.matches('[data-frist]')) {
        var rf = await sb.from('items').update({ frist: e.target.value || null }).eq('id', +e.target.dataset.frist);
        if (rf.error) return fail(rf.error);
        S.note = 'Frist gespeichert.'; load(); return;
      }
      var sl = e.target.closest('[data-fpl]'); if (!sl) return;
      var pr = sl.selectedOptions[0].dataset.p; if (+pr) p.querySelector('[data-fpb="' + sl.dataset.fpl + '"]').value = pr;
    };
    p.onclick = async function (e) {
      var f = e.target.closest('[data-f]');
      if (f) { S.filter = f.dataset.f; render(); return; }
      var dz = e.target.closest('[data-dz]');
      if (dz) {
        if (dz.dataset.sure !== '1') { dz.dataset.sure = '1'; dz.textContent = 'Wirklich löschen?'; dz.classList.add('gold'); return; }
        dz.disabled = true;
        var rd = await sb.from('zeiten').delete().eq('id', +dz.dataset.dz);
        if (rd.error) { dz.disabled = false; return fail(rd.error); }
        S.note = 'Zeit gelöscht.'; load(); return;
      }
      var b = e.target.closest('[data-a]'); if (!b) return;
      var id = +b.dataset.id, a = b.dataset.a, i = S.items.find(function (x) { return x.id === id; });
      var txt = (p.querySelector('[data-t="' + id + '"]') || { value: '' }).value.trim();
      b.disabled = true;
      var r;
      if (a === 'fp') {
        var bet = parseFloat(p.querySelector('[data-fpb="' + id + '"]').value);
        var lo = p.querySelector('[data-fpl="' + id + '"]').selectedOptions[0];
        r = await sb.from('items').update({ festpreis: true, fp_leistung: lo.value, fp_einheit: lo.dataset.e, fp_betrag: isNaN(bet) ? null : bet, updated_at: new Date().toISOString() }).eq('id', id);
      } else if (a === 'fpoff') {
        r = await sb.from('items').update({ festpreis: false, fp_leistung: '', fp_einheit: 'fix', fp_betrag: null, updated_at: new Date().toISOString() }).eq('id', id);
      } else if (a === '15' || a === '60') {
        var zt = p.querySelector('[data-ztag="' + id + '"]').value || ymd(new Date());
        if (zt > ymd(new Date()) || zt < ymd(mStart(-1))) { b.disabled = false; return fail(new Error('Bitte einen Tag aus diesem oder dem letzten Monat wählen, nicht in der Zukunft.')); }
        r = await sb.from('zeiten').insert({ item_id: id, client_id: i.client_id, minuten: +a, tag: zt });
        if (!r.error && i.status === 'neu') r = await sb.from('items').update({ status: 'arb', updated_at: new Date().toISOString() }).eq('id', id);
      } else if (a === 'arb' || a === 'gelesen') {
        r = await sb.from('items').update(a === 'arb' ? { status: 'arb', kunde_neu: false, updated_at: new Date().toISOString() } : { kunde_neu: false }).eq('id', id);
      } else {
        if (!txt && a !== 'ok') { b.disabled = false; p.querySelector('[data-t="' + id + '"]').focus(); return; }
        r = await sb.rpc('cd_schreibt', { p_item: id, p_text: txt, p_art: a });
        if (!r.error) { delete S.drafts[dkey(p.querySelector('[data-t="' + id + '"]'))]; melden(); }
      }
      if (r.error) { b.disabled = false; return fail(r.error); }
      if (a === 'fp' || a === 'fpoff') ['fpl', 'fpb'].forEach(function (x) { var el = p.querySelector('[data-' + x + '="' + id + '"]'); if (el) delete S.drafts[dkey(el)]; });
      S.note = a === 'frage' ? 'Rückfrage gesendet.' : a === 'info' ? 'Nachricht gesendet.' : a === 'ok' ? 'Vorgang #' + id + ' ist erledigt.' : a === '15' || a === '60' ? (a === '15' ? '15 Minuten' : '1 Stunde') + ' für ' + dtag(zt) + ' gebucht.' : ''; load();
    };
  }

  // --- Admin: Kunden
  function paneKunden(p) {

    p.innerHTML =
      '<details class="card kc"' + (S.openInv ? ' open' : '') + ' id="invbox"><summary style="cursor:pointer;list-style:none"><div class="row sp"><h3>＋ Neuen Kunden einladen</h3><span class="m">▾</span></div></summary>' +
      '<div style="display:grid;gap:10px;margin-top:10px">' +
      '<p class="m">Der Kunde bekommt eine E-Mail mit Link und legt sein Passwort selbst fest.</p>' +
      '<label>E-Mail des Kunden<input type="email" id="ne" maxlength="200"></label>' +
      '<label>Firma<input type="text" id="nf" maxlength="120"></label>' +
      '<label>Sprache der App und der E-Mails<select id="nspr"><option value="de">Deutsch</option><option value="hr">Kroatisch</option><option value="en">Englisch</option></select></label>' +
      landFelder('id="nland"', 'id="nust"', 'DE', '') +
      '<div class="sech">Laufender Vertrag</div>' +
      '<label><select id="nv">' + [['m10', 'Monatspaket 10 Std. – 360 €/Monat'], ['m20', 'Monatspaket 20 Std. – 680 €/Monat'], ['mx', 'Monatspaket mit eigener Stundenzahl'], ['aufwand', 'Nach Aufwand – 38 €/Std.'], ['projekt', 'Kein laufender Vertrag, nur Einzelleistungen']]
        .map(function (o) { return '<option value="' + o[0] + '">' + o[1] + '</option>'; }).join('') + '</select></label>' +
      '<div class="row hidden" id="nmx"><label style="flex:1">Stunden/Monat<input type="number" id="np" min="1" max="200" value="15"></label><label style="flex:1">Preis €/Monat netto<input type="number" id="npr" min="0" step="0.01" value="540"></label></div>' +
      '<label>Vertrag beginnt<select id="nab"><option value="0">sofort (' + esc(monthName(0)) + ' wird voll berechnet)</option><option value="1"' + (new Date().getDate() > 15 ? ' selected' : '') + '>am 1. ' + esc(monthName(1)) + '</option></select></label>' +
      '<p class="m small">Vor dem Beginn wird kein Paket berechnet, nur wirklich gebuchte Stunden.</p>' +
      '<div class="sech">Leistungen dazubuchen</div>' +
      '<p class="m">Optional. Jede angehakte Leistung wird beim Kunden als Vorgang mit diesem Preis angelegt.</p>' +
      LEISTUNGEN.filter(function (l) { return l[1]; }).map(function (l, n) {
        return '<div class="row" style="align-items:center"><label style="flex:2;flex-direction:row;display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" data-nl="' + n + '" style="width:22px;height:22px;flex:none">' + esc(l[0]) + (l[2] ? ' (je Std., ohne Monatspaket)' : '') + '</label>' +
          '<label style="flex:1"><input type="number" min="0" step="0.01" data-nlp="' + n + '" value="' + l[1] + '" aria-label="Preis ' + esc(l[0]) + '"></label></div>'; }).join('') +
      '<button class="btn" id="ninv">Einladung senden</button><p class="err" id="nerr" role="alert"></p></div></details>' +
      (function () {
        var ks = S.kunden.filter(function (k) { return !k.is_admin; });
        if (!ks.length) return '<h2 style="margin:18px 0 10px">Aktuelle Kunden</h2><p class="m">Noch keine Kunden.</p>';
        var VT = { monat: 'Monatspaket', aufwand: 'Nach Aufwand', projekt: 'Einzelauftrag' };
        ks.sort(function (a, b) { return (b.aktiv - a.aktiv) || String(a.firma).localeCompare(String(b.firma), 'de'); });
        return '<h2 style="margin:18px 0 10px">Aktuelle Kunden (' + ks.filter(function (k) { return k.aktiv; }).length + ')</h2>' + ks.map(function (k) {
          var kv0 = V(k, 0), v = kv0.vertrag || 'monat', ko = konto(k, 0), nx = kuenftig(k);
          var kf = kv0.vor && nx ? Object.assign({}, k, { vertrag: nx.vertrag, paket_std: nx.paket_std, monatspreis: nx.monatspreis, stundensatz: nx.stundensatz, projekt_name: nx.projekt_name }) : kv0; // Vorgabe im Formular
          var fArt = kf.vertrag || 'monat', fSel = fArt !== 'monat' ? fArt : kf.paket_std === 10 && monatspreis(kf) === 360 ? 'm10' : kf.paket_std === 20 && monatspreis(kf) === 680 ? 'm20' : 'mx';
          var mine = S.items.filter(function (i) { return i.client_id === k.id; });
          var offen = mine.filter(function (i) { return i.status !== 'ok'; }).length;
          var fps = mine.filter(function (i) { return i.festpreis; });
          var vtxt = (kv0.vor ? 'Noch kein Vertrag' : vText(kv0)) + (nx ? ' → ab ' + new Date(nx.ab + 'T12:00').toLocaleDateString('de-DE', { month: 'short', year: 'numeric' }) + ': ' + vText(nx) : '');
          var monate = [0, -1, -2].map(function (o) { var x = konto(k, o);
            return '<tr><td style="white-space:nowrap">' + esc(mStart(o).toLocaleDateString('de-DE', { month: 'short', year: 'numeric' })) + '</td><td>' + hh(x.used) + (v === 'monat' ? ' von ' + hh(x.pak + x.carry) : '') + (x.fest ? ' · Festpreis ' + hh(x.fest) : '') + (x.extra ? ' · eigener Satz ' + hh(x.extra) : '') + '</td><td>' + (x.eintraege.length ? '<button class="btn2 klein" data-kpdf="' + o + '" data-kid="' + k.id + '">PDF</button>' : '') + '</td></tr>'; }).join('');
          var fpRows = fps.length ? fps.map(function (i) {
            return '<tr><td>' + dt(i.created_at) + ' · ' + esc(i.fp_leistung || i.titel) + ' <span class="st s-' + i.status + '">' + LBL[i.status] + '</span></td><td>' + (i.fp_betrag != null ? eur(i.fp_betrag) + (jeStd(i) ? '/Std.' : '') : '–') + '</td></tr>'; }).join('') +
            (fps.some(function (i) { return !jeStd(i); }) ? '<tr><td><b>Summe Festpreise</b> (netto)</td><td><b>' + eur(fps.reduce(function (a, i) { return a + (jeStd(i) ? 0 : +i.fp_betrag || 0); }, 0)) + '</b></td></tr>' : '') : '';
          return '<details class="card kc" data-k="' + k.id + '"' + (S.openK === k.id ? ' open' : '') + '><summary style="cursor:pointer;list-style:none">' +
            '<div class="row sp"><h3>' + esc(k.firma || '(Firma fehlt)') + '</h3><span class="m">▾</span></div>' +
            '<div class="row"><span class="kind">' + esc(vtxt) + '</span>' + (k.aktiv ? '' : '<span class="st s-frage">gesperrt</span>') +
            '<span class="m">' + hh(ko.used) + (v === 'monat' ? ' / ' + hh(ko.pak + ko.carry) : '') + ' · ' + offen + ' offen</span></div></summary>' +
            '<div style="display:grid;gap:10px;margin-top:10px">' +
            '<div class="m">' + esc(k.email) + ' · Kunde seit ' + dt(k.created_at) + ' · ' + esc(landName(k.land || 'DE')) + (k.ust_id ? ' · ' + esc(k.ust_id) : '') + ' · ' + { de: 'Deutsch', hr: 'Kroatisch', en: 'Englisch' }[k.sprache] + '</div>' +
            '<div class="m">' + mine.length + ' Vorgänge, davon ' + offen + ' offen</div>' +
            '<div><div class="sech">Stunden</div><table class="tbl">' + monate + '</table></div>' +
            '<div><div class="sech">Leistungen mit eigenem Preis</div>' + (fpRows ? '<table class="tbl">' + fpRows + '</table>' : '<p class="m">Keine.</p>') + '</div>' +
            abrHtml(k, 0).replace('<div class="card">', '<div>') +
            '<button class="btn2" data-show="' + k.id + '">Vorgänge dieses Kunden ansehen</button>' +
            '<details class="auf"><summary>Vertrag und Zugang ändern</summary><div style="display:grid;gap:10px;margin-top:10px">' +
            '<div class="sech">Vertrag ändern</div>' +
            '<label>Neuer Vertrag<select data-vp>' + [['m10', 'Monatspaket 10 Std. – 360 €/Monat'], ['m20', 'Monatspaket 20 Std. – 680 €/Monat'], ['mx', 'Monatspaket mit eigener Stundenzahl'], ['aufwand', 'Nach Aufwand'], ['projekt', 'Nur Einzelleistungen']]
              .map(function (o) { var sel = o[0] === fSel;
                return '<option value="' + o[0] + '"' + (sel ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
            '<div class="row" data-vx="mx"><label style="flex:1">Stunden/Monat<input type="number" min="1" max="200" data-vh value="' + kf.paket_std + '"></label><label style="flex:1">Preis €/Monat netto<input type="number" min="0" step="0.01" data-vm value="' + monatspreis(kf) + '"></label></div>' +
            '<label data-vx="aufwand">Stundensatz € netto<input type="number" min="0" step="0.01" data-vs value="' + satz(kf) + '"></label>' +
            '<label data-vx="projekt">Bezeichnung (optional)<input type="text" maxlength="120" data-vn value="' + esc(kf.projekt_name || '') + '"></label>' +
            '<label>Gilt ab<select data-vab><option value="1">' + esc(monthName(1)) + ' (nächster Monat – normaler Wechsel)</option><option value="0">sofort, ab ' + esc(monthName(0)) + ' (nur zur Korrektur)</option></select></label>' +
            '<button class="btn" data-vsave="' + k.id + '">Vertrag speichern</button>' +
            '<div class="sech">Firma und Zugang</div>' +
            '<label>Firma<input type="text" data-fi="firma" value="' + esc(k.firma) + '"></label>' +
            '<label>Sprache der App und der E-Mails<select data-fi="sprache"><option value="de"' + (k.sprache === 'de' ? ' selected' : '') + '>Deutsch</option><option value="hr"' + (k.sprache === 'hr' ? ' selected' : '') + '>Kroatisch</option><option value="en"' + (k.sprache === 'en' ? ' selected' : '') + '>Englisch</option></select></label>' +
            landFelder('data-fi="land"', 'data-fi="ust"', k.land, k.ust_id) +
            '<div class="row">' +
            '<label style="flex:1">Zugang zur App<select data-fi="aktiv" data-nodraft><option value="true"' + (k.aktiv ? ' selected' : '') + '>aktiv</option><option value="false"' + (!k.aktiv ? ' selected' : '') + '>gesperrt</option></select></label></div>' +
            '<label class="hidden" data-abs-wrap style="display:flex;gap:8px;align-items:flex-start;color:var(--ink)"><input type="checkbox" data-abs data-nodraft style="width:22px;height:22px;margin-top:2px">' +
            '<span>Vertrag beendet – Auftragshistorie als PDF an ' + esc(k.email) + ' senden (Kopie an ClearDesk)</span></label>' +
            '<button class="btn" data-save="' + k.id + '">Firma und Zugang speichern</button><p class="err" data-kerr role="alert"></p>' +
            (k.aktiv ? '<div class="sech">Zugangslink</div><p class="m">Link abgelaufen oder Passwort vergessen? Der Kunde bekommt eine neue E-Mail in seiner Sprache.</p><button class="btn2" data-klink="' + k.id + '">Zugangslink schicken</button>' : '') +
            '<div class="sech" style="background:#7a1f16;border-left-color:#f3c7c1">Kunde löschen</div>' +
            '<p class="m">Zuerst wird die komplette Auftragshistorie (Vorgänge, Stunden, Festpreise) als PDF auf diesem Gerät gespeichert. Erst danach können Sie löschen. Gelöscht werden Zugang, Vorgänge, Zeiten und Verträge – endgültig. Für ein Vertragsende besser „gesperrt“ wählen.</p>' +
            '<button class="btn2" style="border-color:#a3261b;color:#a3261b" data-kdel="' + k.id + '">PDF sichern und Kunde löschen</button><div data-kbox></div></div></details></div></details>';
        }).join('');
      })() + sicherungHtml() + mfaHtml();
    if (S.enr) document.getElementById('qr').src = S.enr.qr;
    var vxShow = function (sel) { var c = sel.closest('[data-k]'); [].forEach.call(c.querySelectorAll('[data-vx]'), function (el) { el.classList.toggle('hidden', el.dataset.vx !== sel.value); }); };
    [].forEach.call(p.querySelectorAll('[data-vp]'), vxShow);
    [].forEach.call(p.querySelectorAll('[data-landbox]'), landZeigen);
    p.oninput = function (e) { var lb = e.target.closest('[data-landbox]'); if (lb) landZeigen(lb); };
    p.onchange = function (e) {
      var lb = e.target.closest('[data-landbox]'); if (lb) landZeigen(lb);
      if (e.target.matches('[data-vp]')) vxShow(e.target);
      if (e.target.id === 'nv') document.getElementById('nmx').classList.toggle('hidden', e.target.value !== 'mx');
      if (e.target.matches('[data-fi=aktiv]')) {
        var w = e.target.closest('[data-k]').querySelector('[data-abs-wrap]');
        w.classList.toggle('hidden', e.target.value !== 'false');
        if (e.target.value !== 'false') w.querySelector('[data-abs]').checked = false;
      }
    };
    p.onclick = async function (e) {
      var kp = e.target.closest('[data-kpdf]');
      if (kp) { stundenPdf(kp, S.kunden.find(function (x) { return x.id === kp.dataset.kid; }), +kp.dataset.kpdf); return; }
      var sk = e.target.closest('[data-sich]');
      if (sk) return sicherungKlick(sk);
      var mf = e.target.closest('[data-mfa]');
      if (mf) return mfaKlick(mf);
      var kl = e.target.closest('[data-klink]');
      if (kl) {
        kl.disabled = true; kl.classList.add('laeuft'); kl.textContent = 'Wird geschickt …';
        var rl = await sb.functions.invoke('kunde-einladen', { body: { nochmal: true, client_id: kl.dataset.klink } }), ml = '';
        if (rl.error) { try { ml = (await rl.error.context.json()).error; } catch (x) { ml = rl.error.message; } } else ml = rl.data.warnung || '';
        kl.disabled = false; kl.classList.remove('laeuft'); kl.textContent = ml ? 'Nicht geschickt: ' + ml : 'Geschickt ✓'; return;
      }
      var kd = e.target.closest('[data-kdel]');
      if (kd) {
        var kk = S.kunden.find(function (x) { return x.id === kd.dataset.kdel; }) || {};
        kd.disabled = true; kd.classList.add('laeuft'); kd.textContent = 'PDF wird erstellt, bitte kurz warten …';
        try { var pn = await sichereKunde(kk); }
        catch (x) { kd.disabled = false; kd.classList.remove('laeuft'); kd.textContent = 'PDF sichern und Kunde löschen'; S.note = ''; return fail(new Error('PDF konnte nicht erstellt werden: ' + x.message + ' – nichts gelöscht.')); }
        kd.classList.add('hidden');
        var kb = kd.parentNode.querySelector('[data-kbox]');
        kb.innerHTML = '<div class="frage"><b>Schritt 2 von 2: „' + esc(kk.firma || kk.email) + '“ endgültig löschen?</b><span class="m">Das PDF „' + esc(pn) + '“ liegt in deinen Downloads. Das Löschen kann nicht rückgängig gemacht werden.</span>' +
          '<div class="act"><button class="btn2" data-kab="1">Abbrechen</button><button class="btn" style="background:#a3261b" data-kja="' + kk.id + '">Ja, endgültig löschen</button></div></div>';
        kb.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        return;
      }
      if (e.target.closest('[data-kab]')) {
        var bx = e.target.closest('[data-kbox]'), kv = bx.parentNode.querySelector('[data-kdel]');
        bx.innerHTML = ''; kv.disabled = false; kv.classList.remove('hidden', 'laeuft'); kv.textContent = 'PDF sichern und Kunde löschen'; return;
      }
      var kj = e.target.closest('[data-kja]');
      if (kj) {
        var kk = S.kunden.find(function (x) { return x.id === kj.dataset.kja; }) || {};
        kj.disabled = true; kj.classList.add('laeuft'); kj.textContent = 'Wird gelöscht …';
        var rk = await sb.rpc('kunde_loeschen', { kunde: kj.dataset.kja });
        if (rk.error) { kj.disabled = false; kj.classList.remove('laeuft'); kj.textContent = 'Ja, endgültig löschen'; return fail(rk.error); }
        S.openK = null; S.note = 'Kunde „' + (kk.firma || kk.email) + '“ wurde gelöscht.'; load(); return;
      }
      if (e.target.id === 'ninv') {
        var nb = e.target, nerr = document.getElementById('nerr'), em = document.getElementById('ne').value.trim();
        if (!em) { document.getElementById('ne').focus(); return; }
        var nl = document.getElementById('nland').value, nu = EU.indexOf(nl) >= 0 ? ustId(document.getElementById('nust').value) : '', uf = ustFehler(nl, nu);
        if (uf) { nerr.textContent = uf; return; }
        nb.disabled = true; nerr.textContent = '';
        try {
          var nv = document.getElementById('nv').value;
          var cfg = nv === 'm10' ? { vertrag: 'monat', paket_std: 10, monatspreis: 360 } : nv === 'm20' ? { vertrag: 'monat', paket_std: 20, monatspreis: 680 } :
            nv === 'mx' ? { vertrag: 'monat', paket_std: +document.getElementById('np').value || 10, monatspreis: parseFloat(document.getElementById('npr').value) || null } :
            nv === 'aufwand' ? { vertrag: 'aufwand', paket_std: 10, stundensatz: 38 } : { vertrag: 'projekt', paket_std: 10 };
          var fl = LEISTUNGEN.filter(function (l) { return l[1]; }).map(function (l, n) {
            return document.querySelector('[data-nl="' + n + '"]').checked ? { name: l[0], einheit: l[2] || 'fix', preis: parseFloat(document.querySelector('[data-nlp="' + n + '"]').value) } : null; }).filter(Boolean);
          if (cfg.vertrag === 'projekt') cfg.projekt_name = fl.map(function (x) { return x.name; }).join(', ');
          var ri = await sb.functions.invoke('kunde-einladen', { body: { email: em, firma: document.getElementById('nf').value, vertrag: cfg.vertrag,
            paket_std: cfg.paket_std, projekt_name: cfg.projekt_name || '', sprache: document.getElementById('nspr').value, land: nl, ust_id: nu } });
          var msg = ri.error ? ((ri.error.context && ri.error.context.json ? (await ri.error.context.json()).error : '') || ri.error.message) : (ri.data && ri.data.error);
          if (msg) throw new Error(msg);
        } catch (x) {
          nb.disabled = false;
          nerr.textContent = 'Fehler: ' + x.message;
          return;
        }
        // Preise, Vertragsbeginn und Leistungen nachtragen (als Admin erlaubt). Was nicht klappt, wird gemeldet.
        var kid = ri.data.id, warn = ri.data.warnung ? ri.data.warnung + ' Bitte beim Kunden „Zugangslink schicken“ antippen. ' : '', fehlt = [];
        var pu = {}; if (cfg.monatspreis != null) pu.monatspreis = cfg.monatspreis; if (cfg.stundensatz != null) pu.stundensatz = cfg.stundensatz;
        var tun = async function (name, frage) { var x; try { x = await frage; } catch (y) { x = { error: y }; } if (x.error) { console.error(x.error); fehlt.push(name); } };
        if (Object.keys(pu).length) await tun('Preis', sb.from('profiles').update(pu).eq('id', kid));
        await tun('Vertrag und Beginn', sb.from('vertraege').insert({ client_id: kid, ab: ymd(mStart(+document.getElementById('nab').value)), vertrag: cfg.vertrag, paket_std: cfg.paket_std,
          monatspreis: cfg.monatspreis == null ? null : cfg.monatspreis, stundensatz: cfg.stundensatz == null ? null : cfg.stundensatz, projekt_name: cfg.projekt_name || '' }));
        if (fl.length) await tun('dazugebuchte Leistungen', sb.from('items').insert(fl.map(function (x) { return { client_id: kid, art: 'Aufgabe', titel: x.name, festpreis: true, fp_leistung: x.name, fp_einheit: x.einheit, fp_betrag: isNaN(x.preis) ? null : x.preis }; })));
        S.openInv = false; fertig(nb);
        S.note = (ri.data.warnung ? 'Zugang für ' + em + ' angelegt' : 'Einladung an ' + em + ' gesendet') + (fl.length && fehlt.indexOf('dazugebuchte Leistungen') < 0 ? ', ' + fl.length + ' Leistung(en) angelegt' : '') + '.';
        if (fehlt.length) warn += 'Nicht gespeichert: ' + fehlt.join(', ') + '. Bitte beim Kunden nachtragen.';
        await load(); if (warn) { S.banner = warn; render(); } return;
      }
      var ks = e.target.closest('summary'), kc = ks && ks.parentNode.matches('details.kc') ? ks.parentNode : null; // nicht bei inneren Aufklappern
      if (kc && kc.id === 'invbox') S.openInv = !kc.open; else if (kc) S.openK = kc.open ? null : kc.dataset.k;
      var sh = e.target.closest('[data-show]');
      if (sh) { S.filter = sh.dataset.show; S.tab = 'eingang'; render(); window.scrollTo(0, 0); return; }
      var vb = e.target.closest('[data-vsave]');
      if (vb) {
        var vc = vb.closest('[data-k]'), vp = vc.querySelector('[data-vp]').value;
        var row = vp === 'm10' ? { vertrag: 'monat', paket_std: 10, monatspreis: 360 } : vp === 'm20' ? { vertrag: 'monat', paket_std: 20, monatspreis: 680 } :
          vp === 'mx' ? { vertrag: 'monat', paket_std: Math.max(1, parseInt(vc.querySelector('[data-vh]').value, 10) || 10), monatspreis: parseFloat(vc.querySelector('[data-vm]').value) || null } :
          vp === 'aufwand' ? { vertrag: 'aufwand', paket_std: 10, stundensatz: parseFloat(vc.querySelector('[data-vs]').value) || 38 } :
          { vertrag: 'projekt', paket_std: 10, projekt_name: vc.querySelector('[data-vn]').value.trim() };
        row.client_id = vb.dataset.vsave; row.ab = ymd(mStart(+vc.querySelector('[data-vab]').value));
        row.monatspreis = row.monatspreis == null ? null : row.monatspreis; row.stundensatz = row.stundensatz == null ? null : row.stundensatz; row.projekt_name = row.projekt_name || '';
        vb.disabled = true;
        var rv = await sb.from('vertraege').upsert(row, { onConflict: 'client_id,ab' });
        if (rv.error) { vb.disabled = false; return fail(rv.error); }
        fertig(vb); S.note = 'Vertrag gespeichert, gilt ab ' + new Date(row.ab + 'T12:00').toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }) + '.'; load(); return;
      }
      var b = e.target.closest('[data-save]'); if (!b) return;
      var c = b.closest('[data-k]');
      var upd = { firma: c.querySelector('[data-fi=firma]').value.trim(), sprache: c.querySelector('[data-fi=sprache]').value, aktiv: c.querySelector('[data-fi=aktiv]').value === 'true' };
      var abs = c.querySelector('[data-abs]').checked, kerr = c.querySelector('[data-kerr]');
      upd.land = c.querySelector('[data-fi=land]').value;
      upd.ust_id = EU.indexOf(upd.land) >= 0 ? ustId(c.querySelector('[data-fi=ust]').value) : '';
      if (ustFehler(upd.land, upd.ust_id)) { kerr.textContent = ustFehler(upd.land, upd.ust_id); return; }
      b.disabled = true; kerr.textContent = '';
      if (abs) { upd.aktiv = true; b.textContent = 'PDF wird erstellt und gesendet …'; }
      var r = await sb.from('profiles').update(upd).eq('id', b.dataset.save);
      if (r.error) { b.disabled = false; return fail(r.error); }
      if (abs) {
        try {
          var hk = Object.assign({}, S.kunden.find(function (x) { return x.id === b.dataset.save; }), upd), hb = await kundenPdf(hk, true), bin = '';
          for (var n = 0; n < hb.length; n += 8192) bin += String.fromCharCode.apply(null, hb.subarray(n, n + 8192));
          var ra = await sb.functions.invoke('abschluss', { body: { client_id: b.dataset.save, pdf: btoa(bin) } });
          var msg = ra.error ? ((ra.error.context && ra.error.context.json ? (await ra.error.context.json()).error : '') || ra.error.message) : (ra.data && ra.data.error);
          if (msg) throw new Error(msg);
        } catch (x) { b.disabled = false; b.textContent = 'Firma und Zugang speichern'; kerr.textContent = 'Fehler: ' + x.message + ' – Zugang ist noch aktiv.'; return; }
        fertig(b); S.note = 'Auftragshistorie verschickt und Zugang gesperrt.'; S.openK = null; load(); return;
      }
      fertig(b); S.note = upd.aktiv ? 'Gespeichert. Der Zugang ist aktiv.' : 'Gespeichert. Der Zugang ist gesperrt.'; load();
    };
  }

  // --- Admin: Zwei-Faktor-Anmeldung
  function mfaHtml() {
    var an = S.faktoren.length > 0, h = '<h2 style="margin:22px 0 10px">Sicherheit</h2><div class="card"><div class="row sp"><b>Zwei-Faktor-Anmeldung</b><span class="st ' + (an ? 's-ok' : 's-neu') + '">' + (an ? 'eingeschaltet' : 'aus') + '</span></div>';
    if (S.enr) return h + '<p class="m">1. Authenticator-App öffnen (z. B. Google Authenticator oder Microsoft Authenticator) und diesen Code scannen.</p>' +
      '<img id="qr" alt="QR-Code für die Authenticator-App" width="200" height="200" style="background:#fff;border:1px solid var(--line);border-radius:10px;padding:8px">' +
      '<p class="m">Die App ist auf demselben Handy? Dann hier tippen oder den Schlüssel kopieren:</p>' +
      '<div class="act"><a class="btn2" href="' + esc(S.enr.uri) + '">In Authenticator-App öffnen</a><button class="btn2" data-mfa="kopie">Schlüssel kopieren</button></div>' +
      '<label>2. Den 6-stelligen Code aus der App eingeben<input type="text" id="mfn" data-nodraft inputmode="numeric" autocomplete="one-time-code" maxlength="7"></label>' +
      '<div class="act"><button class="btn" data-mfa="ok">Einschalten</button><button class="btn2" data-mfa="weg">Abbrechen</button></div><p class="err" id="mfe" role="alert"></p></div>';
    return h + '<p class="m">' + (an ? 'Bei der Anmeldung wird zusätzlich ein Code aus deiner Authenticator-App abgefragt (' + S.faktoren.length + (S.faktoren.length === 1 ? ' Gerät' : ' Geräte') + '). Tipp: Ein zweites Gerät einrichten, falls das Handy verloren geht.'
      : 'Dein Zugang sieht alle Kunden. Mit einem zusätzlichen Code vom Handy kommt niemand hinein, auch wenn er dein Passwort kennt.') + '</p>' +
      '<div class="act"><button class="' + (an ? 'btn2' : 'btn') + '" data-mfa="neu">' + (an ? 'Weiteres Gerät einrichten' : 'Einrichten') + '</button>' + (an ? '<button class="btn2" data-mfa="aus">Ausschalten</button>' : '') + '</div></div>';
  }
  async function mfaKlick(b) {
    var a = b.dataset.mfa;
    if (a === 'kopie') return kopieren(b, S.enr.secret);
    try {
      if (a === 'aus' && b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Wirklich ausschalten?'; b.classList.add('gold'); return; }
      b.disabled = true; S.note = '';
      if (a === 'neu') {
        var f = await sb.auth.mfa.listFactors(); if (f.error) throw f.error;
        var alt = (f.data.all || []).filter(function (x) { return x.status !== 'verified'; }); // abgebrochene Versuche aufräumen
        for (var n = 0; n < alt.length; n++) await sb.auth.mfa.unenroll({ factorId: alt[n].id });
        var r = await sb.auth.mfa.enroll({ factorType: 'totp', issuer: 'ClearDesk', friendlyName: 'ClearDesk ' + new Date().toISOString().slice(0, 19) });
        if (r.error) throw r.error;
        S.enr = { id: r.data.id, qr: r.data.totp.qr_code, secret: r.data.totp.secret, uri: r.data.totp.uri };
      } else if (a === 'ok') {
        var c = document.getElementById('mfn').value.replace(/\D/g, ''), er = document.getElementById('mfe');
        if (c.length !== 6) { b.disabled = false; er.textContent = 'Der Code hat 6 Ziffern.'; return; }
        var v = await sb.auth.mfa.challengeAndVerify({ factorId: S.enr.id, code: c });
        if (v.error) { b.disabled = false; er.textContent = 'Der Code stimmt nicht oder ist abgelaufen. Bitte den nächsten Code nehmen.'; return; }
        S.enr = null; S.note = 'Zwei-Faktor-Anmeldung ist eingeschaltet. Ab jetzt wird bei jeder Anmeldung der Code abgefragt.'; await faktorenLaden();
      } else if (a === 'weg') {
        await sb.auth.mfa.unenroll({ factorId: S.enr.id }); S.enr = null;
      } else if (a === 'aus') {
        for (var m = 0; m < S.faktoren.length; m++) { var u = await sb.auth.mfa.unenroll({ factorId: S.faktoren[m].id }); if (u.error) throw u.error; }
        await sb.auth.refreshSession(); S.note = 'Zwei-Faktor-Anmeldung ist ausgeschaltet.'; await faktorenLaden();
      }
      render();
    } catch (e) { fail(e); }
  }

  // --- Admin: tägliche Sicherung in einen Ordner auf dem PC (Chrome/Edge). Eine Datei je Tag, nach 30 Tagen weg.
  var SICH_ORDNER = 'App-Sicherung', SICH_TAGE = 30, SICH_NAME = /^ClearDesk_Sicherung_(\d{4}-\d\d-\d\d)\.json$/;
  function merker(modus, tun) { // kleiner Speicher im Browser für den gewählten Ordner
    return new Promise(function (ok, no) {
      var o = indexedDB.open('cd-sicherung', 1);
      o.onupgradeneeded = function () { o.result.createObjectStore('s'); };
      o.onerror = function () { no(o.error); };
      o.onsuccess = function () { var t = o.result.transaction('s', modus), q = tun(t.objectStore('s')); t.oncomplete = function () { o.result.close(); ok(q.result); }; t.onerror = t.onabort = function () { o.result.close(); no(t.error); }; };
    });
  }
  function sicherungKann() { return !!(window.showDirectoryPicker && window.indexedDB); }
  function sicherungHtml() {
    var x = S.sich || {}, h = '<h2 style="margin:22px 0 10px">Sicherung</h2><div class="card">';
    if (!sicherungKann()) return h + '<p class="m">Die Sicherung geht nur am PC mit Chrome oder Edge. Öffne die App dort und wähle hier deinen ClearDesk-Ordner.</p></div>';
    h += '<div class="row sp"><b>Kopie aller Daten auf deinem PC</b><span class="st ' + (x.am && x.am.slice(0, 10) === ymd(new Date()) ? 's-ok' : 's-frage') + '">' + (x.am ? 'zuletzt ' + dtag(x.am.slice(0, 10)) + ', ' + x.am.slice(11) : x.h ? 'heute noch nicht' : 'nicht eingerichtet') + '</span></div>';
    h += '<p class="m">' + (x.h ? 'Ordner: „' + esc(x.h.name) + '“, darin „' + SICH_ORDNER + '“. Solange die App am PC offen ist, sichert sie von selbst. Dateien, die älter als ' + SICH_TAGE + ' Tage sind, löscht sie.'
      : 'Wähle einmal deinen ClearDesk-Ordner. Chrome fragt nach der Erlaubnis: Dort „Bei jedem Besuch zulassen“ nehmen, dann läuft es ab jetzt von selbst.') + '</p>';
    if (x.fehler) h += '<p class="err" role="alert">' + esc(x.fehler) + '</p>';
    return h + '<div class="act">' + (x.h ? '<button class="btn" data-sich="jetzt">Jetzt sichern</button>' : '') + '<button class="' + (x.h ? 'btn2' : 'btn') + '" data-sich="ordner">' + (x.h ? 'Anderen Ordner wählen' : 'Ordner wählen') + '</button></div></div>';
  }
  async function sicherungPruefen(erst) {
    if (!sicherungKann()) return;
    if (erst || !S.sich) { try { S.sich = (await merker('readonly', function (s) { return s.get('ordner'); })) || {}; } catch (e) { S.sich = {}; } if (S.tab === 'kunden' && !tippt()) render(); }
    var x = S.sich; if (!x.h || x.laeuft) return;
    var heute = x.am && x.am.slice(0, 10) === ymd(new Date());
    if (heute && (x.sig === S.sig || Date.now() - (x.ms || 0) < 6e5)) return; // heute schon gesichert und nichts Neues, sonst höchstens alle 10 Minuten
    try {
      if (await x.h.queryPermission({ mode: 'readwrite' }) !== 'granted') { if (!heute && erst) { S.banner = 'Heute noch nicht gesichert. Bitte unter Kunden bei „Sicherung“ auf „Jetzt sichern“ tippen.'; if (!tippt()) render(); } return; }
      await sichern();
    } catch (e) { sicherungFehler(e); if (!heute && erst) { S.banner = S.sich.fehler; if (!tippt()) render(); } }
  }
  function sicherungFehler(e) {
    console.error(e);
    S.sich.fehler = e && e.name === 'NotFoundError' ? 'Sicherung nicht möglich: Der Ordner ist nicht erreichbar. Ist das Laufwerk angeschlossen und entsperrt?' : 'Sicherung nicht möglich: ' + ((e && e.message) || e);
  }
  async function sichern() {
    var x = S.sich, sig = S.sig; x.laeuft = true;
    try {
      var tab = ['profiles', 'items', 'zeiten', 'nachrichten', 'vertraege'], d = await Promise.all(tab.map(function (t) { return alle(function () { return sb.from(t).select('*').order('id'); }); }));
      var j = { was: 'Sicherung ClearDesk Kunden-App', erstellt: new Date().toISOString() }; tab.forEach(function (t, n) { j[t] = d[n]; });
      if (!j.profiles.length) throw new Error('keine Daten erhalten');
      var o = await x.h.getDirectoryHandle(SICH_ORDNER, { create: true });
      var f = await o.getFileHandle('ClearDesk_Sicherung_' + ymd(new Date()) + '.json', { create: true }), w = await f.createWritable();
      var txt = JSON.stringify(j, null, 1); await w.write(txt); await w.close();
      if ((await f.getFile()).size !== new Blob([txt]).size) throw new Error('Datei unvollständig');
      var g = new Date(); g.setDate(g.getDate() - SICH_TAGE); var grenze = ymd(g), alt = [];
      for await (var n of o.keys()) { var m = n.match(SICH_NAME); if (m && m[1] < grenze) alt.push(n); }
      for (var q = 0; q < alt.length; q++) await o.removeEntry(alt[q]);
      var jetzt = new Date();
      Object.assign(x, { am: ymd(jetzt) + ' ' + String(jetzt.getHours()).padStart(2, '0') + ':' + String(jetzt.getMinutes()).padStart(2, '0'), ms: +jetzt, sig: sig, fehler: '' });
      await merker('readwrite', function (s) { return s.put({ h: x.h, am: x.am }, 'ordner'); });
    } finally { x.laeuft = false; }
    if (S.tab === 'kunden' && !tippt()) render();
  }
  async function sicherungKlick(b) {
    S.note = ''; S.banner = '';
    try {
      if (!S.sich) S.sich = {};
      if (b.dataset.sich === 'ordner') { var h = await window.showDirectoryPicker({ id: 'cleardesk', mode: 'readwrite' }); S.sich = { h: h }; }
      else if (await S.sich.h.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('Chrome hat keine Erlaubnis für den Ordner.');
      b.disabled = true; b.textContent = 'Wird gesichert …';
      await sichern(); S.note = 'Gesichert in „' + S.sich.h.name + '“, Ordner „' + SICH_ORDNER + '“.';
    } catch (e) { if (e && e.name === 'AbortError') return; sicherungFehler(e); }
    render();
  }

  // ---------- PDF: Stundennachweis und Auftragshistorie (entstehen im Browser) ----------
  function ladeSkript(src) {
    return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { no(new Error(T('PDF-Baustein konnte nicht geladen werden'))); }; document.head.appendChild(s); });
  }
  async function ladePdfLib() {
    if (!window.PDFLib) await ladeSkript('pdf-lib.min.js?v=1.17.1');
    if (!window.fontkit) await ladeSkript('fontkit.min.js?v=1.1.1');
    if (!S.fonts) S.fonts = await Promise.all(['400', '700'].map(async function (w) {
      var r = await fetch('fonts/opensans-' + w + '.ttf'); if (!r.ok) throw new Error(T('PDF-Baustein konnte nicht geladen werden')); return r.arrayBuffer(); }));
  }
  // Gemeinsamer Aufbau aller ClearDesk-PDFs (A4, eigene Schrift mit č, ć, đ, š, ž)
  async function pdfBau(titel) {
    await ladePdfLib();
    var L = window.PDFLib, rgb = L.rgb;
    var clean = function (s) { return String(s == null ? '' : s).replace(/[\u00a0\u202f\t]/g, ' ').replace(/\r/g, '').replace(/[^\n\x20-\x7E\u00a1-\u017f\u2010-\u2014\u2018-\u201e\u2022\u2026\u20ac]/g, '').replace(/ +/g, ' '); };
    var pdf = await L.PDFDocument.create();
    pdf.registerFontkit(window.fontkit);
    var f = await pdf.embedFont(S.fonts[0]), fb = await pdf.embedFont(S.fonts[1]);
    var green = rgb(0.137, 0.251, 0.235), gold = rgb(0.85, 0.737, 0.52), grey = rgb(0.36, 0.42, 0.4), ink = rgb(0.1, 0.14, 0.13);
    var page = pdf.addPage([595, 842]), y = 800, M = 50, W = 495;
    var newPage = function () { page = pdf.addPage([595, 842]); y = 800; };
    var wrap = function (t, font, size, width) { var out = [];
      clean(t).split('\n').forEach(function (para) { var line = '';
        para.split(' ').forEach(function (w) {
          while (font.widthOfTextAtSize(w, size) > width) { var n = w.length; while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n--; if (line) { out.push(line); line = ''; } out.push(w.slice(0, n)); w = w.slice(n); }
          var test = line ? line + ' ' + w : w;
          if (font.widthOfTextAtSize(test, size) > width && line) { out.push(line); line = w; } else line = test; });
        out.push(line); });
      return out; };
    var K = { grey: grey, abstand: function (n) { y -= n; } };
    K.text = function (t, o) { o = o || {}; var size = o.size || 10, font = o.bold ? fb : f;
      wrap(t, font, size, W).forEach(function (l) { if (y < 60) newPage(); page.drawText(l, { x: M, y: y, size: size, font: font, color: o.color || ink }); y -= size + 5; }); };
    K.band = function (t) { if (y < 110) newPage(); y -= 16;
      page.drawRectangle({ x: M, y: y - 6, width: W, height: 22, color: green });
      page.drawRectangle({ x: M, y: y - 6, width: 4, height: 22, color: gold });
      page.drawText(clean(t), { x: M + 12, y: y + 1, size: 11, font: fb, color: rgb(1, 1, 1) }); y -= 28; };
    K.row = function (l, r, bold) { var font = bold ? fb : f, lines = wrap(l, font, 10, W - 130), start = true;
      if (y - Math.min(lines.length, 5) * 14 < 60) newPage();
      lines.forEach(function (ln) { if (y < 60) newPage();
        page.drawText(ln, { x: M + 4, y: y, size: 10, font: font, color: ink });
        if (start) { var rt = clean(r); page.drawText(rt, { x: M + W - 4 - font.widthOfTextAtSize(rt, 10), y: y, size: 10, font: font, color: ink }); start = false; }
        y -= 14; });
      page.drawLine({ start: { x: M, y: y + 9 }, end: { x: M + W, y: y + 9 }, thickness: 0.5, color: rgb(0.88, 0.86, 0.83) }); y -= 4; };
    K.bytes = function () { pdf.setTitle(titel); pdf.setAuthor('ClearDesk');
      var ps = pdf.getPages(); if (ps.length > 1) ps.forEach(function (pg, n) { var t = (n + 1) + ' / ' + ps.length; pg.drawText(t, { x: M + W - f.widthOfTextAtSize(t, 9), y: 30, size: 9, font: f, color: grey }); });
      return pdf.save(); };
    page.drawRectangle({ x: 0, y: 772, width: 595, height: 70, color: green });
    page.drawText('Clear', { x: M, y: 798, size: 24, font: fb, color: rgb(1, 1, 1) });
    page.drawText('Desk', { x: M + fb.widthOfTextAtSize('Clear', 24), y: 798, size: 24, font: fb, color: gold });
    page.drawText(titel, { x: M + W - fb.widthOfTextAtSize(titel, 14), y: 802, size: 14, font: fb, color: rgb(1, 1, 1) });
    y = 745;
    return K;
  }
  function pdfSpeichern(bytes, name) {
    var url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }
  function dateiName(s) { // nur einfache Zeichen, damit die Datei überall und als Anhang funktioniert
    var m = { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'Ä': 'Ae', 'Ö': 'Oe', 'Ü': 'Ue', 'ß': 'ss', 'đ': 'd', 'Đ': 'D' };
    return String(s || '').replace(/[äöüÄÖÜßđĐ]/g, function (c) { return m[c]; }).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Kunde';
  }

  // Stundennachweis für einen Monat, in der Sprache des Kunden (z. B. als Anlage zur Rechnung)
  async function stundenPdf(b, k, off) {
    var alt = LANG, txt = b.textContent; b.disabled = true; b.textContent = '…';
    try {
      await ladePdfLib();
      setLang(S.me.is_admin ? k.sprache : LANG);
      var K = await pdfBau(T('Stundennachweis')), v = V(k, off), art = v.vertrag || 'monat', ko = konto(k, off);
      K.text(k.firma || k.email, { size: 14, bold: true });
      K.text(T('Zeitraum') + ': ' + dtag(ymd(mStart(off))) + ' – ' + dt(new Date(mStart(off + 1) - 432e5)) + ' · ' + T('erstellt am {d}', { d: dt(new Date()) }), { color: K.grey });
      K.text(T('Vertrag') + ': ' + (art === 'aufwand' ? T('Abrechnung nach Aufwand') : art === 'projekt' ? T('Nur Einzelleistungen') : T('Monatspaket {n} Std.', { n: v.paket_std })), { color: K.grey });
      K.band(T('Geleistete Stunden'));
      ko.eintraege.forEach(function (z) {
        var i = S.items.find(function (x) { return x.id === z.item_id; }) || { titel: '' }, t = i.titel.replace(/\s+/g, ' ');
        K.row(dt(z.tag + 'T12:00') + ' · ' + (t.length > 160 ? t.slice(0, 160) + '…' : i.titel === i.fp_leistung ? T(t) : t) + (i.festpreis ? ' (' + fpArt(i) + ')' : ''), hh(z.minuten));
      });
      if (!ko.eintraege.length) K.text(T('Keine Zeiten in diesem Monat.'), { color: K.grey });
      K.band(T('Zusammenfassung'));
      if (art === 'monat') {
        var ges = ko.pak + ko.carry;
        K.row(T('Paket {n} Std.', { n: v.paket_std }) + (ko.carry ? ' + ' + hh(ko.carry) + ' ' + T('Übertrag aus dem Vormonat') : ''), hh(ges));
        K.row(T('Davon genutzt (aus dem Paket)'), hh(Math.min(ko.used, ges)));
        K.row(T('Noch frei im Paket'), hh(Math.max(0, ges - ko.used)));
        if (ko.used > ges) K.row(T('Zusatzstunden über dem Paket (werden extra berechnet)'), hh(ko.used - ges), true);
      } else K.row(T('Stunden nach Aufwand'), hh(ko.used), true);
      if (ko.fest) K.row(T('Stunden für Festpreis-Aufträge (separat)'), hh(ko.fest));
      if (ko.extra) K.row(T('Stunden mit eigenem Stundensatz (separat)'), hh(ko.extra));
      K.abstand(10);
      K.text('ClearDesk · www.cleardesk-service.de · ' + MAIL, { size: 9, color: K.grey });
      var bytes = await K.bytes();
      pdfSpeichern(bytes, 'ClearDesk_' + dateiName(T('Stundennachweis')) + '_' + dateiName(k.firma || k.email) + '_' + ymd(mStart(off)).slice(0, 7) + '.pdf');
    } catch (e) { setLang(alt); b.disabled = false; b.textContent = txt; return fail(e); }
    setLang(alt); b.disabled = false; b.textContent = txt;
  }

  async function historiePdf(k, items, zeiten, msgs, fuerKunde) {
    var K = await pdfBau(T('Auftragshistorie')), text = K.text, band = K.band, row = K.row, grey = K.grey, d = dt;
    var titel = function (i) { return i.titel === i.fp_leistung ? T(i.titel) : i.titel; };
    text(k.firma || k.email, { size: 14, bold: true });
    text(k.email + ' · ' + T('Kunde seit {d}', { d: d(k.created_at) }) + ' · ' + T('erstellt am {d}', { d: d(new Date()) }), { color: grey });
    text(T('Vertrag') + ': ' + vText(V(k, 0)), { color: grey });
    band(T('Vorgänge') + ' (' + items.length + ')');
    if (!items.length) text(T('Keine Vorgänge.'), { color: grey });
    items.slice().sort(function (a, b) { return a.created_at.localeCompare(b.created_at); }).forEach(function (i) {
      var mins = zeiten.filter(function (z) { return z.item_id === i.id; }).reduce(function (a, z) { return a + z.minuten; }, 0);
      row(d(i.created_at) + ' · ' + T(i.art) + ' · #' + i.id + '\n' + titel(i) + (i.frist ? '\n' + T('Frist') + ': ' + dtag(i.frist) : '') +
        msgs.filter(function (m) { return m.item_id === i.id; }).map(function (m) { return '\n' + (m.von === 'cd' ? 'ClearDesk' : fuerKunde ? T('Sie') : 'Kunde') + ' (' + d(m.created_at) + '): ' + m.text; }).join('') +
        (i.festpreis ? '\n' + fpArt(i) + ': ' + T(i.fp_leistung || '') + (i.fp_betrag != null ? ' - ' + eur(i.fp_betrag) + (jeStd(i) ? '/' + T('Std.') : '') : '') : ''),
        T(LBL[i.status]) + (mins ? ' · ' + hh(mins) : ''));
    });
    band(T('Stunden je Monat'));
    var fest = {}; items.forEach(function (i) { if (i.festpreis) fest[i.id] = fpArt(i); });
    var bm = {}; zeiten.forEach(function (z) { var key = z.tag.slice(0, 7), e = bm[key] || (bm[key] = { p: 0, f: {} }), fa = fest[z.item_id]; if (fa) e.f[fa] = (e.f[fa] || 0) + z.minuten; else e.p += z.minuten; });
    var keys = Object.keys(bm).sort();
    if (!keys.length) text(T('Keine Zeiten gebucht.'), { color: grey });
    keys.forEach(function (key) { var e = bm[key], p2 = key.split('-');
      row(new Date(+p2[0], +p2[1] - 1, 15).toLocaleDateString(loc(), { month: 'long', year: 'numeric' }), hh(e.p) + Object.keys(e.f).map(function (x) { return ' (+ ' + hh(e.f[x]) + ' ' + x + ')'; }).join('')); });
    band(T('Stundennachweis'));
    if (!zeiten.length) text(T('Keine Zeiten gebucht.'), { color: grey });
    zeiten.slice().sort(function (a, b) { return a.tag.localeCompare(b.tag); }).forEach(function (z) {
      var i = items.find(function (x) { return x.id === z.item_id; });
      row(dtag(z.tag) + ' · ' + (i ? titel(i).slice(0, 90) : '#' + z.item_id) + (fest[z.item_id] ? ' (' + fest[z.item_id] + ')' : ''), hh(z.minuten)); });
    var fps = items.filter(function (i) { return i.festpreis; });
    if (fps.length) {
      band(T('Leistungen mit eigenem Preis'));
      var fs = function (i) { return fpSumme(i, minutenVon(i.id, zeiten)); };
      fps.forEach(function (i) { row(d(i.created_at) + ' · ' + T(i.fp_leistung || i.titel) + (jeStd(i) ? ', ' + hh(minutenVon(i.id, zeiten)) + ' × ' + eur(i.fp_betrag || 0) : '') + ' (' + T(LBL[i.status]) + ')', fs(i) != null ? eur(fs(i)) : '-'); });
      row(T('Summe netto'), eur(fps.reduce(function (a, i) { return a + (fs(i) || 0); }, 0)), true);
    }
    K.abstand(10);
    text(fuerKunde ? T('Diese Übersicht dient Ihren Unterlagen. Maßgeblich für Beträge sind die Rechnungen von ClearDesk.') : 'Interne Sicherung vor dem Löschen des Kundenzugangs. Maßgeblich für Beträge sind die Rechnungen von ClearDesk.', { size: 9, color: grey });
    text('ClearDesk · www.cleardesk-service.de · ' + MAIL, { size: 9, color: grey });
    return await K.bytes();
  }
  async function kundenPdf(k, fuerKunde) {
    var r = await Promise.all(['items', 'zeiten', 'nachrichten'].map(function (t) { return alle(function () { return sb.from(t).select('*').eq('client_id', k.id).order('id'); }); }));
    await ladePdfLib();
    if (fuerKunde) setLang(k.sprache);
    try { return await historiePdf(k, r[0], r[1], r[2], fuerKunde); } finally { if (fuerKunde) setLang('de'); }
  }
  async function sichereKunde(k) {
    var name = 'ClearDesk_Auftragshistorie_' + dateiName(k.firma || k.email) + '_' + ymd(new Date()) + '.pdf';
    pdfSpeichern(await kundenPdf(k, false), name);
    return name;
  }

  // ---------- Start ----------
  sb.auth.onAuthStateChange(function (ev, session) {
    S.authed = true;
    if (ev === 'PASSWORD_RECOVERY') linkType = 'recovery';
    var u = session ? session.user : null;
    var changed = (u && u.id) !== (S.user && S.user.id);
    S.user = u;
    if (S.setzt) return; // Passwort wird gerade gespeichert, danach lädt die App selbst
    if (!u) {
      Object.assign(S, { me: null, items: [], zeiten: [], msgs: [], kunden: [], vertraege: [], summen: [], ueb: {}, sich: null, drafts: {}, faktoren: [], enr: null, doc: null, mfa: false, sig: '', note: '', banner: '', tab: 'senden', filter: 'offen', off: 0, openK: null, openInv: false });
      if (gemerkt()) setLang(gemerkt());
      render(); return;
    }
    // Gleicher Nutzer (z. B. Rückkehr in die App oder erneuerter Zugangsschlüssel): nichts neu zeichnen, sonst wäre Getipptes weg
    if (changed) setTimeout(load, 0); else if (ev === 'PASSWORD_RECOVERY') render();
  });
  sb.auth.getSession().then(function (r) { if (!r.data.session) render(); }).catch(fail);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
