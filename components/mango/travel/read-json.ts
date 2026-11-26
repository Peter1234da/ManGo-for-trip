/**
 * Read a JSON reply without letting a non-JSON one (the tunnel's own error page while the
 * local server is restarting, a proxy timeout) surface as "Unexpected token '<'" in the UI.
 */
export async function readJson<T = Record<string, unknown>>(response: Response): Promise<T & { error?: string }> {
  try { return await response.json() as T & { error?: string }; }
  catch { return { error: response.ok ? '服务返回的内容无法读取，请稍后重试。' : '服务暂时连不上，请稍后再试。' } as T & { error?: string }; }
}
