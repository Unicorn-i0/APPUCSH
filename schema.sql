-- Ejecutar una vez en Supabase > SQL Editor
create table public.datos_usuario (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  contenido jsonb not null default '{}'
);
alter table public.datos_usuario enable row level security;
revoke all on public.datos_usuario from anon;
grant select, insert, update, delete on public.datos_usuario to authenticated;
create policy "solo el dueño" on public.datos_usuario for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
