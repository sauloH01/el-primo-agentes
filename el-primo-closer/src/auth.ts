/**
 * Comprobación de secretos compartidos entre los Workers de EL PRIMO.
 *
 * - Falla cerrado: si el secreto esperado no está configurado, NADIE pasa
 *   (antes, con el secreto vacío, la ruta quedaba abierta).
 * - Comparación en tiempo constante: se comparan los SHA-256 de ambos valores
 *   con crypto.subtle.timingSafeEqual, así no se filtra ni el contenido ni el largo.
 */
const enc = new TextEncoder();

async function sha256(valor: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", enc.encode(valor));
}

export async function secretoCoincide(recibido: string | null | undefined, esperado: string | undefined): Promise<boolean> {
  if (!esperado) return false;
  const [a, b] = await Promise.all([sha256(recibido ?? ""), sha256(esperado)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

/** Devuelve una respuesta 403 si la petición no trae el X-Secret correcto; null si pasa. */
export async function exigirSecreto(req: Request, esperado: string | undefined): Promise<Response | null> {
  if (await secretoCoincide(req.headers.get("X-Secret"), esperado)) return null;
  return new Response("Unauthorized", { status: 403 });
}
