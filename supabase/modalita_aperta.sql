-- =====================================================================
-- MODALITÀ APERTA (senza login)
-- Chiunque abbia il link dell'app può vedere e modificare civici e territori.
-- Esegui in Supabase > SQL Editor DOPO schema.sql.
--
-- Per tornare alla modalità con login: riesegui schema.sql
-- (ripristina le regole e toglie l'accesso anonimo) e in config.js metti senzaLogin: false.
-- =====================================================================

-- In modalità aperta tutti hanno i permessi di amministratore
create or replace function public.is_admin() returns boolean
language sql stable as $$ select true $$;

grant usage on schema public to anon;
grant select, insert, update, delete on public.territori, public.civici to anon;
grant select on public.profili to anon;
grant usage, select on all sequences in schema public to anon;

grant execute on function public.imposta_campanelli(bigint, integer) to anon;
grant execute on function public.assegna_civici(bigint, bigint[]) to anon;
grant execute on function public.importa_civici(jsonb) to anon;
grant execute on function public.riepilogo_territori() to anon;
grant execute on function public.imposta_non_visitare(bigint, boolean) to anon;
do $$ begin -- registro uscite (solo se l'aggiornamento 4 è già stato eseguito)
  if to_regclass('public.assegnazioni') is not null then
    grant select, insert, update, delete on public.assegnazioni to anon;
    grant usage, select on sequence public.assegnazioni_id_seq to anon;
  end if;
end $$;
