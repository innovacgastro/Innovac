-- ==========================================================
-- Quickster · migración: tipo de horario por área
-- Si tu base de datos YA existe, corre SOLO este archivo en
-- Supabase → SQL Editor → Run. (No borra ni cambia datos existentes;
-- todas las áreas actuales quedan como "Turno normal".)
-- ==========================================================

alter table public.areas
  add column if not exists schedule_type text not null default 'normal';

alter table public.areas
  drop constraint if exists areas_schedule_type_check;

alter table public.areas
  add constraint areas_schedule_type_check
  check (schedule_type in ('normal', 'nocturno', '24h'));

-- Acelera la búsqueda del turno abierto de un empleado al registrar su salida
create index if not exists attendance_open_shift_idx
  on public.attendance (area_id, employee_id, scanned_at desc)
  where scanned_out_at is null;
