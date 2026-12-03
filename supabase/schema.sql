-- =====================================================================
--  ESQUEMA RELACIONAL - Sistema de reservas (Supabase / PostgreSQL)
--  Ejecutar completo en: Supabase > SQL Editor > New query > Run
-- =====================================================================

-- 1) USUARIOS (extiende auth.users de Supabase)
create table if not exists public.usuarios (
  id         uuid primary key references auth.users(id) on delete cascade,
  nombre     text not null,
  email      text not null unique,
  rol        text not null default 'cliente' check (rol in ('cliente','admin')),
  creado_en  timestamptz not null default now()
);

-- 2) MESAS
create table if not exists public.mesas (
  id         bigint generated always as identity primary key,
  numero     int  not null unique,
  capacidad  int  not null check (capacidad > 0),
  zona       text not null default 'interior'
);

-- 3) RESERVAS
create table if not exists public.reservas (
  id          bigint generated always as identity primary key,
  usuario_id  uuid   not null references public.usuarios(id) on delete cascade,
  mesa_id     bigint not null references public.mesas(id)    on delete restrict,
  fecha_hora  timestamptz not null,
  personas    int    not null check (personas > 0),
  estado      text   not null default 'pendiente' check (estado in ('pendiente','confirmada','cancelada')),
  creado_en   timestamptz not null default now()
);

-- 4) PAGOS
create table if not exists public.pagos (
  id          bigint generated always as identity primary key,
  reserva_id  bigint not null references public.reservas(id) on delete cascade,
  monto       numeric(10,2) not null check (monto >= 0),
  metodo      text not null default 'tarjeta',
  estado      text not null default 'pendiente',
  creado_en   timestamptz not null default now()
);

create index if not exists idx_reservas_usuario on public.reservas(usuario_id);
create index if not exists idx_reservas_mesa    on public.reservas(mesa_id);
create index if not exists idx_pagos_reserva    on public.pagos(reserva_id);

-- Datos de ejemplo
insert into public.mesas (numero, capacidad, zona) values
  (1, 2, 'interior'), (2, 4, 'interior'), (3, 4, 'terraza'),
  (4, 6, 'terraza'),  (5, 8, 'salon privado')
on conflict (numero) do nothing;

-- =====================================================================
--  SEGURIDAD: Row Level Security (RLS)
--  (La API usa la service key y valida roles; estas políticas protegen
--   cualquier acceso directo con la clave anon / token de usuario)
-- =====================================================================
create or replace function public.es_admin()
returns boolean language sql security definer set search_path = public as $$
  select exists (select 1 from public.usuarios where id = auth.uid() and rol = 'admin');
$$;

alter table public.usuarios enable row level security;
alter table public.mesas    enable row level security;
alter table public.reservas enable row level security;
alter table public.pagos    enable row level security;

-- usuarios
create policy "usuarios_select" on public.usuarios for select using (id = auth.uid() or public.es_admin());
create policy "usuarios_update" on public.usuarios for update using (id = auth.uid() or public.es_admin())
  with check (id = auth.uid() or public.es_admin());

-- mesas: todos los autenticados leen, solo admin escribe
create policy "mesas_select" on public.mesas for select using (auth.role() = 'authenticated');
create policy "mesas_admin_all" on public.mesas for all using (public.es_admin()) with check (public.es_admin());

-- reservas: dueño o admin
create policy "reservas_select" on public.reservas for select using (usuario_id = auth.uid() or public.es_admin());
create policy "reservas_insert" on public.reservas for insert with check (usuario_id = auth.uid());
create policy "reservas_update" on public.reservas for update using (usuario_id = auth.uid() or public.es_admin());
create policy "reservas_delete" on public.reservas for delete using (usuario_id = auth.uid() or public.es_admin());

-- pagos: según la reserva a la que pertenecen
create policy "pagos_select" on public.pagos for select using (
  exists (select 1 from public.reservas r where r.id = reserva_id and (r.usuario_id = auth.uid() or public.es_admin())));
create policy "pagos_insert" on public.pagos for insert with check (
  exists (select 1 from public.reservas r where r.id = reserva_id and r.usuario_id = auth.uid()));

-- =====================================================================
--  Para volver administrador a un usuario (cambia el correo):
--  update public.usuarios set rol = 'admin' where email = 'tu@correo.com';
-- =====================================================================
