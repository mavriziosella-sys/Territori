-- =====================================================================
-- Aggiornamento 3: civici "non visitare".
-- Esegui una volta in Supabase > SQL Editor (va bene con login e in modalità aperta).
-- I civici "non visitare" restano nel loro territorio ma non contano nei campanelli
-- e la divisione automatica non li usa per bilanciare.
-- =====================================================================
alter table public.civici add column if not exists non_visitare boolean not null default false;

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
revoke execute on function public.imposta_non_visitare(bigint, boolean) from public;
-- sicuro anche per anon: senza permessi (is_admin falso, nessun territorio assegnato) non modifica nulla
grant execute on function public.imposta_non_visitare(bigint, boolean) to authenticated, anon;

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
revoke execute on function public.riepilogo_territori() from public;
grant execute on function public.riepilogo_territori() to authenticated, anon;
