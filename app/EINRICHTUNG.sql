-- ClearDesk Kunden-App: Einrichtung der Datenbank (einmal im Supabase SQL Editor ausführen)
-- Gespeichert werden nur: Name/Firma, Paketgröße, Sprache, Vorgänge (Art, Kurzbeschreibung, Status,
-- Frist, Nachrichten) und gebuchte Zeiten. Keine Dokumente, keine Belege.

-- 1) Kundenprofile -------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text,
  firma       text not null default '',
  paket_std   integer not null default 10,
  is_admin    boolean not null default false,
  aktiv       boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Neues Konto -> automatisch ein Profil
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Bestehende Konten nachtragen
insert into public.profiles (id, email)
  select id, email from auth.users on conflict (id) do nothing;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false)
$$;

-- 2) Vorgänge -------------------------------------------------------------
create table if not exists public.items (
  id          bigint generated always as identity primary key,
  client_id   uuid not null references public.profiles(id) on delete cascade,
  art         text not null check (art in ('Aufgabe','Beleg / Quittung','Eingangsrechnung','Behördenpost','Vertrag','Sonstiges')),
  titel       text not null check (char_length(titel) between 1 and 2000),
  status      text not null default 'neu' check (status in ('neu','arb','frage','ok')),
  antwort     text not null default '',   -- Text von ClearDesk an den Kunden
  kunde_notiz text not null default '',   -- Antwort des Kunden auf eine Rückfrage
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists items_client_idx on public.items(client_id, created_at desc);

-- 3) Gebuchte Zeiten --------------------------------------------------------
create table if not exists public.zeiten (
  id         bigint generated always as identity primary key,
  item_id    bigint not null references public.items(id) on delete cascade,
  client_id  uuid not null references public.profiles(id) on delete cascade,
  minuten    integer not null check (minuten between 1 and 600),
  tag        date not null default current_date,
  created_at timestamptz not null default now()
);
create index if not exists zeiten_client_idx on public.zeiten(client_id, tag);

-- 4) Zugriffsregeln (Row Level Security) -----------------------------------
-- Ausdrückliche Freigabe für die App (nur angemeldete Nutzer, nie anonym).
-- Was jeder Einzelne sehen/ändern darf, regeln die Policies darunter.
revoke all on public.profiles, public.items, public.zeiten from anon;
grant select, update          on public.profiles to authenticated;
grant select, insert, update, delete on public.items  to authenticated;
grant select, insert, update, delete on public.zeiten to authenticated;
-- Für die Einladungs-Funktion (Server-Seite, umgeht RLS bewusst)
grant all on public.profiles, public.items, public.zeiten to service_role;

alter table public.profiles enable row level security;
alter table public.items    enable row level security;
alter table public.zeiten   enable row level security;

drop policy if exists "profil lesen" on public.profiles;
create policy "profil lesen" on public.profiles for select
  using (id = auth.uid() or public.is_admin());
drop policy if exists "profil admin" on public.profiles;
create policy "profil admin" on public.profiles for update
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "items lesen" on public.items;
create policy "items lesen" on public.items for select
  using (client_id = auth.uid() or public.is_admin());
drop policy if exists "items anlegen" on public.items;
create policy "items anlegen" on public.items for insert
  with check (
    public.is_admin() or (
      client_id = auth.uid() and status = 'neu' and antwort = '' and kunde_notiz = ''
      and exists (select 1 from public.profiles p where p.id = auth.uid() and p.aktiv)
    ));
drop policy if exists "items admin" on public.items;
create policy "items admin" on public.items for update
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "items admin loeschen" on public.items;
create policy "items admin loeschen" on public.items for delete using (public.is_admin());

drop policy if exists "zeiten lesen" on public.zeiten;
create policy "zeiten lesen" on public.zeiten for select
  using (client_id = auth.uid() or public.is_admin());
drop policy if exists "zeiten admin" on public.zeiten;
create policy "zeiten admin" on public.zeiten for all
  using (public.is_admin()) with check (public.is_admin());

-- Kunde darf auf eine Rückfrage antworten (nur dieses eine Feld, nur eigene Vorgänge)
create or replace function public.kunde_antwortet(p_item bigint, p_text text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if char_length(coalesce(p_text,'')) not between 1 and 2000 then
    raise exception 'Text fehlt oder ist zu lang';
  end if;
  update public.items
     set kunde_notiz = p_text, status = 'arb', updated_at = now()
   where id = p_item and client_id = auth.uid() and status = 'frage';
  if not found then raise exception 'Vorgang nicht gefunden'; end if;
end $$;
revoke all on function public.kunde_antwortet(bigint, text) from public, anon;
grant execute on function public.kunde_antwortet(bigint, text) to authenticated;

-- 5) Kleine Abfrage, die das Projekt wach hält (liest keine Kundendaten) ----
create or replace function public.ping()
returns text language sql stable as $$ select 'ok'::text $$;
grant execute on function public.ping() to anon, authenticated;

-- 6) Dich selbst zum Admin machen: E-Mail unten anpassen, dann diese Zeile ausführen
-- update public.profiles set is_admin = true, firma = 'ClearDesk' where email = 'DEINE-EMAIL@BEISPIEL.DE';

-- 7) Vertragsart je Kunde (Nachtrag 06.12.2026) ------------------------------
-- monat   = Monatspaket mit festen Stunden (paket_std)
-- aufwand = Abrechnung nach Aufwand, ohne Paket
-- projekt = Einzelauftrag/Festpreis (z. B. Gründungspaket), Name in projekt_name
alter table public.profiles add column if not exists vertrag text not null default 'monat';
alter table public.profiles add column if not exists projekt_name text not null default '';
alter table public.profiles drop constraint if exists profiles_vertrag_check;
alter table public.profiles add constraint profiles_vertrag_check check (vertrag in ('monat','aufwand','projekt'));

-- 8) Festpreis-Aufträge (Nachtrag 06.12.2026): Zeiten dazu zählen nicht aufs Monatspaket
alter table public.items add column if not exists festpreis boolean not null default false;

-- 9) Festpreis-Leistung und Betrag je Vorgang (Nachtrag 06.12.2026)
alter table public.items add column if not exists fp_leistung text not null default '';
alter table public.items add column if not exists fp_betrag numeric(10,2);

-- 10) Preise je Kunde (Nachtrag 06.12.2026), leer = Standard (10 Std. 360 €, 20 Std. 680 €, Stundensatz 38 €)
alter table public.profiles add column if not exists monatspreis numeric(10,2);
alter table public.profiles add column if not exists stundensatz numeric(10,2);

-- 11) Gesperrte Kunden sehen nichts mehr (Nachtrag 06.12.2026)
create or replace function public.ist_aktiv()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select aktiv from public.profiles where id = auth.uid()), false)
$$;
drop policy if exists "items lesen" on public.items;
create policy "items lesen" on public.items for select
  using ((client_id = auth.uid() and public.ist_aktiv()) or public.is_admin());
drop policy if exists "zeiten lesen" on public.zeiten;
create policy "zeiten lesen" on public.zeiten for select
  using ((client_id = auth.uid() and public.ist_aktiv()) or public.is_admin());

-- 12) Vertragsverlauf (Nachtrag 06.12.2026): jeder Vertrag gilt ab einem Monatsersten
create table if not exists public.vertraege (
  id           bigint generated always as identity primary key,
  client_id    uuid not null references public.profiles(id) on delete cascade,
  ab           date not null,
  vertrag      text not null check (vertrag in ('monat','aufwand','projekt')),
  paket_std    integer not null default 10,
  monatspreis  numeric(10,2),
  stundensatz  numeric(10,2),
  projekt_name text not null default '',
  created_at   timestamptz not null default now(),
  unique (client_id, ab)
);
alter table public.vertraege enable row level security;
revoke all on public.vertraege from anon;
grant select on public.vertraege to authenticated;
grant insert, update, delete on public.vertraege to authenticated;
grant all on public.vertraege to service_role;
drop policy if exists "vertraege lesen" on public.vertraege;
create policy "vertraege lesen" on public.vertraege for select
  using ((client_id = auth.uid() and public.ist_aktiv()) or public.is_admin());
drop policy if exists "vertraege admin" on public.vertraege;
create policy "vertraege admin" on public.vertraege for all
  using (public.is_admin()) with check (public.is_admin());

-- 13) Härtung (Nachtrag 06.12.2026): Kunden dürfen keine Festpreise anlegen; gesperrte Kunden nicht antworten
drop policy if exists "items anlegen" on public.items;
create policy "items anlegen" on public.items for insert
  with check (
    public.is_admin() or (
      client_id = auth.uid() and status = 'neu' and antwort = '' and kunde_notiz = ''
      and festpreis = false and fp_betrag is null and fp_leistung = ''
      and public.ist_aktiv()
    ));
create or replace function public.kunde_antwortet(p_item bigint, p_text text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.ist_aktiv() then raise exception 'Zugang gesperrt'; end if;
  if char_length(coalesce(p_text,'')) not between 1 and 2000 then
    raise exception 'Text fehlt oder ist zu lang';
  end if;
  update public.items
     set kunde_notiz = p_text, status = 'arb', updated_at = now()
   where id = p_item and client_id = auth.uid() and status = 'frage';
  if not found then raise exception 'Vorgang nicht gefunden'; end if;
end $$;

-- 14) Wach-halten verbessert (Nachtrag 13.12.2026) ---------------------------
-- Der alte ping() hat keine Tabelle berührt; Supabase hat das nicht als Aktivität gezählt.
-- Neuer ping schreibt einen Zeitstempel in eine eigene kleine Tabelle (keine Kundendaten).
create table if not exists public.keepalive (id bigint generated always as identity primary key, at timestamptz not null default now());
alter table public.keepalive enable row level security;
revoke all on public.keepalive from anon, authenticated;
drop function if exists public.ping();
create function public.ping()
returns text language plpgsql security definer set search_path = public as $$
begin
  insert into public.keepalive default values;
  delete from public.keepalive where at < now() - interval '30 days';
  return 'ok ' || (select count(*) from public.keepalive);
end $$;
revoke all on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;

-- 15) Kunde löschen (Nachtrag 14.12.2026) ---------------------------------
-- Nur Admins; eigener Zugang und andere Admins können nicht gelöscht werden.
-- Löscht den Login; Profil, Vorgänge, Zeiten und Verträge fallen per "on delete cascade" mit weg.
create or replace function public.kunde_loeschen(kunde uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'Nur für ClearDesk erlaubt'; end if;
  if kunde = auth.uid() then raise exception 'Eigener Zugang kann nicht gelöscht werden'; end if;
  if exists (select 1 from public.profiles where id = kunde and is_admin) then raise exception 'Admin-Zugänge können nicht gelöscht werden'; end if;
  delete from auth.users where id = kunde;
  if not found then raise exception 'Kunde nicht gefunden'; end if;
end $$;
revoke all on function public.kunde_loeschen(uuid) from public, anon;
grant execute on function public.kunde_loeschen(uuid) to authenticated;

-- 16) Nachrichtenverlauf, Fristen, Sprache, E-Mail-Meldungen, Zwei-Faktor (Nachtrag 23.12.2026)

-- a) Neue Felder
alter table public.items    add column if not exists frist date;                               -- "Bis wann?", vom Kunden oder von ClearDesk
alter table public.items    add column if not exists kunde_neu boolean not null default false; -- neue Nachricht vom Kunden, noch nicht bearbeitet
alter table public.profiles add column if not exists sprache text not null default 'de';
alter table public.profiles drop constraint if exists profiles_sprache_check;
alter table public.profiles add constraint profiles_sprache_check check (sprache in ('de','hr'));

-- b) Zwei-Faktor: Wer einen zweiten Faktor eingerichtet hat, ist nur MIT Code Admin
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = (select auth.uid())), false)
     and ( coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2'
           or not exists (select 1 from auth.mfa_factors f where f.user_id = (select auth.uid()) and f.status = 'verified') )
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

-- c) Nachrichten je Vorgang (vollständiger Verlauf, nichts wird überschrieben)
create table if not exists public.nachrichten (
  id         bigint generated always as identity primary key,
  item_id    bigint not null references public.items(id) on delete cascade,
  client_id  uuid not null references public.profiles(id) on delete cascade,
  von        text not null check (von in ('cd','kunde')),
  text       text not null check (char_length(text) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists nachrichten_item_idx on public.nachrichten(item_id, id);
create index if not exists nachrichten_client_idx on public.nachrichten(client_id, id);
alter table public.nachrichten enable row level security;
revoke all on public.nachrichten from anon, authenticated;
grant select on public.nachrichten to authenticated;   -- geschrieben wird nur über die Funktionen unten
grant all on public.nachrichten to service_role;
drop policy if exists "nachrichten lesen" on public.nachrichten;
create policy "nachrichten lesen" on public.nachrichten for select to authenticated
  using ((client_id = (select auth.uid()) and public.ist_aktiv()) or public.is_admin());

-- d) Warteschlange für E-Mail-Meldungen (nur für die Server-Funktion "benachrichtigen")
create table if not exists public.meldungen (
  id          bigint generated always as identity primary key,
  item_id     bigint not null references public.items(id) on delete cascade,
  client_id   uuid not null references public.profiles(id) on delete cascade,
  an          text not null check (an in ('cd','kunde')),
  art         text not null check (art in ('neu','nachricht','frage','erledigt')),
  created_at  timestamptz not null default now(),
  gesendet_at timestamptz,
  versuche    integer not null default 0,
  fehler      text not null default ''
);
create index if not exists meldungen_offen_idx on public.meldungen(client_id) where gesendet_at is null;
alter table public.meldungen enable row level security;
revoke all on public.meldungen from anon, authenticated;
grant all on public.meldungen to service_role;

-- Neue Aufgabe vom Kunden selbst -> Meldung an ClearDesk (nicht, wenn ClearDesk sie anlegt)
create or replace function public.item_gemeldet()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.client_id = auth.uid() then
    insert into public.meldungen (item_id, client_id, an, art) values (new.id, new.client_id, 'cd', 'neu');
  end if;
  return new;
end $$;
revoke all on function public.item_gemeldet() from public, anon, authenticated;
drop trigger if exists items_meldung on public.items;
create trigger items_meldung after insert on public.items for each row execute function public.item_gemeldet();

-- e) Kunde schreibt zu einem eigenen, noch offenen Vorgang (ersetzt kunde_antwortet)
create or replace function public.kunde_schreibt(p_item bigint, p_text text)
returns void language plpgsql security definer set search_path = '' as $$
declare t text := btrim(coalesce(p_text, ''));
begin
  if not public.ist_aktiv() then raise exception 'Zugang gesperrt'; end if;
  if char_length(t) not between 1 and 2000 then raise exception 'Text fehlt oder ist zu lang'; end if;
  update public.items
     set status = case when status = 'frage' then 'arb' else status end, kunde_neu = true, updated_at = now()
   where id = p_item and client_id = auth.uid() and status <> 'ok';
  if not found then raise exception 'Vorgang nicht gefunden oder schon erledigt'; end if;
  insert into public.nachrichten (item_id, client_id, von, text) values (p_item, auth.uid(), 'kunde', t);
  insert into public.meldungen (item_id, client_id, an, art) values (p_item, auth.uid(), 'cd', 'nachricht');
end $$;
revoke all on function public.kunde_schreibt(bigint, text) from public, anon;
grant execute on function public.kunde_schreibt(bigint, text) to authenticated;
drop function if exists public.kunde_antwortet(bigint, text);

-- f) ClearDesk schreibt: 'info' (Status bleibt), 'frage' oder 'ok' (Text bei 'ok' freiwillig)
create or replace function public.cd_schreibt(p_item bigint, p_text text, p_art text)
returns void language plpgsql security definer set search_path = '' as $$
declare t text := btrim(coalesce(p_text, '')); k uuid;
begin
  if not public.is_admin() then raise exception 'Nur für ClearDesk erlaubt'; end if;
  if p_art is null or p_art not in ('info','frage','ok') then raise exception 'Unbekannte Art'; end if;
  if char_length(t) > 2000 or (t = '' and p_art <> 'ok') then raise exception 'Text fehlt oder ist zu lang'; end if;
  update public.items
     set status = case p_art when 'info' then (case when status = 'neu' then 'arb' else status end) else p_art end,
         kunde_neu = false, updated_at = now()
   where id = p_item returning client_id into k;
  if k is null then raise exception 'Vorgang nicht gefunden'; end if;
  if t <> '' then insert into public.nachrichten (item_id, client_id, von, text) values (p_item, k, 'cd', t); end if;
  insert into public.meldungen (item_id, client_id, an, art)
    values (p_item, k, 'kunde', case p_art when 'info' then 'nachricht' when 'ok' then 'erledigt' else 'frage' end);
end $$;
revoke all on function public.cd_schreibt(bigint, text, text) from public, anon;
grant execute on function public.cd_schreibt(bigint, text, text) to authenticated;

-- g) Kunde wählt seine Sprache selbst (nur dieses eine Feld)
create or replace function public.sprache_setzen(p_sprache text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_sprache is null or p_sprache not in ('de','hr') then raise exception 'Unbekannte Sprache'; end if;
  update public.profiles set sprache = p_sprache where id = auth.uid();
end $$;
revoke all on function public.sprache_setzen(text) from public, anon;
grant execute on function public.sprache_setzen(text) to authenticated;

-- 17) Englisch, Land und USt-IdNr., eigene Zugangs-E-Mails (Nachtrag 24.12.2026)
alter table public.profiles drop constraint if exists profiles_sprache_check;
alter table public.profiles add constraint profiles_sprache_check check (sprache in ('de','hr','en'));
create or replace function public.sprache_setzen(p_sprache text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_sprache is null or p_sprache not in ('de','hr','en') then raise exception 'Unbekannte Sprache'; end if;
  update public.profiles set sprache = p_sprache where id = auth.uid();
end $$;

-- Land (ISO-Kürzel, XX = anderes Land) und USt-IdNr. bestimmen den Steuersatz in der Rechnungsvorschau
alter table public.profiles add column if not exists land text not null default 'DE';
alter table public.profiles add column if not exists ust_id text not null default '';
alter table public.profiles drop constraint if exists profiles_land_check;
alter table public.profiles add constraint profiles_land_check check (land ~ '^[A-Z]{2}$');
alter table public.profiles drop constraint if exists profiles_ust_id_check;
alter table public.profiles add constraint profiles_ust_id_check check (ust_id ~ '^([A-Z]{2}[A-Z0-9+*]{2,12})?$');

-- "Passwort vergessen": Zähler gegen Missbrauch (nur für die Server-Funktion "passwort-link")
create table if not exists public.pw_anfragen (
  id      bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  at      timestamptz not null default now()
);
create index if not exists pw_anfragen_idx on public.pw_anfragen(at);
alter table public.pw_anfragen enable row level security;
revoke all on public.pw_anfragen from anon, authenticated;
grant all on public.pw_anfragen to service_role;

-- 18) Vertragsbeginn, eigener Stundensatz, Monatssummen, Erledigt-Datum (Nachtrag 24.12.2026)

-- a) Leistung mit eigenem Preis: 'fix' = Festpreis, 'std' = Preis je Stunde (z. B. Excel-Arbeiten ohne Monatspaket)
alter table public.items add column if not exists fp_einheit text not null default 'fix';
alter table public.items drop constraint if exists items_fp_einheit_check;
alter table public.items add constraint items_fp_einheit_check check (fp_einheit in ('fix','std'));

-- b) Wann wurde der Vorgang erledigt? Bestimmt den Abrechnungsmonat eines Festpreises.
--    Wird er im selben Monat wieder geöffnet, zählt er neu. In einem späteren Monat bleibt der alte Monat stehen (Rechnung ist schon raus).
alter table public.items add column if not exists erledigt_am timestamptz;
update public.items set erledigt_am = updated_at where status = 'ok' and erledigt_am is null;
create or replace function public.item_erledigt()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.erledigt_am := case when new.status = 'ok' then now() end;
  elsif new.status = 'ok' then
    new.erledigt_am := coalesce(old.erledigt_am, now());
  elsif to_char(old.erledigt_am at time zone 'Europe/Berlin', 'YYYY-MM') = to_char(now() at time zone 'Europe/Berlin', 'YYYY-MM') then
    new.erledigt_am := null;
  else
    new.erledigt_am := old.erledigt_am;
  end if;
  return new;
end $$;
revoke all on function public.item_erledigt() from public, anon, authenticated;
drop trigger if exists items_erledigt on public.items;
create trigger items_erledigt before insert or update on public.items for each row execute function public.item_erledigt();

-- c) Kunden dürfen auch keinen eigenen Stundensatz setzen
drop policy if exists "items anlegen" on public.items;
create policy "items anlegen" on public.items for insert
  with check (
    public.is_admin() or (
      client_id = auth.uid() and status = 'neu' and antwort = '' and kunde_notiz = ''
      and festpreis = false and fp_betrag is null and fp_leistung = '' and fp_einheit = 'fix'
      and public.ist_aktiv()
    ));

-- d) Summen je Kunde und Monat: Grundlage für mitgenommene Stunden, ohne alle Buchungen laden zu müssen.
--    security_invoker: Es gelten die Zugriffsregeln der Tabellen, jeder Kunde sieht nur seine eigenen Summen.
create or replace view public.monatsstunden with (security_invoker = true) as
  select z.client_id, to_char(z.tag, 'YYYY-MM') as monat,
         case when not i.festpreis then 'normal' when i.fp_einheit = 'std' then 'extra' else 'fest' end as art,
         sum(z.minuten)::integer as minuten
    from public.zeiten z join public.items i on i.id = z.item_id
   group by 1, 2, 3;
revoke all on public.monatsstunden from anon, authenticated;
grant select on public.monatsstunden to authenticated, service_role;

-- e) ping() schreibt höchstens alle 10 Minuten, damit niemand die Datenbank damit füllen kann
create or replace function public.ping()
returns text language plpgsql security definer set search_path = '' as $$
begin
  insert into public.keepalive (at) select now() where not exists (select 1 from public.keepalive where at > now() - interval '10 minutes');
  delete from public.keepalive where at < now() - interval '30 days';
  return 'ok';
end $$;
revoke all on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;
