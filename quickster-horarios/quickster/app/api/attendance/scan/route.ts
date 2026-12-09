import { NextRequest, NextResponse } from "next/server";
import { createServerClientWithToken, createAdminClient } from "@/lib/supabaseAdmin";
import { verifyQrToken } from "@/lib/qrToken";
import { getSchedule } from "@/lib/schedules";

export async function POST(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  const accessToken = authHeader?.replace("Bearer ", "");
  if (!accessToken) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }

  const { qrText, areaId, mode } = await req.json();
  if (!qrText || !areaId || (mode !== "entrada" && mode !== "salida")) {
    return NextResponse.json({ error: "Faltan datos." }, { status: 400 });
  }

  const supabase = createServerClientWithToken(accessToken);
  const { data: userData, error: userError } = await supabase.auth.getUser(accessToken);
  if (userError || !userData.user) {
    return NextResponse.json({ error: "Sesión inválida." }, { status: 401 });
  }

  // Confirmar que quien escanea es el administrador dueño de esta área
  const { data: area } = await supabase
    .from("areas")
    .select("id, name, admin_id, schedule_type")
    .eq("id", areaId)
    .single();

  if (!area) {
    return NextResponse.json({ error: "Área no encontrada." }, { status: 404 });
  }
  if (area.admin_id !== userData.user.id) {
    return NextResponse.json({ error: "No tienes permiso sobre esta área." }, { status: 403 });
  }

  // Validar la firma y vigencia del QR
  const check = verifyQrToken(qrText);
  if (!check.valid || !check.studentId) {
    return NextResponse.json(
      { error: "Código QR inválido o expirado. Pide al empleado que actualice su credencial." },
      { status: 400 }
    );
  }
  const employeeId = check.studentId;

  const admin = createAdminClient();

  const { data: employeeProfile } = await admin
    .from("profiles")
    .select("id, full_name, role")
    .eq("id", employeeId)
    .single();

  if (!employeeProfile || employeeProfile.role !== "empleado") {
    return NextResponse.json({ error: "Empleado no encontrado." }, { status: 404 });
  }

  // Confirmar que el empleado está inscrito en esta área
  const { data: enrollment } = await admin
    .from("area_employees")
    .select("employee_id")
    .eq("area_id", areaId)
    .eq("employee_id", employeeProfile.id)
    .maybeSingle();

  if (!enrollment) {
    return NextResponse.json(
      { error: `${employeeProfile.full_name} no está inscrito en "${area.name}".` },
      { status: 409 }
    );
  }

  // Usamos la fecha en la zona horaria de México (no la del servidor, que
  // corre en UTC) para que "hoy" no cambie de golpe a media tarde/noche.
  const now = new Date();
  const nowIso = now.toISOString();
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

  const schedule = getSchedule(area.schedule_type);

  // ¿Ya tiene una entrada hoy en esta área?
  const { data: existingToday } = await admin
    .from("attendance")
    .select("id, scanned_at, scanned_out_at")
    .eq("area_id", areaId)
    .eq("employee_id", employeeProfile.id)
    .eq("scanned_date", today)
    .maybeSingle();

  // Turno abierto (entrada sin salida) que todavía está dentro del horario
  // del área. En "Turno normal" solo cuenta el de hoy; en "Nocturno" y
  // "24 horas" puede ser de un día anterior (ej. entró ayer a las 8:00 y
  // sale hoy a las 8:00).
  let openShift: { id: string; scanned_at: string } | null = null;
  if (schedule.maxShiftHours === null) {
    if (existingToday && !existingToday.scanned_out_at) openShift = existingToday;
  } else {
    const since = new Date(now.getTime() - schedule.maxShiftHours * 60 * 60 * 1000).toISOString();
    const { data } = await admin
      .from("attendance")
      .select("id, scanned_at")
      .eq("area_id", areaId)
      .eq("employee_id", employeeProfile.id)
      .is("scanned_out_at", null)
      .gte("scanned_at", since)
      .order("scanned_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    openShift = data;
  }

  if (mode === "entrada") {
    if (existingToday) {
      return NextResponse.json(
        { error: `${employeeProfile.full_name} ya tiene su entrada registrada hoy. Usa el modo "Salida" si va de salida.` },
        { status: 409 }
      );
    }
    if (openShift) {
      return NextResponse.json(
        { error: `${employeeProfile.full_name} todavía tiene un turno abierto desde ${formatMx(openShift.scanned_at)}. Registra primero su salida.` },
        { status: 409 }
      );
    }

    const { error: insertError } = await admin.from("attendance").insert({
      area_id: areaId,
      employee_id: employeeProfile.id,
      scanned_by: userData.user.id,
      scanned_at: nowIso,
      scanned_date: today,
    });

    if (insertError) {
      if (insertError.code === "23505") {
        return NextResponse.json(
          { error: "Alguien más acaba de registrar esta entrada, intenta de nuevo." },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: "No se pudo registrar la entrada." }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      type: "entrada",
      employee: { id: employeeProfile.id, full_name: employeeProfile.full_name },
    });
  }

  // mode === "salida"
  if (!openShift) {
    if (existingToday?.scanned_out_at) {
      return NextResponse.json(
        { error: `${employeeProfile.full_name} ya tiene su salida registrada hoy.` },
        { status: 409 }
      );
    }
    const msg =
      schedule.maxShiftHours === null
        ? `${employeeProfile.full_name} no tiene entrada registrada hoy todavía.`
        : `${employeeProfile.full_name} no tiene ninguna entrada abierta en las últimas ${schedule.maxShiftHours} horas.`;
    return NextResponse.json({ error: msg }, { status: 409 });
  }

  const { error: updateError } = await admin
    .from("attendance")
    .update({ scanned_out_at: nowIso })
    .eq("id", openShift.id)
    .is("scanned_out_at", null);

  if (updateError) {
    return NextResponse.json({ error: "No se pudo registrar la salida." }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    type: "salida",
    employee: { id: employeeProfile.id, full_name: employeeProfile.full_name },
    scanned_at: openShift.scanned_at,
  });
}

function formatMx(iso: string) {
  return new Date(iso).toLocaleString("es-MX", {
    timeZone: "America/Mexico_City",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
