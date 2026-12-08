import { NextRequest, NextResponse } from "next/server";
import { createServerClientWithToken, createAdminClient } from "@/lib/supabaseAdmin";
import { generatePermanentQrToken } from "@/lib/qrToken";

// Genera el QR permanente de un empleado para imprimir en su credencial.
// Solo lo puede pedir un administrador que tenga a ese empleado inscrito
// en alguna de sus áreas — así nadie puede generar credenciales de gente
// que no le corresponde.
export async function POST(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  const accessToken = authHeader?.replace("Bearer ", "");
  if (!accessToken) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }

  const { employeeId } = await req.json();
  if (!employeeId) {
    return NextResponse.json({ error: "Falta el empleado." }, { status: 400 });
  }

  const supabase = createServerClientWithToken(accessToken);
  const { data: userData, error: userError } = await supabase.auth.getUser(accessToken);
  if (userError || !userData.user) {
    return NextResponse.json({ error: "Sesión inválida." }, { status: 401 });
  }

  const { data: adminProfile } = await supabase
    .from("profiles")
    .select("id, role")
    .eq("id", userData.user.id)
    .single();

  if (!adminProfile || adminProfile.role !== "administrador") {
    return NextResponse.json({ error: "Solo un administrador puede generar credenciales." }, { status: 403 });
  }

  const admin = createAdminClient();

  // ¿Este empleado está inscrito en alguna área de este administrador?
  const { data: relation } = await admin
    .from("area_employees")
    .select("area_id, areas!inner(admin_id)")
    .eq("employee_id", employeeId)
    .eq("areas.admin_id", adminProfile.id)
    .limit(1)
    .maybeSingle();

  if (!relation) {
    return NextResponse.json(
      { error: "Ese empleado no está inscrito en ninguna de tus áreas." },
      { status: 403 }
    );
  }

  const token = generatePermanentQrToken(employeeId);
  return NextResponse.json({ token });
}
