-- ClearDesk Kunden-App: Einrichtung der Datenbank (einmal im Supabase SQL Editor ausführen)
-- Gespeichert werden nur: Name/Firma, Paketgröße, Vorgänge (Art, Kurzbeschreibung, Status,
-- Rückfragen/Antworten) und gebuchte Zeiten. Keine Dokumente, keine Belege.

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

-- 10) Preise je Kunde (Nachtrag 06.12.2026), leer = Standard (10 Std. 420 €, 20 Std. 800 €, Stundensatz 45 €)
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
