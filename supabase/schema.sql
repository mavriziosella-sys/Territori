-- =====================================================================
-- Territori — schema database per Supabase
-- Esegui tutto questo file una volta in: Supabase > SQL Editor > New query
-- Si può rieseguire: crea solo ciò che manca e aggiorna le funzioni.
-- =====================================================================

-- ---------- Tabelle ----------

create table if not exists public.profili (
  id     uuid primary key references auth.users(id) on delete cascade,
  nome   text not null default '',
  email  text,
  ruolo  text not null default 'utente' check (ruolo in ('admin','utente'))
);

create table if not exists public.territori (
  id           bigserial primary key,
  nome         text not null,
  colore       text not null default '#d6127e',
  poligono     jsonb not null,               -- [[lat,lon], ...]
  assegnato_a  uuid references public.profili(id) on delete set null,
  creato_il    timestamptz not null default now()
);

create table if not exists public.civici (
  id                  bigserial primary key,
  chiave              text not null unique,   -- "via normalizzata|numero normalizzato"
  via                 text not null,
  numero              text not null,
  lat                 double precision not null,
  lon                 double precision not null,
  campanelli          integer not null default 1 check (campanelli >= 0),
  campanelli_manuale  boolean not null default false,  -- true = inserito da una persona, l'aggiornamento automatico non lo tocca
  non_visitare        boolean not null default false,  -- true = da non visitare (non conta nei campanelli)
  territorio_id       bigint references public.territori(id) on delete set null,
  fonte               text,
  aggiornato_il       timestamptz not null default now(),
  aggiornato_da       uuid references public.profili(id) on delete set null
);

alter table public.civici add column if not exists non_visitare boolean not null default false;

create index if not exists civici_latlon_idx on public.civici (lat, lon);
create index if not exists civici_territorio_idx on public.civici (territorio_id);

-- ---------- Profilo creato in automatico alla registrazione ----------

create or replace function public.nuovo_profilo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profili (id, email, nome)
  values (new.id, new.email, coalesce(split_part(new.email, '@', 1), ''))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.nuovo_profilo();

-- ---------- Funzioni di supporto ----------

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profili where id = auth.uid() and ruolo = 'admin');
$$;

-- ---------- Regole di accesso (Row Level Security) ----------

alter table public.profili   enable row level security;
alter table public.territori enable row level security;
alter table public.civici    enable row level security;

drop policy if exists profili_leggi on public.profili;
create policy profili_leggi on public.profili for select
  using (id = auth.uid() or public.is_admin());
drop policy if exists profili_admin on public.profili;
create policy profili_admin on public.profili for update
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists territori_leggi on public.territori;
create policy territori_leggi on public.territori for select
  using (public.is_admin() or assegnato_a = auth.uid());
drop policy if exists territori_admin on public.territori;
create policy territori_admin on public.territori for all
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists civici_leggi on public.civici;
create policy civici_leggi on public.civici for select
  using (
    public.is_admin()
    or territorio_id in (select id from public.territori where assegnato_a = auth.uid())
  );
drop policy if exists civici_admin on public.civici;
create policy civici_admin on public.civici for all
  using (public.is_admin()) with check (public.is_admin());

-- ---------- Accesso delle API alle tabelle (le righe restano filtrate dalle regole RLS) ----------
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on public.profili, public.territori, public.civici to authenticated;
grant all on public.profili, public.territori, public.civici to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
revoke all on public.profili, public.territori, public.civici from anon;

-- ---------- Registro delle uscite (statistiche) ----------
create table if not exists public.assegnazioni (
  id             bigserial primary key,
  territorio_id  bigint not null references public.territori(id) on delete cascade,
  persona        text not null,
  uscita         date not null default current_date,
  rientro        date,
  note           text,
  creato_il      timestamptz not null default now(),
  check (rientro is null or rientro >= uscita)
);
create index if not exists assegnazioni_territorio_idx on public.assegnazioni (territorio_id, uscita desc);

alter table public.assegnazioni enable row level security;
drop policy if exists assegnazioni_admin on public.assegnazioni;
create policy assegnazioni_admin on public.assegnazioni for all
  using (public.is_admin()) with check (public.is_admin());

grant select, insert, update, delete on public.assegnazioni to authenticated;
grant usage, select on sequence public.assegnazioni_id_seq to authenticated;
grant all on public.assegnazioni to service_role;

-- ---------- Funzioni chiamate dall'app ----------

-- Un utente aggiorna i campanelli solo dei civici nei territori assegnati a lui.
create or replace function public.imposta_campanelli(p_civico bigint, p_campanelli integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_campanelli is null or p_campanelli < 0 then
    raise exception 'Numero di campanelli non valido';
  end if;
  update public.civici c
     set campanelli = p_campanelli, campanelli_manuale = true,
         aggiornato_il = now(), aggiornato_da = auth.uid()
   where c.id = p_civico
     and (public.is_admin()
          or c.territorio_id in (select id from public.territori where assegnato_a = auth.uid()));
  if not found then
    raise exception 'Civico non trovato o non autorizzato';
  end if;
end $$;

-- L'amministratore assegna in blocco una lista di civici a un territorio (o li libera con null).
create or replace function public.assegna_civici(p_territorio bigint, p_civici bigint[])
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.is_admin() then raise exception 'Solo amministratori'; end if;
  update public.civici set territorio_id = p_territorio where id = any(p_civici);
  get diagnostics n = row_count;
  return n;
end $$;

-- Import/aggiornamento civici (app amministratore o job mensile con chiave di servizio).
-- p_righe: [{"chiave","via","numero","lat","lon","campanelli","fonte"}, ...]
-- Non sovrascrive mai campanelli inseriti a mano né il territorio già assegnato.
create or replace function public.importa_civici(p_righe jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare nuovi integer; aggiornati integer;
begin
  if not (public.is_admin() or coalesce(auth.role(), '') = 'service_role') then
    raise exception 'Solo amministratori';
  end if;
  with r as (
    select distinct on (x->>'chiave')
           x->>'chiave' as chiave, x->>'via' as via, x->>'numero' as numero,
           (x->>'lat')::float8 as lat, (x->>'lon')::float8 as lon,
           greatest(coalesce((x->>'campanelli')::int, 1), 0) as campanelli, x->>'fonte' as fonte
      from jsonb_array_elements(p_righe) x
     where x->>'chiave' is not null and x->>'lat' is not null and x->>'lon' is not null
  ), up as (
    insert into public.civici as c (chiave, via, numero, lat, lon, campanelli, fonte)
    select chiave, via, numero, lat, lon, campanelli, fonte from r
    on conflict (chiave) do update set
      via = excluded.via, numero = excluded.numero,
      lat = excluded.lat, lon = excluded.lon, fonte = excluded.fonte,
      campanelli = case when c.campanelli_manuale then c.campanelli else excluded.campanelli end
    returning (xmax = 0) as inserito
  )
  select count(*) filter (where inserito), count(*) filter (where not inserito)
    into nuovi, aggiornati from up;
  return jsonb_build_object('nuovi', nuovi, 'aggiornati', aggiornati);
end $$;


-- Totali per territorio (rispetta le regole di accesso di chi la chiama)
drop function if exists public.riepilogo_territori();
create function public.riepilogo_territori()
returns table (territorio_id bigint, civici bigint, campanelli bigint, verificati bigint, non_visitare bigint)
language sql stable set search_path = public as $$
  select territorio_id, count(*),
         coalesce(sum(campanelli) filter (where not non_visitare), 0),
         count(*) filter (where campanelli_manuale),
         count(*) filter (where non_visitare)
    from public.civici where territorio_id is not null group by territorio_id;
$$;

-- Segna o toglie "non visitare" (stesse regole di imposta_campanelli)
create or replace function public.imposta_non_visitare(p_civico bigint, p_valore boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.civici c
     set non_visitare = coalesce(p_valore, false), aggiornato_il = now(), aggiornato_da = auth.uid()
   where c.id = p_civico
     and (public.is_admin()
          or c.territorio_id in (select id from public.territori where assegnato_a = auth.uid()));
  if not found then
    raise exception 'Civico non trovato o non autorizzato';
  end if;
end $$;

grant execute on function public.riepilogo_territori() to authenticated;
revoke execute on function public.imposta_non_visitare(bigint, boolean) from public;
grant execute on function public.imposta_non_visitare(bigint, boolean) to authenticated, anon; -- sicuro: senza permessi non modifica nulla
revoke execute on function public.riepilogo_territori() from public;
grant execute on function public.riepilogo_territori() to anon; -- innocua: senza permessi sulle tabelle anon non vede righe
grant execute on function public.imposta_campanelli(bigint, integer) to authenticated;
grant execute on function public.assegna_civici(bigint, bigint[]) to authenticated;
grant execute on function public.importa_civici(jsonb) to authenticated, service_role;
revoke execute on function public.imposta_campanelli(bigint, integer) from public, anon;
revoke execute on function public.assegna_civici(bigint, bigint[]) from public, anon;
revoke execute on function public.importa_civici(jsonb) from public, anon;

-- ---------- Dopo il tuo primo accesso all'app, rendi admin il tuo account ----------
-- update public.profili set ruolo = 'admin', nome = 'Maurizio' where email = 'TUA-EMAIL@esempio.it';

-- ===== dall'aggiornamento 5: link personale e riconsegna =====
alter table public.assegnazioni add column if not exists codice text;
update public.assegnazioni set codice = left(replace(gen_random_uuid()::text, '-', ''), 16) where codice is null;
alter table public.assegnazioni alter column codice set default left(replace(gen_random_uuid()::text, '-', ''), 16);
create unique index if not exists assegnazioni_codice_idx on public.assegnazioni (codice);

-- territorio, uscita e civici di un link (anche dopo la riconsegna, in sola lettura)
create or replace function public.territorio_per_codice(p_codice text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'assegnazione', jsonb_build_object('id', a.id, 'territorio_id', a.territorio_id, 'persona', a.persona,
                                       'uscita', a.uscita, 'rientro', a.rientro, 'note', a.note, 'codice', a.codice),
    'territorio', jsonb_build_object('id', t.id, 'nome', t.nome, 'colore', t.colore, 'poligono', t.poligono),
    'civici', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', c.id, 'via', c.via, 'numero', c.numero, 'lat', c.lat, 'lon', c.lon,
                 'campanelli', c.campanelli, 'campanelli_manuale', c.campanelli_manuale,
                 'non_visitare', c.non_visitare, 'territorio_id', c.territorio_id) order by c.id)
               from public.civici c where c.territorio_id = t.id), '[]'::jsonb))
  from public.assegnazioni a join public.territori t on t.id = a.territorio_id
  where length(coalesce(p_codice, '')) >= 12 and a.codice = p_codice;
$$;

-- campanelli e "non visitare" dal link: solo civici di quel territorio e solo finché non è riconsegnato
create or replace function public.campanelli_codice(p_codice text, p_civico bigint, p_campanelli integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_campanelli is null or p_campanelli < 0 then raise exception 'Numero di campanelli non valido'; end if;
  update public.civici c set campanelli = p_campanelli, campanelli_manuale = true, aggiornato_il = now()
   where c.id = p_civico
     and c.territorio_id = (select a.territorio_id from public.assegnazioni a
                             where length(coalesce(p_codice, '')) >= 12 and a.codice = p_codice and a.rientro is null);
  if not found then raise exception 'Territorio già riconsegnato o link non valido'; end if;
end $$;

create or replace function public.non_visitare_codice(p_codice text, p_civico bigint, p_valore boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.civici c set non_visitare = coalesce(p_valore, false), aggiornato_il = now()
   where c.id = p_civico
     and c.territorio_id = (select a.territorio_id from public.assegnazioni a
                             where length(coalesce(p_codice, '')) >= 12 and a.codice = p_codice and a.rientro is null);
  if not found then raise exception 'Territorio già riconsegnato o link non valido'; end if;
end $$;

-- riconsegna: segna la data di rientro (oggi, ora italiana) e aggiunge le note
create or replace function public.riconsegna_territorio(p_codice text, p_note text default null)
returns date language plpgsql security definer set search_path = public as $$
declare d date;
begin
  update public.assegnazioni a
     set rientro = greatest(a.uscita, (now() at time zone 'Europe/Rome')::date),
         note = case when coalesce(trim(p_note), '') = '' then a.note
                     else concat_ws(' · ', nullif(a.note, ''), 'Alla riconsegna: ' || left(trim(p_note), 300)) end
   where length(coalesce(p_codice, '')) >= 12 and a.codice = p_codice and a.rientro is null
  returning a.rientro into d;
  if d is null then raise exception 'Territorio già riconsegnato o link non valido'; end if;
  return d;
end $$;

revoke execute on function public.territorio_per_codice(text) from public;
revoke execute on function public.campanelli_codice(text, bigint, integer) from public;
revoke execute on function public.non_visitare_codice(text, bigint, boolean) from public;
revoke execute on function public.riconsegna_territorio(text, text) from public;
grant execute on function public.territorio_per_codice(text) to anon, authenticated;
grant execute on function public.campanelli_codice(text, bigint, integer) to anon, authenticated;
grant execute on function public.non_visitare_codice(text, bigint, boolean) to anon, authenticated;
grant execute on function public.riconsegna_territorio(text, text) to anon, authenticated;
