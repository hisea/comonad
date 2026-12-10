export type Result<T, E = Error> =
  | { ok: true; value: T }
  | { ok: false; error: E };

export async function fetchJson<T>(url: string): Promise<Result<T>> {
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) return { ok: false, error: new Error(`HTTP ${response.status}`) };
    return { ok: true, value: (await response.json()) as T };
  } catch (error) {
    return { ok: false, error: error as Error };
  }
}
