-- =====================================================================
-- Aggiornamento 5: link personale del territorio e riconsegna.
-- Ogni uscita del registro ha un codice segreto. Il link ?t=codice mostra solo
-- quel territorio: chi lo apre segna i campanelli e lo riconsegna da solo,
-- e la data di rientro finisce nel registro (e nelle statistiche).
-- Esegui una volta in Supabase > SQL Editor, dopo l'aggiornamento 4.
-- =====================================================================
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
