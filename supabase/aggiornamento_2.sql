-- =====================================================================
-- Aggiornamento 2: percentuale di civici verificati per territorio.
-- Esegui una volta in Supabase > SQL Editor (va bene sia con login sia in modalità aperta).
-- =====================================================================
drop function if exists public.riepilogo_territori();
create function public.riepilogo_territori()
returns table (territorio_id bigint, civici bigint, campanelli bigint, verificati bigint)
language sql stable set search_path = public as $$
  select territorio_id, count(*), coalesce(sum(campanelli), 0), count(*) filter (where campanelli_manuale)
    from public.civici where territorio_id is not null group by territorio_id;
$$;
revoke execute on function public.riepilogo_territori() from public;
grant execute on function public.riepilogo_territori() to authenticated, anon;
