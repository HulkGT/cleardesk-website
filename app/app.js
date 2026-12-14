/* ClearDesk Kunden-App: Login, Vorgänge, Rückfragen, Stundenstand.
   Dokumente werden NICHT hier gespeichert, sondern per E-Mail geschickt. */
(function () {
  'use strict';
  var CFG = window.CD_CFG || {};
  var MAIL = CFG.mail || 'info@cleardesk-service.de';
  var $app = document.getElementById('app');
  var $who = document.getElementById('who');

  // Einladungs- oder Passwort-Link erkennen, bevor Supabase die Adresse aufräumt
  var LINK = (location.hash + location.search).match(/type=(invite|recovery)/);
  var linkType = LINK ? LINK[1] : null;

  var ARTEN_DOK = ['Beleg / Quittung', 'Eingangsrechnung', 'Behördenpost', 'Vertrag', 'Sonstiges'];
  var LEISTUNGEN = [['Umstellung auf E-Rechnung', 160], ['Vorlagenpaket Geschäftspapiere', 250], ['Starterpaket „Online sichtbar“', 330], ['Logo-Gestaltung', 130], ['Gründungspaket „Firma in Deutschland starten“', 500], ['Einzelnes Schreiben (bis 1 Seite)', 30], ['Excel-Liste aufräumen', 45], ['Sonstiges (eigener Preis)', 0]];
  function eur(n) { n = Number(n); return n.toLocaleString('de-DE', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }) + '\u00a0€'; }
  function fpText(i) { return i.festpreis ? (i.fp_leistung || 'Festpreis') + (i.fp_betrag ? ' · ' + eur(i.fp_betrag) + ' zzgl. MwSt.' : '') : ''; }
  var LBL = { neu: 'Neu', arb: 'In Arbeit', frage: 'Rückfrage', ok: 'Erledigt' };
  var OFFLINE = 'Der Kundenbereich ist gerade kurz nicht erreichbar. Schicken Sie Ihre Unterlagen und Aufgaben bitte per E-Mail an ' + MAIL + ' – es geht nichts verloren.';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function hh(min) { return (Math.round(min / 60 * 100) / 100).toLocaleString('de-DE') + '\u00a0Std.'; }
  function dt(s) { var d = new Date(s); return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }); }
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function mStart(off) { var d = new Date(); return new Date(d.getFullYear(), d.getMonth() + (off || 0), 1); }
  function inMonth(tag, off) { return tag >= ymd(mStart(off)) && tag < ymd(mStart((off || 0) + 1)); }
  function monthName(off) { return mStart(off).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }); }
  function isFest(itemId) { var i = S.items.find(function (x) { return x.id === itemId; }); return !!(i && i.festpreis); }
  // Vertrag, der im Monat "off" galt (Vertragsverlauf, sonst Profil)
  function V(k, off) {
    var ms = ymd(mStart(off || 0)), best = null;
    (S.vertraege || []).forEach(function (r) { if (r.client_id === k.id && r.ab <= ms && (!best || r.ab > best.ab)) best = r; });
    if (!best) return k;
    return Object.assign({}, k, { vertrag: best.vertrag, paket_std: best.paket_std, monatspreis: best.monatspreis, stundensatz: best.stundensatz, projekt_name: best.projekt_name });
  }
  function kuenftig(k) {
    var heute = ymd(new Date()), r = (S.vertraege || []).filter(function (x) { return x.client_id === k.id && x.ab > heute; }).sort(function (a, b) { return a.ab < b.ab ? -1 : 1; })[0];
    return r || null;
  }
  function vText(v) { return v.vertrag === 'aufwand' ? 'Nach Aufwand (' + eur(satz(v)) + '/Std.)' : v.vertrag === 'projekt' ? 'Nur Einzelleistungen' + (v.projekt_name ? ': ' + v.projekt_name : '') : 'Monatspaket ' + v.paket_std + ' Std. (' + eur(monatspreis(v)) + '/Monat)'; }
  function monatspreis(k) { return k.monatspreis != null ? +k.monatspreis : (k.paket_std === 10 ? 420 : k.paket_std === 20 ? 800 : k.paket_std * 42); }
  function satz(k) { return k.stundensatz != null ? +k.stundensatz : 45; }
  function r2(n) { return Math.round(n * 100) / 100; }
  // Voraussichtliche Abrechnung (netto) für Monat "off"
  function abrechnung(k0, off) {
    var k = V(k0, off), v = k.vertrag || 'monat', ko = konto(k0, off), zeilen = [];
    if (v === 'monat') {
      zeilen.push(['Monatspaket ' + k.paket_std + ' Std.', monatspreis(k)]);
      var ueber = Math.max(0, ko.used - ko.pak - ko.carry);
      if (ueber) { var ps = monatspreis(k) / (k.paket_std || 1); zeilen.push(['Zusatzstunden ' + hh(ueber) + ' à ' + eur(r2(ps)), r2(ueber / 60 * ps)]); }
    } else if (v === 'aufwand') {
      if (ko.used) zeilen.push([hh(ko.used) + ' à ' + eur(satz(k)), r2(ko.used / 60 * satz(k))]);
    } else if (ko.used) {
      zeilen.push(['Weitere Arbeiten nach Aufwand: ' + hh(ko.used) + ' à ' + eur(satz(k)), r2(ko.used / 60 * satz(k))]);
    }
    S.items.filter(function (i) { return i.client_id === k.id && i.festpreis && i.fp_betrag != null && i.status === 'ok' && inMonth(ymd(new Date(i.updated_at)), off); })
      .forEach(function (i) { zeilen.push([(i.fp_leistung || 'Festpreis') + ' (Festpreis)', +i.fp_betrag]); });
    var offen = S.items.filter(function (i) { return i.client_id === k.id && i.festpreis && i.status !== 'ok'; });
    var netto = r2(zeilen.reduce(function (a, z) { return a + z[1]; }, 0));
    return { zeilen: zeilen, netto: netto, mwst: r2(netto * 0.19), brutto: r2(netto * 1.19), offen: offen };
  }
  function abrHtml(k, off) {
    var a = abrechnung(k, off);
    var h = '<div class="card"><div class="sech">Voraussichtliche Rechnung · ' + esc(monthName(off)) + '</div>';
    if (!a.zeilen.length) h += '<p class="m">Für diesen Monat fällt bisher nichts an.</p>';
    else h += '<table class="tbl">' + a.zeilen.map(function (z) { return '<tr><td>' + esc(z[0]) + '</td><td>' + eur(z[1]) + '</td></tr>'; }).join('') +
      '<tr><td>Summe netto</td><td>' + eur(a.netto) + '</td></tr><tr><td>zzgl. 19 % MwSt.</td><td>' + eur(a.mwst) + '</td></tr>' +
      '<tr><td><b>Gesamt</b></td><td><b>' + eur(a.brutto) + '</b></td></tr></table>';
    if (a.offen.length) h += '<p class="m">Noch in Arbeit (wird bei Abschluss berechnet): ' + a.offen.map(function (i) { return esc(i.fp_leistung || i.titel) + (i.fp_betrag != null ? ' – ' + eur(i.fp_betrag) : ''); }).join(', ') + '</p>';
    return h + '<p class="m small">Unverbindliche Übersicht. Maßgeblich ist die Rechnung von ClearDesk.</p></div>';
  }
  // Stundenkonto eines Kunden für Monat "off" (0 = aktuell, -1 = Vormonat ...)
  function konto(k0, off) {
    var k = V(k0, off), kv = V(k0, off - 1);
    var z = S.zeiten.filter(function (x) { return x.client_id === k0.id; });
    var sum = function (o, fest) { return z.filter(function (x) { return inMonth(x.tag, o) && isFest(x.item_id) === fest; }).reduce(function (a, x) { return a + x.minuten; }, 0); };
    var pak = (k.vertrag || 'monat') === 'monat' ? (k.paket_std || 0) * 60 : 0, carry = 0;
    // Übertrag: ungenutzte Paketstunden NUR aus dem direkten Vormonat (wenn dort auch ein Paket lief), höchstens ein Paket
    if (pak && (kv.vertrag || 'monat') === 'monat' && new Date(k0.created_at) < mStart(off)) carry = Math.max(0, Math.min(pak, (kv.paket_std || 0) * 60 - sum(off - 1, false)));
    return { pak: pak, carry: carry, used: sum(off, false), fest: sum(off, true),
      eintraege: z.filter(function (x) { return inMonth(x.tag, off); }) };
  }

  if (!window.supabase || !CFG.url || CFG.url === 'EINTRAGEN') {
    $app.innerHTML = '<div class="banner">' + (window.supabase ? 'Die App ist noch nicht eingerichtet.' : esc(OFFLINE)) + '</div>';
    return;
  }

  // App-Installation anbieten
  var instEvt = null;
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  function instWeg() { try { return localStorage.getItem('cd-inst-weg') === '1'; } catch (e) { return false; } }
  function instHtml() {
    if (standalone || instWeg()) return '';
    if (instEvt) return '<div class="inst"><span><b>ClearDesk als App installieren</b><br><span class="m small">Eigenes Symbol auf Handy oder PC, ohne Browserleiste.</span></span><span class="row"><button class="btn" data-inst="1">Installieren</button><button class="btn2" data-inst="0" aria-label="Hinweis schließen">✕</button></span></div>';
    if (isIOS) return '<div class="inst"><span><b>Als App auf den Home-Bildschirm</b><br><span class="m small">In Safari unten auf <b>Teilen</b> ⬆ tippen, dann <b>„Zum Home-Bildschirm“</b>.</span></span><button class="btn2" data-inst="0" aria-label="Hinweis schließen">✕</button></div>';
    return '';
  }
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); instEvt = e; if (S && S.authed) render(); });
  window.addEventListener('appinstalled', function () { instEvt = null; standalone = true; render(); });
  document.addEventListener('click', async function (e) {
    var b = e.target.closest('[data-inst]'); if (!b) return;
    if (b.dataset.inst === '1' && instEvt) { instEvt.prompt(); try { await instEvt.userChoice; } catch (x) {} instEvt = null; }
    else { try { localStorage.setItem('cd-inst-weg', '1'); } catch (x) {} }
    render();
  });

  var sb = window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  var S = { user: null, me: null, tab: 'senden', items: [], zeiten: [], kunden: [], filter: 'offen', note: '', banner: '', off: 0 };

  function fail(e) {
    console.error(e);
    var msg = (e && e.message) || '';
    if (/fetch|network|Failed|503|502|504|paused/i.test(msg) || !navigator.onLine) S.banner = OFFLINE;
    else S.banner = 'Das hat nicht geklappt: ' + msg;
    render();
  }

  // ---------- Daten ----------
  async function load() {
    S.banner = '';
    try {
      var p = await sb.from('profiles').select('*').eq('id', S.user.id).single();
      if (p.error) throw p.error;
      S.me = p.data;
      if (!S.me.is_admin && S.me.aktiv === false) {
        S.me = null; await sb.auth.signOut();
        $app.innerHTML = '<div class="login card"><h2>Zugang gesperrt</h2><p class="m">Ihr Zugang zum ClearDesk-Kundenbereich ist derzeit nicht aktiv. Bei Fragen: ' + esc(MAIL) + '</p></div>';
        S.locked = true; return;
      }
      var it = await sb.from('items').select('*').order('created_at', { ascending: false }).limit(300);
      if (it.error) throw it.error;
      S.items = it.data;
      var z = await sb.from('zeiten').select('*').gte('tag', ymd(mStart(-12))).order('tag');
      if (z.error) throw z.error;
      S.zeiten = z.data;
      var vv = await sb.from('vertraege').select('*').order('ab');
      S.vertraege = vv.error ? [] : vv.data;
      if (S.me.is_admin) {
        var k = await sb.from('profiles').select('*').order('firma');
        if (k.error) throw k.error;
        S.kunden = k.data;
        if (S.tab === 'senden') S.tab = 'eingang';
      }
    } catch (e) { return fail(e); }
    render();
  }

  // ---------- Anmeldung ----------
  function viewLogin(mode) {
    $who.innerHTML = '';
    var reset = mode === 'reset';
    $app.innerHTML = '<div style="max-width:420px;margin:0 auto">' + instHtml() + '</div>' +
      '<div class="login card"><h2>' + (reset ? 'Passwort zurücksetzen' : 'Anmelden') + '</h2>' +
      '<p class="m">' + (reset ? 'Sie bekommen einen Link per E-Mail, mit dem Sie ein neues Passwort festlegen.' : 'Ihr Kundenbereich bei ClearDesk.') + '</p>' +
      '<label>E-Mail<input type="email" id="em" autocomplete="username" required></label>' +
      (reset ? '' : '<label>Passwort<input type="password" id="pw" autocomplete="current-password" required></label>') +
      '<button class="btn" id="go">' + (reset ? 'Link senden' : 'Anmelden') + '</button>' +
      '<p class="err" id="er" role="alert"></p>' +
      '<button class="btn2" id="sw">' + (reset ? 'Zurück zur Anmeldung' : 'Passwort vergessen?') + '</button>' +
      '<p class="m small">Noch kein Zugang? Den Zugang richtet ClearDesk für Sie ein: ' + esc(MAIL) + '</p></div>';
    document.getElementById('sw').onclick = function () { viewLogin(reset ? '' : 'reset'); };
    var go = document.getElementById('go');
    go.onclick = async function () {
      var em = document.getElementById('em').value.trim(), er = document.getElementById('er');
      if (!em) { er.textContent = 'Bitte E-Mail eingeben.'; return; }
      go.disabled = true; er.textContent = '';
      try {
        if (reset) {
          var r = await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + location.pathname });
          if (r.error) throw r.error;
          er.style.color = '#1f6a43'; er.textContent = 'Wenn die Adresse bei uns hinterlegt ist, ist der Link unterwegs.';
        } else {
          var pw = document.getElementById('pw').value;
          var r2 = await sb.auth.signInWithPassword({ email: em, password: pw });
          if (r2.error) throw r2.error;
        }
      } catch (e) {
        er.textContent = /Invalid login/i.test(e.message) ? 'E-Mail oder Passwort stimmt nicht.' : /rate limit/i.test(e.message) ? 'Gerade wurden zu viele E-Mails verschickt. Bitte in einer Stunde noch einmal versuchen oder ' + MAIL + ' schreiben.' : (/fetch|network/i.test(e.message) ? OFFLINE : e.message);
      }
      go.disabled = false;
    };
    [].forEach.call($app.querySelectorAll('input'), function (inp) { inp.onkeydown = function (e) { if (e.key === 'Enter') go.click(); }; });
  }

  function viewSetPassword() {
    $app.innerHTML =
      '<div class="login card"><h2>Passwort festlegen</h2>' +
      '<p class="m">Mindestens 10 Zeichen. Danach melden Sie sich immer mit E-Mail und diesem Passwort an.</p>' +
      '<label>Neues Passwort<input type="password" id="p1" autocomplete="new-password"></label>' +
      '<label>Wiederholen<input type="password" id="p2" autocomplete="new-password"></label>' +
      '<button class="btn" id="go">Speichern</button><p class="err" id="er" role="alert"></p></div>';
    document.getElementById('go').onclick = async function () {
      var a = document.getElementById('p1').value, b = document.getElementById('p2').value, er = document.getElementById('er');
      if (a.length < 10) { er.textContent = 'Bitte mindestens 10 Zeichen.'; return; }
      if (a !== b) { er.textContent = 'Die beiden Passwörter sind nicht gleich.'; return; }
      var r = await sb.auth.updateUser({ password: a });
      if (r.error) { er.textContent = r.error.message; return; }
      linkType = null; history.replaceState(null, '', location.pathname);
      S.note = 'Passwort gespeichert.'; load();
    };
  }

  // ---------- Ansicht ----------
  function render() {
    if (!S.user) { if (S.locked) { S.locked = false; return; } return viewLogin(); }
    if (linkType) return viewSetPassword();
    if (!S.me) { $app.innerHTML = S.banner ? '<div class="banner">' + esc(S.banner) + '</div>' : '<p class="m">Wird geladen …</p>'; return; }
    $who.innerHTML = esc(S.me.is_admin ? 'ClearDesk (Admin)' : (S.me.firma || S.me.email)) + '<br><button id="out">Abmelden</button>';
    document.getElementById('out').onclick = function () { sb.auth.signOut(); };
    var tabs = S.me.is_admin
      ? [['eingang', 'Eingang'], ['kunden', 'Kunden']]
      : [['senden', 'Senden'], ['vorgaenge', 'Vorgänge'], ['stunden', 'Stunden']];
    var h = instHtml() + (S.banner ? '<div class="banner" role="alert">' + esc(S.banner) + '</div>' : '') +
      (S.note ? '<div class="okm" role="status" style="margin-bottom:12px">' + esc(S.note) + '</div>' : '') +
      '<div class="tabs" role="tablist">' + tabs.map(function (t) {
        var badge = (t[0] === 'vorgaenge' && S.items.some(function (i) { return i.status === 'frage'; })) ||
                    (t[0] === 'eingang' && S.items.some(function (i) { return i.status === 'neu'; })) ? ' ●' : '';
        return '<button role="tab" data-tab="' + t[0] + '" aria-selected="' + (S.tab === t[0]) + '">' + t[1] + badge + '</button>';
      }).join('') + '</div><div id="pane"></div>';
    $app.innerHTML = h;
    var pane = document.getElementById('pane');
    ({ senden: paneSenden, vorgaenge: paneVorgaenge, stunden: paneStunden, eingang: paneEingang, kunden: paneKunden })[S.tab](pane);
  }

  $app.addEventListener('click', function (e) {
    var t = e.target.closest('[data-tab]');
    if (t) { S.tab = t.dataset.tab; S.note = ''; S.off = 0; render(); }
  });

  // --- Kunde: Senden
  function paneSenden(p) {
    p.innerHTML =
      '<p class="m" style="margin:0 0 10px">Was möchten Sie schicken?</p>' +
      '<div class="card box-a"><div class="boxh"><span class="ico">✍</span><div><b>Aufgabe an ClearDesk</b><div class="m small">Sie beschreiben, was erledigt werden soll.</div></div></div>' +
      '<label>Was soll erledigt werden?<textarea id="ta" maxlength="2000" placeholder="z. B. Bitte Mahnung an Kunde Müller schreiben, Rechnung 2026-041"></textarea></label>' +
      '<button class="btn" id="sa">Aufgabe senden</button></div>' +
      '<div class="or">oder</div>' +
      '<div class="card box-d"><div class="boxh"><span class="ico">📄</span><div><b>Dokument schicken</b><div class="m small">Beleg, Rechnung, Brief oder Vertrag per E-Mail.</div></div></div>' +
      '<p class="m">Dokumente werden aus Datenschutzgründen nicht in der App gespeichert. Sie tragen das Dokument hier ein und schicken es dann per E-Mail – Ihr E-Mail-Programm öffnet sich mit dem richtigen Betreff.</p>' +
      '<label>Art<select id="dk">' + ARTEN_DOK.map(function (k) { return '<option>' + esc(k) + '</option>'; }).join('') + '</select></label>' +
      '<label>Kurze Beschreibung<input type="text" id="dt" maxlength="300" placeholder="z. B. Rechnung Druckerei Dezember"></label>' +
      '<button class="btn" id="sd">Weiter zur E-Mail</button></div>';
    document.getElementById('sa').onclick = async function () {
      var v = document.getElementById('ta').value.trim();
      if (!v) { document.getElementById('ta').focus(); return; }
      this.disabled = true;
      var r = await sb.from('items').insert({ client_id: S.user.id, art: 'Aufgabe', titel: v }).select().single();
      if (r.error) { this.disabled = false; return fail(r.error); }
      S.note = 'Aufgabe gesendet – ClearDesk hat sie erhalten.'; load();
    };
    document.getElementById('sd').onclick = async function () {
      var art = document.getElementById('dk').value, t = document.getElementById('dt').value.trim();
      if (!t) { document.getElementById('dt').focus(); return; }
      this.disabled = true;
      var r = await sb.from('items').insert({ client_id: S.user.id, art: art, titel: t }).select().single();
      if (r.error) { this.disabled = false; return fail(r.error); }
      var subj = '[ClearDesk #' + r.data.id + '] ' + art + ': ' + t;
      var body = 'Hallo ClearDesk,\n\nanbei: ' + t + '\n\n(Bitte Datei oder Foto anhängen.)\n';
      S.note = 'Eingetragen als Vorgang #' + r.data.id + '. Bitte die Datei in der E-Mail anhängen und senden.';
      location.href = 'mailto:' + MAIL + '?subject=' + encodeURIComponent(subj) + '&body=' + encodeURIComponent(body);
      load();
    };
  }

  function itemCard(i, admin) {
    var kunde = admin ? (S.kunden.find(function (k) { return k.id === i.client_id; }) || {}) : null;
    var mins = S.zeiten.filter(function (z) { return z.item_id === i.id && inMonth(z.tag, 0); }).reduce(function (a, z) { return a + z.minuten; }, 0);
    var h = '<div class="card vg vg-' + i.status + (admin && i.status === 'neu' ? ' isnew' : '') + '">' +
      '<div class="row sp"><span class="st s-' + i.status + '">' + LBL[i.status] + '</span><span class="m small">#' + i.id + ' · ' + dt(i.created_at) + '</span></div>' +
      (admin ? '<div><b>' + esc(kunde.firma || kunde.email || '?') + '</b></div>' : '') +
      '<div class="vg-t">' + esc(i.titel) + '</div>' +
      '<div class="row"><span class="kind">' + esc(i.art) + '</span>' + (i.festpreis ? '<span class="kind" style="background:#f4ead6;color:#6b4f12">Festpreis: ' + esc(fpText(i)) + '</span>' : '') + '</div>' +
      (i.antwort || i.kunde_notiz ? '<div class="chat">' +
        (i.antwort ? '<div class="bub cd"><span class="small">ClearDesk</span>' + esc(i.antwort) + '</div>' : '') +
        (i.kunde_notiz ? '<div class="bub ku"><span class="small">' + (admin ? 'Kunde' : 'Sie') + '</span>' + esc(i.kunde_notiz) + '</div>' : '') + '</div>' : '') +
      (admin && mins ? '<div class="m">Diesen Monat gebucht: <b>' + hh(mins) + '</b> – ' + (i.festpreis ? 'Festpreis, nicht aufs Paket' : (function () { var kd = V(S.kunden.find(function (x) { return x.id === i.client_id; }) || {}, 0); return (kd.vertrag || 'monat') === 'monat' ? 'zählt aufs Monatspaket' : 'nach Aufwand (kein Paket)'; })()) + '</div>' +
        '<div class="act">' + S.zeiten.filter(function (z) { return z.item_id === i.id && inMonth(z.tag, 0); }).map(function (z) {
          return '<button class="btn2" data-dz="' + z.id + '" title="Diese Zeit löschen">' + new Date(z.tag + 'T12:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' · ' + hh(z.minuten) + ' ✕</button>';
        }).join('') + '</div>' : '');
    if (!admin && i.status === 'frage') {
      h += '<label>Ihre Antwort<textarea data-r="' + i.id + '" maxlength="2000"></textarea></label><button class="btn" data-ans="' + i.id + '">Antwort senden</button>';
    }
    if (admin && i.status !== 'ok') {
      h += '<textarea data-t="' + i.id + '" maxlength="2000" placeholder="Text an den Kunden (für Rückfrage oder Erledigt)"></textarea>' +
        '<div class="act">' +
        (i.status !== 'arb' ? '<button class="btn2" data-a="arb" data-id="' + i.id + '">In Arbeit</button>' : '') +
        '<button class="btn2" data-a="frage" data-id="' + i.id + '">Rückfrage senden</button>' +
        '<button class="btn2" data-a="15" data-id="' + i.id + '">+15 Min.</button>' +
        '<button class="btn2" data-a="60" data-id="' + i.id + '">+1 Std.</button>' +
        '<button class="btn" data-a="ok" data-id="' + i.id + '">Erledigt</button>' +
        '</div>' +
        '<details' + (i.festpreis ? '' : '') + '><summary class="m" style="cursor:pointer">' + (i.festpreis ? 'Festpreis ändern / zurück aufs Paket' : 'Als Festpreis-Leistung abrechnen (nicht aufs Paket)') + '</summary>' +
        '<div class="row" style="margin-top:8px"><label style="flex:2">Leistung<select data-fpl="' + i.id + '">' + LEISTUNGEN.map(function (l) {
          return '<option data-p="' + l[1] + '"' + (i.fp_leistung === l[0] ? ' selected' : '') + '>' + esc(l[0]) + '</option>'; }).join('') + '</select></label>' +
        '<label style="flex:1">Preis netto (€)<input type="number" min="0" step="0.01" data-fpb="' + i.id + '" value="' + (i.fp_betrag != null && i.festpreis ? i.fp_betrag : LEISTUNGEN[0][1]) + '"></label></div>' +
        '<div class="act"><button class="btn" data-a="fp" data-id="' + i.id + '">Festpreis speichern</button>' +
        (i.festpreis ? '<button class="btn2" data-a="fpoff" data-id="' + i.id + '">Doch aufs Paket</button>' : '') + '</div></details>';
    }
    if (admin && i.status === 'ok') {
      h += '<div class="act"><button class="btn2" data-a="15" data-id="' + i.id + '">+15 Min.</button><button class="btn2" data-a="arb" data-id="' + i.id + '">Wieder öffnen</button></div>';
    }
    return h + '</div>';
  }

  // --- Kunde: Vorgänge
  function paneVorgaenge(p) {
    var frage = S.items.filter(function (i) { return i.status === 'frage'; });
    var lauf = S.items.filter(function (i) { return i.status === 'neu' || i.status === 'arb'; });
    var fertig = S.items.filter(function (i) { return i.status === 'ok'; });
    var card = function (i) { return itemCard(i, false); };
    p.innerHTML = !S.items.length ? '<p class="m">Noch keine Vorgänge. Unter „Senden“ schicken Sie die erste Aufgabe.</p>' :
      (frage.length ? '<div class="sech" style="background:#1f4f82">Ihre Antwort wird benötigt (' + frage.length + ')</div>' + frage.map(card).join('') : '') +
      '<div class="sech sech-lauf">In Bearbeitung (' + lauf.length + ')</div>' + (lauf.length ? lauf.map(card).join('') : '<p class="m">Nichts offen.</p>') +
      (fertig.length ? '<details class="card erl"><summary style="cursor:pointer"><b>Erledigt (' + fertig.length + ')</b> <span class="m">– antippen zum Anzeigen</span></summary><div style="margin-top:10px">' + fertig.map(card).join('') + '</div></details>' : '');
    p.onclick = async function (e) {
      var b = e.target.closest('[data-ans]'); if (!b) return;
      var id = +b.dataset.ans, t = p.querySelector('[data-r="' + id + '"]').value.trim();
      if (!t) return;
      b.disabled = true;
      var r = await sb.rpc('kunde_antwortet', { p_item: id, p_text: t });
      if (r.error) { b.disabled = false; return fail(r.error); }
      S.note = 'Antwort gesendet.'; load();
    };
  }

  // --- Kunde: Stunden
  function paneStunden(p) {
    var off = S.off, k = konto(S.me, off), art = S.me.vertrag || 'monat';
    var rows = k.eintraege.map(function (z) {
      var i = S.items.find(function (x) { return x.id === z.item_id; }) || { titel: '' };
      var t = i.titel.length > 40 ? i.titel.slice(0, 40) + '…' : i.titel;
      return '<tr><td>' + new Date(z.tag + 'T12:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' · ' + esc(t) +
        (i.festpreis ? ' <span class="m">(Festpreis: ' + esc(i.fp_leistung || '') + ')</span>' : ' <span class="m">(' + ({ monat: 'aus dem Paket', aufwand: 'nach Aufwand', projekt: 'nach Aufwand' })[V(S.me, off).vertrag || 'monat'] + ')</span>') + '</td><td>' + hh(z.minuten) + '</td></tr>';
    }).join('');
    var nav = '<div class="row sp"><button class="btn2" data-m="-1" aria-label="Vormonat">‹</button><b>' + esc(monthName(off)) + '</b>' +
      '<button class="btn2" data-m="1" aria-label="Nächster Monat"' + (off >= 0 ? ' disabled' : '') + '>›</button></div>';
    var vm = V(S.me, off), art = vm.vertrag || 'monat', top, tb = function (rs) { return '<table class="tbl">' + rs.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td></tr>'; }).join('') + '</table>'; };
    var nx = off === 0 ? kuenftig(S.me) : null;
    var hinweis = nx ? '<div class="msg">Ab ' + esc(new Date(nx.ab + 'T12:00').toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })) + ' gilt: ' + esc(vText(nx)) + '</div>' : '';
    if (art === 'monat') {
      var ges = k.pak + k.carry, ausPaket = Math.min(k.used, ges), zus = Math.max(0, k.used - ges);
      var rs = [['Paket ' + vm.paket_std + ' Std.' + (k.carry ? ' + ' + hh(k.carry) + ' Übertrag aus ' + esc(mStart(off - 1).toLocaleDateString('de-DE', { month: 'long' })) : ''), '<b>' + hh(ges) + '</b> verfügbar'],
        ['Davon genutzt (aus dem Paket)', hh(ausPaket)], ['Noch frei im Paket', hh(Math.max(0, ges - k.used))]];
      if (zus) rs.push(['Zusatzstunden über dem Paket (werden extra berechnet)', '<b>' + hh(zus) + '</b>']);
      if (k.fest) rs.push(['Stunden für Festpreis-Aufträge (separat, nicht aus dem Paket)', hh(k.fest)]);
      top = '<div class="sech">Monatspaket ' + vm.paket_std + ' Stunden</div>' +
        '<div class="big">' + hh(ausPaket) + ' <span class="m" style="font-size:16px">von ' + hh(ges) + ' aus dem Paket</span></div>' +
        '<div class="meter"><i style="width:' + Math.min(100, ges ? ausPaket / ges * 100 : 0) + '%"></i></div>' + tb(rs) +
        '<div class="m small">Nicht genutzte Paketstunden können einmalig in den Folgemonat übertragen werden.</div>';
    } else if (art === 'aufwand') {
      var ra = [['Stunden nach Aufwand (je ' + eur(satz(vm)) + ')', '<b>' + hh(k.used) + '</b>']];
      if (k.fest) ra.push(['Stunden für Festpreis-Aufträge (separat)', hh(k.fest)]);
      top = '<div class="sech">Abrechnung nach Aufwand</div>' + tb(ra);
    } else {
      var rp = [['Stunden für Festpreis-Leistungen (im Festpreis enthalten)', hh(k.fest)]];
      if (k.used) rp.push(['Weitere Arbeiten außerhalb der Festpreise (nach Aufwand, je ' + eur(satz(vm)) + ')', '<b>' + hh(k.used) + '</b>']);
      top = '<div class="sech">Kein Monatspaket – Einzelleistungen</div><div class="m">Festpreis-Leistungen werden zum vereinbarten Preis berechnet, egal wie lange sie dauern.</div>' + tb(rp);
    }
    top += hinweis;
    p.innerHTML = '<div class="card">' + nav + top + '</div>' + abrHtml(S.me, off) +
      '<div class="card"><div class="sech">Stundennachweis</div>' + (rows ? '<table class="tbl">' + rows + '</table>' : '<p class="m">Keine Zeiten in diesem Monat.</p>') + '</div>';
    p.onclick = function (e) { var m = e.target.closest('[data-m]'); if (!m || m.disabled) return; S.off = Math.min(0, Math.max(-12, S.off + +m.dataset.m)); render(); };
  }

  // --- Admin: Eingang
  function paneEingang(p) {
    var kunden = S.kunden.filter(function (k) { return !k.is_admin; });
    var list = S.items.filter(function (i) {
      if (S.filter === 'offen') return i.status !== 'ok';
      if (S.filter === 'alle') return true;
      return i.client_id === S.filter;
    }).sort(function (a, b) { return (a.status === 'neu' ? 0 : 1) - (b.status === 'neu' ? 0 : 1); });
    p.innerHTML = '<div class="filt">' + [['offen', 'Offen'], ['alle', 'Alle']].concat(kunden.map(function (k) { return [k.id, k.firma || k.email]; }))
      .map(function (f) { return '<button data-f="' + esc(f[0]) + '" aria-pressed="' + (S.filter === f[0]) + '">' + esc(f[1]) + '</button>'; }).join('') + '</div>' +
      (list.length ? list.map(function (i) { return itemCard(i, true); }).join('') : '<p class="m">Keine Vorgänge.</p>');
    p.onchange = function (e) {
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
        r = await sb.from('items').update({ festpreis: true, fp_leistung: p.querySelector('[data-fpl="' + id + '"]').value, fp_betrag: isNaN(bet) ? null : bet, updated_at: new Date().toISOString() }).eq('id', id);
      } else if (a === 'fpoff') {
        r = await sb.from('items').update({ festpreis: false, fp_leistung: '', fp_betrag: null, updated_at: new Date().toISOString() }).eq('id', id);
      } else if (a === '15' || a === '60') {
        r = await sb.from('zeiten').insert({ item_id: id, client_id: i.client_id, minuten: +a });
        if (!r.error && i.status === 'neu') r = await sb.from('items').update({ status: 'arb', updated_at: new Date().toISOString() }).eq('id', id);
      } else {
        var upd = { status: a, updated_at: new Date().toISOString() };
        if (a === 'frage') { if (!txt) { b.disabled = false; p.querySelector('[data-t="' + id + '"]').focus(); return; } upd.antwort = txt; }
        if (a === 'ok') upd.antwort = txt || 'Erledigt.';
        r = await sb.from('items').update(upd).eq('id', id);
      }
      if (r.error) { b.disabled = false; return fail(r.error); }
      S.note = ''; load();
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
      '<div class="sech">Laufender Vertrag</div>' +
      '<label><select id="nv">' + [['m10', 'Monatspaket 10 Std. – 360 €/Monat'], ['m20', 'Monatspaket 20 Std. – 680 €/Monat'], ['mx', 'Monatspaket mit eigener Stundenzahl'], ['aufwand', 'Nach Aufwand – 38 €/Std.'], ['projekt', 'Kein laufender Vertrag, nur Einzelleistungen']]
        .map(function (o) { return '<option value="' + o[0] + '">' + o[1] + '</option>'; }).join('') + '</select></label>' +
      '<div class="row hidden" id="nmx"><label style="flex:1">Stunden/Monat<input type="number" id="np" min="1" max="200" value="15"></label><label style="flex:1">Preis €/Monat netto<input type="number" id="npr" min="0" step="0.01" value="630"></label></div>' +
      '<div class="sech">Festpreis-Leistungen dazubuchen</div>' +
      '<p class="m">Optional. Jede angehakte Leistung wird beim Kunden als Vorgang mit Festpreis angelegt.</p>' +
      LEISTUNGEN.filter(function (l) { return l[1]; }).map(function (l, n) {
        return '<div class="row" style="align-items:center"><label style="flex:2;flex-direction:row;display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" data-nl="' + n + '" style="width:22px;height:22px;flex:none">' + esc(l[0]) + '</label>' +
          '<label style="flex:1"><input type="number" min="0" step="0.01" data-nlp="' + n + '" value="' + l[1] + '" aria-label="Preis ' + esc(l[0]) + '"></label></div>'; }).join('') +
      '<button class="btn" id="ninv">Einladung senden</button><p class="err" id="nerr" role="alert"></p></div></details>' +
      (function () {
        var ks = S.kunden.filter(function (k) { return !k.is_admin; });
        if (!ks.length) return '<h2 style="margin:18px 0 10px">Aktuelle Kunden</h2><p class="m">Noch keine Kunden.</p>';
        var VT = { monat: 'Monatspaket', aufwand: 'Nach Aufwand', projekt: 'Einzelauftrag' };
        ks.sort(function (a, b) { return (b.aktiv - a.aktiv) || String(a.firma).localeCompare(String(b.firma), 'de'); });
        return '<h2 style="margin:18px 0 10px">Aktuelle Kunden (' + ks.filter(function (k) { return k.aktiv; }).length + ')</h2>' + ks.map(function (k) {
          var kv0 = V(k, 0), v = kv0.vertrag || 'monat', ko = konto(k, 0), nx = kuenftig(k);
          var mine = S.items.filter(function (i) { return i.client_id === k.id; });
          var offen = mine.filter(function (i) { return i.status !== 'ok'; }).length;
          var fps = mine.filter(function (i) { return i.festpreis; });
          var vtxt = vText(kv0) + (nx ? ' → ab ' + new Date(nx.ab + 'T12:00').toLocaleDateString('de-DE', { month: 'short', year: 'numeric' }) + ': ' + vText(nx) : '');
          var monate = [0, -1, -2].map(function (o) { var x = konto(k, o);
            return '<tr><td style="white-space:nowrap">' + esc(mStart(o).toLocaleDateString('de-DE', { month: 'short', year: 'numeric' })) + '</td><td>' + hh(x.used) + (v === 'monat' ? ' von ' + hh(x.pak + x.carry) : '') + (x.fest ? ' · Festpreis ' + hh(x.fest) : '') + '</td></tr>'; }).join('');
          var fpRows = fps.length ? fps.map(function (i) {
            return '<tr><td>' + dt(i.created_at) + ' · ' + esc(i.fp_leistung || i.titel) + ' <span class="st s-' + i.status + '">' + LBL[i.status] + '</span></td><td>' + (i.fp_betrag != null ? eur(i.fp_betrag) : '–') + '</td></tr>'; }).join('') +
            '<tr><td><b>Summe Festpreise</b> (netto)</td><td><b>' + eur(fps.reduce(function (a, i) { return a + (+i.fp_betrag || 0); }, 0)) + '</b></td></tr>' : '';
          return '<details class="card kc" data-k="' + k.id + '"' + (S.openK === k.id ? ' open' : '') + '><summary style="cursor:pointer;list-style:none">' +
            '<div class="row sp"><h3>' + esc(k.firma || '(Firma fehlt)') + '</h3><span class="m">▾</span></div>' +
            '<div class="row"><span class="kind">' + esc(vtxt) + '</span>' + (k.aktiv ? '' : '<span class="st s-frage">gesperrt</span>') +
            '<span class="m">' + hh(ko.used) + (v === 'monat' ? ' / ' + hh(ko.pak + ko.carry) : '') + ' · ' + offen + ' offen</span></div></summary>' +
            '<div style="display:grid;gap:10px;margin-top:10px">' +
            '<div class="m">' + esc(k.email) + ' · Kunde seit ' + dt(k.created_at) + '</div>' +
            '<div class="m">' + mine.length + ' Vorgänge, davon ' + offen + ' offen</div>' +
            '<div><div class="sech">Stunden</div><table class="tbl">' + monate + '</table></div>' +
            '<div><div class="sech">Gebuchte Festpreis-Leistungen</div>' + (fpRows ? '<table class="tbl">' + fpRows + '</table>' : '<p class="m">Keine.</p>') + '</div>' +
            abrHtml(k, 0).replace('<div class="card">', '<div>') +
            '<button class="btn2" data-show="' + k.id + '">Vorgänge dieses Kunden ansehen</button>' +
            '<details><summary class="m" style="cursor:pointer">Vertrag und Zugang ändern</summary><div style="display:grid;gap:10px;margin-top:10px">' +
            '<div class="sech">Vertrag ändern</div>' +
            '<label>Neuer Vertrag<select data-vp>' + [['m10', 'Monatspaket 10 Std. – 360 €/Monat'], ['m20', 'Monatspaket 20 Std. – 680 €/Monat'], ['mx', 'Monatspaket mit eigener Stundenzahl'], ['aufwand', 'Nach Aufwand'], ['projekt', 'Nur Einzelleistungen']]
              .map(function (o) { var sel = (o[0] === 'm10' && v === 'monat' && kv0.paket_std === 10) || (o[0] === 'm20' && v === 'monat' && kv0.paket_std === 20) || (o[0] === 'mx' && v === 'monat' && kv0.paket_std !== 10 && kv0.paket_std !== 20) || o[0] === v;
                return '<option value="' + o[0] + '"' + (sel ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
            '<div class="row" data-vx="mx"><label style="flex:1">Stunden/Monat<input type="number" min="1" max="200" data-vh value="' + kv0.paket_std + '"></label><label style="flex:1">Preis €/Monat netto<input type="number" min="0" step="0.01" data-vm value="' + monatspreis(kv0) + '"></label></div>' +
            '<label data-vx="aufwand">Stundensatz € netto<input type="number" min="0" step="0.01" data-vs value="' + satz(kv0) + '"></label>' +
            '<label data-vx="projekt">Bezeichnung (optional)<input type="text" maxlength="120" data-vn value="' + esc(kv0.projekt_name || '') + '"></label>' +
            '<label>Gilt ab<select data-vab><option value="1">' + esc(monthName(1)) + ' (nächster Monat – normaler Wechsel)</option><option value="0">sofort, ab ' + esc(monthName(0)) + ' (nur zur Korrektur)</option></select></label>' +
            '<button class="btn" data-vsave="' + k.id + '">Vertrag speichern</button>' +
            '<div class="sech">Firma und Zugang</div>' +
            '<label>Firma<input type="text" data-fi="firma" value="' + esc(k.firma) + '"></label>' +
            '<div class="row">' +
            '<label style="flex:1">Zugang zur App<select data-fi="aktiv"><option value="true"' + (k.aktiv ? ' selected' : '') + '>aktiv</option><option value="false"' + (!k.aktiv ? ' selected' : '') + '>gesperrt</option></select></label></div>' +
            '<label class="hidden" data-abs-wrap style="display:flex;gap:8px;align-items:flex-start;color:var(--ink)"><input type="checkbox" data-abs style="width:22px;height:22px;margin-top:2px">' +
            '<span>Vertrag beendet – Auftragshistorie als PDF an ' + esc(k.email) + ' senden (Kopie an ClearDesk)</span></label>' +
            '<button class="btn" data-save="' + k.id + '">Firma und Zugang speichern</button><p class="err" data-kerr role="alert"></p>' +
            '<div class="sech" style="background:#7a1f16;border-left-color:#f3c7c1">Kunde löschen</div>' +
            '<p class="m">Zuerst wird die komplette Auftragshistorie (Vorgänge, Stunden, Festpreise) als PDF auf diesem Gerät gespeichert. Erst danach können Sie löschen. Gelöscht werden Zugang, Vorgänge, Zeiten und Verträge – endgültig. Für ein Vertragsende besser „gesperrt“ wählen.</p>' +
            '<button class="btn2" style="border-color:#a3261b;color:#a3261b" data-kdel="' + k.id + '">PDF sichern und Kunde löschen</button></div></details></div></details>';
        }).join('');
      })();
    var vxShow = function (sel) { var c = sel.closest('[data-k]'); [].forEach.call(c.querySelectorAll('[data-vx]'), function (el) { el.classList.toggle('hidden', el.dataset.vx !== sel.value); }); };
    [].forEach.call(p.querySelectorAll('[data-vp]'), vxShow);
    p.onchange = function (e) {
      if (e.target.matches('[data-vp]')) vxShow(e.target);
      if (e.target.id === 'nv') document.getElementById('nmx').classList.toggle('hidden', e.target.value !== 'mx');
      if (e.target.matches('[data-fi=aktiv]')) {
        var w = e.target.closest('[data-k]').querySelector('[data-abs-wrap]');
        w.classList.toggle('hidden', e.target.value !== 'false');
        if (e.target.value !== 'false') w.querySelector('[data-abs]').checked = false;
      }
    };
    p.onclick = async function (e) {
      var kd = e.target.closest('[data-kdel]');
      if (kd) {
        var kk = S.kunden.find(function (x) { return x.id === kd.dataset.kdel; }) || {};
        if (kd.dataset.sure !== '1') {
          kd.disabled = true; kd.textContent = 'PDF wird erstellt …';
          try { var pn = await sichereKunde(kk); }
          catch (x) { kd.disabled = false; kd.textContent = 'PDF sichern und Kunde löschen'; S.note = ''; return fail(new Error('PDF konnte nicht erstellt werden: ' + x.message + ' – nichts gelöscht.')); }
          kd.disabled = false; kd.dataset.sure = '1';
          kd.textContent = 'PDF „' + pn + '“ gespeichert. Jetzt „' + (kk.firma || kk.email) + '“ endgültig löschen?';
          kd.style.background = '#a3261b'; kd.style.color = '#fff'; return;
        }
        kd.disabled = true;
        var rk = await sb.rpc('kunde_loeschen', { kunde: kd.dataset.kdel });
        if (rk.error) { kd.disabled = false; return fail(rk.error); }
        S.openK = null; S.note = 'Kunde „' + (kk.firma || kk.email) + '“ wurde gelöscht.'; load(); return;
      }
      if (e.target.id === 'ninv') {
        var nb = e.target, nerr = document.getElementById('nerr'), em = document.getElementById('ne').value.trim();
        if (!em) { document.getElementById('ne').focus(); return; }
        nb.disabled = true; nerr.textContent = '';
        try {
          var nv = document.getElementById('nv').value;
          var cfg = nv === 'm10' ? { vertrag: 'monat', paket_std: 10, monatspreis: 360 } : nv === 'm20' ? { vertrag: 'monat', paket_std: 20, monatspreis: 680 } :
            nv === 'mx' ? { vertrag: 'monat', paket_std: +document.getElementById('np').value || 10, monatspreis: parseFloat(document.getElementById('npr').value) || null } :
            nv === 'aufwand' ? { vertrag: 'aufwand', paket_std: 10, stundensatz: 38 } : { vertrag: 'projekt', paket_std: 10 };
          var fl = LEISTUNGEN.filter(function (l) { return l[1]; }).map(function (l, n) {
            return document.querySelector('[data-nl="' + n + '"]').checked ? { name: l[0], preis: parseFloat(document.querySelector('[data-nlp="' + n + '"]').value) } : null; }).filter(Boolean);
          if (cfg.vertrag === 'projekt') cfg.projekt_name = fl.map(function (x) { return x.name; }).join(', ');
          var ri = await sb.functions.invoke('kunde-einladen', { body: { email: em, firma: document.getElementById('nf').value, vertrag: cfg.vertrag,
            paket_std: cfg.paket_std, projekt_name: cfg.projekt_name || '' } });
          var msg = ri.error ? ((ri.error.context && ri.error.context.json ? (await ri.error.context.json()).error : '') || ri.error.message) : (ri.data && ri.data.error);
          if (msg) throw new Error(msg);
        } catch (x) {
          nb.disabled = false;
          nerr.textContent = 'Fehler: ' + x.message;
          return;
        }
        // Preise und Festpreis-Leistungen nachtragen (als Admin erlaubt)
        var np = await sb.from('profiles').select('id').eq('email', em.toLowerCase()).single();
        if (!np.error && np.data) {
          var pu = {}; if (cfg.monatspreis != null) pu.monatspreis = cfg.monatspreis; if (cfg.stundensatz != null) pu.stundensatz = cfg.stundensatz;
          if (Object.keys(pu).length) await sb.from('profiles').update(pu).eq('id', np.data.id);
          if (fl.length) await sb.from('items').insert(fl.map(function (x) { return { client_id: np.data.id, art: 'Aufgabe', titel: x.name, festpreis: true, fp_leistung: x.name, fp_betrag: isNaN(x.preis) ? null : x.preis }; }));
        }
        S.openInv = false;
        S.note = 'Einladung an ' + em + ' gesendet' + (fl.length ? ', ' + fl.length + ' Festpreis-Leistung(en) angelegt' : '') + '.'; load(); return;
      }
      var kc = e.target.closest('summary') && e.target.closest('details.kc');
      if (kc && kc.id === 'invbox') S.openInv = !kc.open; else if (kc) S.openK = kc.open ? null : kc.dataset.k;
      var sh = e.target.closest('[data-show]');
      if (sh) { S.filter = sh.dataset.show; S.tab = 'eingang'; render(); window.scrollTo(0, 0); return; }
      var vb = e.target.closest('[data-vsave]');
      if (vb) {
        var vc = vb.closest('[data-k]'), vp = vc.querySelector('[data-vp]').value;
        var row = vp === 'm10' ? { vertrag: 'monat', paket_std: 10, monatspreis: 360 } : vp === 'm20' ? { vertrag: 'monat', paket_std: 20, monatspreis: 680 } :
          vp === 'mx' ? { vertrag: 'monat', paket_std: Math.max(1, parseInt(vc.querySelector('[data-vh]').value, 10) || 10), monatspreis: parseFloat(vc.querySelector('[data-vm]').value) || null } :
          vp === 'aufwand' ? { vertrag: 'aufwand', paket_std: 10, stundensatz: parseFloat(vc.querySelector('[data-vs]').value) || 45 } :
          { vertrag: 'projekt', paket_std: 10, projekt_name: vc.querySelector('[data-vn]').value.trim() };
        row.client_id = vb.dataset.vsave; row.ab = ymd(mStart(+vc.querySelector('[data-vab]').value));
        row.monatspreis = row.monatspreis == null ? null : row.monatspreis; row.stundensatz = row.stundensatz == null ? null : row.stundensatz; row.projekt_name = row.projekt_name || '';
        vb.disabled = true;
        var rv = await sb.from('vertraege').upsert(row, { onConflict: 'client_id,ab' });
        if (rv.error) { vb.disabled = false; return fail(rv.error); }
        S.note = 'Vertrag gespeichert, gilt ab ' + new Date(row.ab + 'T12:00').toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }) + '.'; load(); return;
      }
      var b = e.target.closest('[data-save]'); if (!b) return;
      var c = b.closest('[data-k]');
      var upd = { firma: c.querySelector('[data-fi=firma]').value.trim(), aktiv: c.querySelector('[data-fi=aktiv]').value === 'true' };
      var abs = c.querySelector('[data-abs]').checked, kerr = c.querySelector('[data-kerr]');
      b.disabled = true; kerr.textContent = '';
      if (abs) { upd.aktiv = true; b.textContent = 'PDF wird erstellt und gesendet …'; }
      var r = await sb.from('profiles').update(upd).eq('id', b.dataset.save);
      if (r.error) { b.disabled = false; return fail(r.error); }
      if (abs) {
        try {
          var ra = await sb.functions.invoke('abschluss', { body: { client_id: b.dataset.save } });
          var msg = ra.error ? ((ra.error.context && ra.error.context.json ? (await ra.error.context.json()).error : '') || ra.error.message) : (ra.data && ra.data.error);
          if (msg) throw new Error(msg);
        } catch (x) { b.disabled = false; b.textContent = 'Änderungen speichern'; kerr.textContent = 'Fehler: ' + x.message + ' – Zugang ist noch aktiv.'; return; }
        S.note = 'Auftragshistorie verschickt und Zugang gesperrt.'; S.openK = null; load(); return;
      }
      S.note = 'Gespeichert.'; load();
    };
  }

  // ---------- Auftragshistorie als PDF (im Browser, vor dem Löschen) ----------
  function ladePdfLib() {
    if (window.PDFLib) return Promise.resolve();
    return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = 'pdf-lib.min.js?v=1.17.1'; s.onload = ok; s.onerror = function () { no(new Error('PDF-Baustein konnte nicht geladen werden')); }; document.head.appendChild(s); });
  }
  async function historiePdf(k, items, zeiten) {
    await ladePdfLib();
    var L = window.PDFLib, rgb = L.rgb;
    var LB = { neu: 'Neu', arb: 'In Arbeit', frage: 'Rückfrage', ok: 'Erledigt' };
    var d = function (s) { return new Date(s).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' }); };
    var hs = function (m) { return (Math.round((m / 60) * 100) / 100).toLocaleString('de-DE') + ' Std.'; };
    var eu = function (n) { return n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €'; };
    var clean = function (s) { return String(s == null ? '' : s).replace(/[čć]/g, 'c').replace(/[ČĆ]/g, 'C').replace(/đ/g, 'dj').replace(/Đ/g, 'Dj')
      .replace(/[„“”]/g, '"').replace(/[‚‘’]/g, "'").replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\x20-\x7E -ÿ€šžŠŽ\n]/g, '?'); };
    var pdf = await L.PDFDocument.create();
    var f = await pdf.embedFont(L.StandardFonts.Helvetica), fb = await pdf.embedFont(L.StandardFonts.HelveticaBold);
    var green = rgb(0.137, 0.251, 0.235), gold = rgb(0.85, 0.737, 0.52), grey = rgb(0.36, 0.42, 0.4), ink = rgb(0.1, 0.14, 0.13);
    var page = pdf.addPage([595, 842]), y = 800, M = 50, W = 495;
    var newPage = function () { page = pdf.addPage([595, 842]); y = 800; };
    var wrap = function (t, font, size, width) { var out = [];
      clean(t).split('\n').forEach(function (para) { var line = '';
        para.split(' ').forEach(function (w) { var test = line ? line + ' ' + w : w;
          if (font.widthOfTextAtSize(test, size) > width && line) { out.push(line); line = w; } else line = test; });
        out.push(line); });
      return out; };
    var text = function (t, o) { o = o || {}; var size = o.size || 10, font = o.bold ? fb : f;
      wrap(t, font, size, W).forEach(function (l) { if (y < 60) newPage(); page.drawText(l, { x: M, y: y, size: size, font: font, color: o.color || ink }); y -= size + 4; }); };
    var band = function (t) { if (y < 100) newPage(); y -= 8;
      page.drawRectangle({ x: M, y: y - 6, width: W, height: 22, color: green });
      page.drawRectangle({ x: M, y: y - 6, width: 4, height: 22, color: gold });
      page.drawText(clean(t), { x: M + 12, y: y + 1, size: 11, font: fb, color: rgb(1, 1, 1) }); y -= 28; };
    var row = function (l, r, bold) { var font = bold ? fb : f, lines = wrap(l, font, 10, W - 110);
      if (y - lines.length * 14 < 60) newPage(); var top = y;
      lines.forEach(function (ln) { page.drawText(ln, { x: M + 4, y: y, size: 10, font: font, color: ink }); y -= 14; });
      var rw = font.widthOfTextAtSize(clean(r), 10);
      page.drawText(clean(r), { x: M + W - 4 - rw, y: top, size: 10, font: font, color: ink });
      page.drawLine({ start: { x: M, y: y + 9 }, end: { x: M + W, y: y + 9 }, thickness: 0.5, color: rgb(0.88, 0.86, 0.83) }); y -= 4; };
    page.drawRectangle({ x: 0, y: 772, width: 595, height: 70, color: green });
    page.drawText('Clear', { x: M, y: 798, size: 24, font: fb, color: rgb(1, 1, 1) });
    page.drawText('Desk', { x: M + fb.widthOfTextAtSize('Clear', 24), y: 798, size: 24, font: fb, color: gold });
    page.drawText('Auftragshistorie', { x: 400, y: 802, size: 14, font: fb, color: rgb(1, 1, 1) });
    y = 745;
    text(k.firma || k.email, { size: 14, bold: true });
    text(k.email + ' · Kunde seit ' + d(k.created_at) + ' · erstellt am ' + d(new Date().toISOString()), { color: grey });
    var kv = V(k, 0), vt = kv.vertrag === 'aufwand' ? 'Abrechnung nach Aufwand' : kv.vertrag === 'projekt' ? 'Einzelauftrag: ' + (kv.projekt_name || '-') : 'Monatspaket ' + kv.paket_std + ' Stunden';
    text('Vertrag: ' + vt, { color: grey });
    band('Vorgänge (' + items.length + ')');
    if (!items.length) text('Keine Vorgänge.', { color: grey });
    items.slice().sort(function (a, b) { return a.created_at.localeCompare(b.created_at); }).forEach(function (i) {
      var mins = zeiten.filter(function (z) { return z.item_id === i.id; }).reduce(function (a, z) { return a + z.minuten; }, 0);
      row(d(i.created_at) + ' · ' + i.art + ' · #' + i.id + '\n' + i.titel + (i.antwort ? '\nClearDesk: ' + i.antwort : '') + (i.kunde_notiz ? '\nKunde: ' + i.kunde_notiz : '') +
        (i.festpreis ? '\nFestpreis: ' + (i.fp_leistung || '') + (i.fp_betrag != null ? ' - ' + eu(+i.fp_betrag) : '') : ''),
        (LB[i.status] || i.status) + (mins ? ' · ' + hs(mins) : ''));
    });
    band('Stunden je Monat');
    var fest = {}; items.forEach(function (i) { if (i.festpreis) fest[i.id] = 1; });
    var bm = {}; zeiten.forEach(function (z) { var key = z.tag.slice(0, 7), e = bm[key] || (bm[key] = { p: 0, f: 0 }); if (fest[z.item_id]) e.f += z.minuten; else e.p += z.minuten; });
    var keys = Object.keys(bm).sort();
    if (!keys.length) text('Keine Zeiten gebucht.', { color: grey });
    keys.forEach(function (key) { var e = bm[key], p2 = key.split('-');
      row(new Date(+p2[0], +p2[1] - 1, 15).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }), hs(e.p) + (e.f ? ' (+ ' + hs(e.f) + ' Festpreis)' : '')); });
    band('Stundennachweis');
    if (!zeiten.length) text('Keine Einträge.', { color: grey });
    zeiten.slice().sort(function (a, b) { return a.tag.localeCompare(b.tag); }).forEach(function (z) {
      var i = items.find(function (x) { return x.id === z.item_id; });
      row(d(z.tag + 'T12:00:00') + ' · ' + (i ? i.titel.slice(0, 90) : '#' + z.item_id) + (fest[z.item_id] ? ' (Festpreis)' : ''), hs(z.minuten)); });
    var fps = items.filter(function (i) { return i.festpreis; });
    band('Festpreis-Leistungen');
    if (!fps.length) text('Keine.', { color: grey });
    fps.forEach(function (i) { row(d(i.created_at) + ' · ' + (i.fp_leistung || i.titel) + ' (' + (LB[i.status] || i.status) + ')', i.fp_betrag != null ? eu(+i.fp_betrag) + ' netto' : '-'); });
    if (fps.length) row('Summe Festpreise', eu(fps.reduce(function (a, i) { return a + (+i.fp_betrag || 0); }, 0)) + ' netto', true);
    y -= 10;
    text('Interne Sicherung vor dem Löschen des Kundenzugangs. Maßgeblich für Beträge sind die Rechnungen von ClearDesk.', { size: 9, color: grey });
    text('ClearDesk · www.cleardesk-service.de · ' + MAIL, { size: 9, color: grey });
    return await pdf.save();
  }
  async function sichereKunde(k) {
    var ri = await sb.from('items').select('*').eq('client_id', k.id);
    var rz = await sb.from('zeiten').select('*').eq('client_id', k.id);
    if (ri.error || rz.error) throw new Error((ri.error || rz.error).message);
    var bytes = await historiePdf(k, ri.data || [], rz.data || []);
    var name = 'ClearDesk_Auftragshistorie_' + String(k.firma || k.email || 'Kunde').replace(/[^A-Za-z0-9ÄÖÜäöüß]+/g, '_') + '_' + new Date().toISOString().slice(0, 10) + '.pdf';
    var url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    return name;
  }

  // ---------- Start ----------
  sb.auth.onAuthStateChange(function (ev, session) {
    S.authed = true;
    if (ev === 'PASSWORD_RECOVERY') linkType = 'recovery';
    var u = session ? session.user : null;
    var changed = (u && u.id) !== (S.user && S.user.id);
    S.user = u;
    if (!u) { S.me = null; S.items = []; S.zeiten = []; S.kunden = []; render(); return; }
    if (changed) setTimeout(load, 0); else render();
  });
  sb.auth.getSession().then(function (r) { if (!r.data.session) render(); }).catch(fail);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
