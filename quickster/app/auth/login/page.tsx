"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase";

export default function LoginPage() {
  const router = useRouter();
  const supabase = createClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const { data: signInData, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setLoading(false);
      setError(loginErrorMessage(error.message));
      return;
    }

    const userId = signInData.user?.id;
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", userId)
      .maybeSingle();

    // Sin perfil, las páginas de administrador/empleado regresan al login
    // y parecería que "no pasa nada". Mejor avisar con claridad.
    if (!profile) {
      await supabase.auth.signOut();
      setLoading(false);
      setError(
        profileError
          ? `No se pudo leer tu perfil: ${profileError.message}${profileError.code ? ` (código ${profileError.code})` : ""}`
          : "Tu cuenta existe pero no tiene perfil (rol) en la base de datos. Pide al administrador del sistema que lo cree en Supabase."
      );
      return;
    }

    router.push(profile.role === "administrador" ? "/admin" : "/employee");
    router.refresh();
  }

  return (
    <div className="shell" style={{ maxWidth: 400, paddingTop: 80 }}>
      <div className="brand" style={{ marginBottom: 28 }}>
        <span className="mark">QR</span> Quickster
      </div>

      <h1 style={{ fontSize: 24, marginBottom: 6 }}>Iniciar sesión</h1>
      <p style={{ color: "var(--ink-soft)", fontSize: 14, marginBottom: 24 }}>
        Entra con tu correo y contraseña.
      </p>

      <form onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="email">Correo</label>
          <input
            id="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="tu@correo.com"
          />
        </div>

        <div className="field">
          <label htmlFor="password">Contraseña</label>
          <input
            id="password"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />
        </div>

        {error && <p className="error-text">{error}</p>}

        <button type="submit" className="btn" disabled={loading} style={{ width: "100%" }}>
          {loading ? "Entrando…" : "Entrar"}
        </button>
      </form>

      <p style={{ marginTop: 20, fontSize: 14, color: "var(--ink-soft)" }}>
        ¿No tienes cuenta? <Link href="/auth/register" style={{ color: "var(--gold)" }}>Regístrate</Link>
      </p>
    </div>
  );
}

// Traduce el error real de Supabase en vez de decir siempre "incorrecto",
// para saber si es la contraseña, un correo sin confirmar u otra cosa.
function loginErrorMessage(msg: string) {
  const m = msg.toLowerCase();
  if (m.includes("email not confirmed")) {
    return "Tu correo todavía no está confirmado. Revisa tu bandeja de entrada (y spam) y abre el enlace de confirmación que te mandamos.";
  }
  if (m.includes("invalid login credentials")) {
    return "Correo o contraseña incorrectos.";
  }
  if (m.includes("rate limit") || m.includes("too many")) {
    return "Demasiados intentos. Espera unos minutos y vuelve a intentar.";
  }
  if (m.includes("fetch") || m.includes("network")) {
    return "No se pudo conectar con el servidor. Revisa tu internet o la configuración de Supabase.";
  }
  return `No se pudo iniciar sesión: ${msg}`;
}
