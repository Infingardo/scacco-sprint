-- Consigli lasciati dagli utenti. Chiunque può inserire, nessuno può leggere dall'app:
-- si leggono dal pannello Supabase (Table Editor > consigli).
-- Da eseguire una volta nello SQL Editor del progetto.
begin;

create table public.consigli (
  id bigint generated always as identity primary key,
  creato_il timestamptz not null default now(),
  nome text check (char_length(nome) <= 80),
  testo text not null check (char_length(btrim(testo)) between 3 and 2000)
);

alter table public.consigli enable row level security;

revoke all on public.consigli from anon, authenticated;
grant insert (nome, testo) on public.consigli to anon, authenticated;

create policy "inserimento consigli" on public.consigli
  for insert to anon, authenticated with check (true);

commit;
