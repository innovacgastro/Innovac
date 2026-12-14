-- ==========================================================
-- Quickster · base de datos completa (asistencia laboral)
--
-- Cómo usarlo: Supabase → SQL Editor → New query → pega TODO este
-- archivo → Run.
--
-- Sirve para los dos casos:
--   • Base de datos nueva: crea todo desde cero.
--   • Base de datos que ya tienes: agrega lo que falte (por ejemplo el
--     tipo de horario) SIN borrar empleados, áreas ni asistencias.
-- Se puede correr varias veces sin que marque error.
-- ==========================================================

create extension if not exists pgcrypto;


-- ==========================================================
-- 1. TABLAS
-- ==========================================================

-- ---------- Perfiles ----------
-- Un perfil por usuario. Rol: 'administrador' o 'empleado'.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null check (role in ('administrador', 'empleado')),
  employee_code text unique,
  created_at timestamptz not null default now()
);

-- ---------- Áreas / sucursales ----------
-- Cada área tiene su administrador, su código para inscribirse,
-- su tipo de QR y su tipo de horario.
create table if not exists public.areas (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  join_code text not null unique,
  qr_type text not null default 'rotativo',
  schedule_type text not null default 'normal',
  created_at timestamptz not null default now()
);

-- Columnas agregadas después: si tu tabla es de una versión anterior,
-- estas líneas las crean; si ya existen, no hacen nada.
alter table public.areas add column if not exists qr_type text not null default 'rotativo';
alter table public.areas add column if not exists schedule_type text not null default 'normal';

-- Valores permitidos
--   qr_type:       'rotativo' (cambia cada 5 min) | 'permanente' (para imprimir)
--   schedule_type: 'normal'   (entra y sale el mismo día)
--                  'nocturno' (cruza medianoche, salida hasta 16 h después)
--                  '24h'      (guardias de 24 h, salida hasta 30 h después)
alter table public.areas drop constraint if exists areas_qr_type_check;
alter table public.areas add constraint areas_qr_type_check
  check (qr_type in ('rotativo', 'permanente'));

alter table public.areas drop constraint if exists areas_schedule_type_check;
alter table public.areas add constraint areas_schedule_type_check
  check (schedule_type in ('normal', 'nocturno', '24h'));

-- ---------- Empleados inscritos en cada área ----------
create table if not exists public.area_employees (
  area_id uuid not null references public.areas(id) on delete cascade,
  employee_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (area_id, employee_id)
);

-- ---------- Asistencia ----------
-- Un registro = una entrada y, cuando la hay, su salida.
-- scanned_date es el día (hora de México) en que ENTRÓ; en turnos de
-- 24 horas la salida puede ser al día siguiente.
create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  area_id uuid not null references public.areas(id) on delete cascade,
  employee_id uuid not null references public.profiles(id) on delete cascade,
  scanned_by uuid not null references public.profiles(id) on delete cascade,
  scanned_at timestamptz not null default now(),
  scanned_out_at timestamptz,
  scanned_date date not null default ((now() at time zone 'America/Mexico_City')::date)
);

alter table public.attendance add column if not exists scanned_out_at timestamptz;

-- La fecha por defecto se calcula con la hora de México, no con UTC
alter table public.attendance
  alter column scanned_date set default ((now() at time zone 'America/Mexico_City')::date);

-- La salida no puede ser antes que la entrada
alter table public.attendance drop constraint if exists attendance_salida_despues_check;
alter table public.attendance add constraint attendance_salida_despues_check
  check (scanned_out_at is null or scanned_out_at >= scanned_at);


-- ==========================================================
-- 2. ÍNDICES
-- ==========================================================

-- Un empleado no puede tener dos entradas el mismo día en la misma área
create unique index if not exists attendance_unique_per_day
  on public.attendance (area_id, employee_id, scanned_date);

-- Para encontrar rápido el turno abierto (entrada sin salida) al
-- registrar la salida — importante en turnos nocturnos y de 24 horas
create index if not exists attendance_open_shift_idx
  on public.attendance (area_id, employee_id, scanned_at desc)
  where scanned_out_at is null;

-- Para la lista de "Registrados hoy" y para exportar por fechas
create index if not exists attendance_area_scanned_at_idx
  on public.attendance (area_id, scanned_at desc);

create index if not exists attendance_area_date_idx
  on public.attendance (area_id, scanned_date);

-- Para "mis áreas" del empleado y "mis áreas" del administrador
create index if not exists area_employees_employee_idx
  on public.area_employees (employee_id);

create index if not exists areas_admin_idx
  on public.areas (admin_id);


-- ==========================================================
-- 2b. PERMISOS DE ACCESO
-- ==========================================================
-- Supabase normalmente los da solo, pero si faltan la app no puede leer
-- ni los perfiles ("permission denied"). Las reglas RLS de abajo siguen
-- decidiendo qué filas ve cada quien.

grant usage on schema public to anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update on public.areas to authenticated;
grant select, insert on public.area_employees to authenticated;
grant select on public.attendance to authenticated;


-- ==========================================================
-- 3. FUNCIONES AUXILIARES
-- ==========================================================
-- SECURITY DEFINER para evitar recursión infinita entre las políticas
-- de "areas" y "area_employees", que de otro modo se checarían una a
-- la otra en un ciclo.

create or replace function public.is_area_admin(_area_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.areas a where a.id = _area_id and a.admin_id = auth.uid()
  );
$$;

create or replace function public.is_area_employee(_area_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.area_employees ae
    where ae.area_id = _area_id and ae.employee_id = auth.uid()
  );
$$;


grant execute on function public.is_area_admin(uuid) to authenticated;
grant execute on function public.is_area_employee(uuid) to authenticated;


-- ==========================================================
-- 4. SEGURIDAD A NIVEL DE FILA (RLS)
-- ==========================================================
-- Los "drop policy if exists" permiten correr el archivo varias veces.

alter table public.profiles enable row level security;
alter table public.areas enable row level security;
alter table public.area_employees enable row level security;
alter table public.attendance enable row level security;

-- ---------- Perfiles ----------
drop policy if exists "Perfiles visibles para autenticados" on public.profiles;
create policy "Perfiles visibles para autenticados"
  on public.profiles for select to authenticated using (true);

drop policy if exists "Usuarios crean su propio perfil" on public.profiles;
create policy "Usuarios crean su propio perfil"
  on public.profiles for insert to authenticated with check (auth.uid() = id);

drop policy if exists "Usuarios editan su propio perfil" on public.profiles;
create policy "Usuarios editan su propio perfil"
  on public.profiles for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- ---------- Áreas ----------
-- El administrador ve las suyas; el empleado ve aquellas donde está inscrito
drop policy if exists "Administrador ve sus áreas" on public.areas;
create policy "Administrador ve sus áreas"
  on public.areas for select to authenticated
  using (
    admin_id = auth.uid()
    or public.is_area_employee(id)
  );

drop policy if exists "Administrador crea áreas" on public.areas;
create policy "Administrador crea áreas"
  on public.areas for insert to authenticated
  with check (
    admin_id = auth.uid()
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'administrador')
  );

-- Para cambiar el tipo de QR o el tipo de horario desde el detalle del área
drop policy if exists "Administrador actualiza sus áreas" on public.areas;
create policy "Administrador actualiza sus áreas"
  on public.areas for update to authenticated
  using (admin_id = auth.uid())
  with check (admin_id = auth.uid());

-- ---------- Inscripciones ----------
drop policy if exists "Ver inscripciones propias o de mis áreas" on public.area_employees;
create policy "Ver inscripciones propias o de mis áreas"
  on public.area_employees for select to authenticated
  using (
    employee_id = auth.uid()
    or public.is_area_admin(area_id)
  );

drop policy if exists "Empleado se inscribe a un área" on public.area_employees;
create policy "Empleado se inscribe a un área"
  on public.area_employees for insert to authenticated
  with check (employee_id = auth.uid());

-- ---------- Asistencia ----------
-- El empleado ve la suya; el administrador ve la de sus áreas.
drop policy if exists "Ver asistencia propia o de mis áreas" on public.attendance;
create policy "Ver asistencia propia o de mis áreas"
  on public.attendance for select to authenticated
  using (
    employee_id = auth.uid()
    or public.is_area_admin(area_id)
  );

-- Nota: las entradas y salidas NO se insertan desde el navegador. Las
-- registra el servidor con la service_role key (endpoint
-- /api/attendance/scan), después de validar el QR firmado. Por eso no
-- hay políticas de insert/update en "attendance" a propósito.


-- ==========================================================
-- 5. PERFIL AUTOMÁTICO AL REGISTRARSE
-- ==========================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, role, employee_code)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), 'Sin nombre'),
    coalesce(new.raw_user_meta_data->>'role', 'empleado'),
    -- Un número de empleado vacío se guarda como NULL, para que no choque
    -- con el "unique" cuando varios usuarios lo dejan en blanco
    nullif(trim(new.raw_user_meta_data->>'employee_code'), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();
