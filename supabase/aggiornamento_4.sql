-- =====================================================================
-- Aggiornamento 4: registro delle uscite dei territori (per le statistiche).
-- Esegui una volta in Supabase > SQL Editor (va bene con login e in modalità aperta).
-- =====================================================================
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

grant select, insert, update, delete on public.assegnazioni to authenticated, anon; -- filtrate dalla regola: solo amministratori
grant usage, select on sequence public.assegnazioni_id_seq to authenticated, anon;
grant all on public.assegnazioni to service_role;
