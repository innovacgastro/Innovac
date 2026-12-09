// Tipos de horario que puede tener un área / sucursal.
// Lo usan tanto las páginas (para mostrar opciones) como el servidor
// (para decidir hasta cuándo se puede registrar la salida de un turno).

export type ScheduleType = "normal" | "nocturno" | "24h";

export const SCHEDULE_TYPES: {
  value: ScheduleType;
  label: string;
  description: string;
  // Horas máximas desde la entrada en las que todavía se acepta la salida.
  // null = la salida tiene que ser el mismo día de la entrada.
  maxShiftHours: number | null;
}[] = [
  {
    value: "normal",
    label: "Turno normal (mismo día)",
    description: "Entran y salen el mismo día. La salida debe registrarse antes de medianoche.",
    maxShiftHours: null,
  },
  {
    value: "nocturno",
    label: "Turno nocturno (cruza medianoche)",
    description: "Entran de noche y salen al día siguiente. Se acepta la salida hasta 16 horas después de la entrada.",
    maxShiftHours: 16,
  },
  {
    value: "24h",
    label: "Turno de 24 horas",
    description: "Guardias de 24 horas seguidas. Se acepta la salida hasta 30 horas después de la entrada (incluye margen por si salen tarde).",
    maxShiftHours: 30,
  },
];

export function getSchedule(type: string | null | undefined) {
  return SCHEDULE_TYPES.find((s) => s.value === type) ?? SCHEDULE_TYPES[0];
}
