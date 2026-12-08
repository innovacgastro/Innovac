import crypto from "crypto";

// El QR del alumno no es un ID fijo: es un token firmado que cambia cada
// 5 minutos. Así, una captura de pantalla del QR deja de servir casi de
// inmediato y nadie puede "prestar" su asistencia con una foto vieja.

export const WINDOW_MS = 5 * 60 * 1000; // 5 minutos

function secret() {
  const s = process.env.QR_SECRET;
  if (!s) throw new Error("Falta configurar QR_SECRET en las variables de entorno.");
  return s;
}

function sign(payload: string) {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function currentWindow(now = Date.now()) {
  return Math.floor(now / WINDOW_MS);
}

// Genera el texto que se codifica dentro del QR del alumno
export function generateQrToken(studentId: string, window = currentWindow()) {
  const payload = `${studentId}.${window}`;
  const signature = sign(payload);
  return `${payload}.${signature}`;
}

// Milisegundos que faltan para que el token actual expire (para el contador)
export function msUntilNextWindow(now = Date.now()) {
  return WINDOW_MS - (now % WINDOW_MS);
}

// --- QR permanente (para imprimir en credenciales) ---------------------
// A diferencia del QR rotativo, este NO expira — pensado para áreas donde
// se imprime el código una sola vez (ej. cafeterías) y se reutiliza.
// Usa la palabra fija "perm" en vez de un número de ventana de tiempo,
// así nunca coincide por accidente con un token rotativo.

export function generatePermanentQrToken(studentId: string) {
  const payload = `${studentId}.perm`;
  const signature = sign(payload);
  return `${payload}.${signature}`;
}

// Valida un token escaneado por el administrador — reconoce tanto el QR
// rotativo (ventana de 5 min) como el QR permanente, sin que se puedan
// confundir entre sí.
export function verifyQrToken(token: string): { valid: boolean; studentId?: string } {
  const parts = token.split(".");
  if (parts.length !== 3) return { valid: false };

  const [studentId, windowOrPerm, signature] = parts;
  if (!studentId) return { valid: false };

  const payload = `${studentId}.${windowOrPerm}`;
  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false };
  }

  if (windowOrPerm === "perm") {
    // QR permanente: firma válida es suficiente, no expira.
    return { valid: true, studentId };
  }

  // QR rotativo: además debe caer en la ventana actual o la anterior.
  const window = Number(windowOrPerm);
  if (Number.isNaN(window)) return { valid: false };

  const now = currentWindow();
  const validWindows = [now, now - 1];
  if (!validWindows.includes(window)) return { valid: false };

  return { valid: true, studentId };
}
