/**
 * The WebExtension API. Firefox and Safari provide `browser` (promise-based); Chrome provides `chrome`, which returns
 * promises too in Manifest V3. Types come from @types/chrome, the shared subset all three implement.
 */
type Api = typeof chrome
const g = globalThis as unknown as { browser?: Api; chrome?: Api }
export const ext: Api = g.browser ?? g.chrome!

/** True in Chrome and other Chromium browsers (which have chrome.sidePanel). */
export const hasSidePanel = () => !!(ext as unknown as { sidePanel?: unknown }).sidePanel

/** Firefox's sidebar, the counterpart of Chrome's side panel. */
export const firefoxSidebar = () =>
  (ext as unknown as { sidebarAction?: { open(): Promise<void> } }).sidebarAction ?? null

/** `runtime.sendMessage` that turns `{ error }` replies back into exceptions. */
export async function send<T = unknown>(message: unknown): Promise<T> {
  const reply = await ext.runtime.sendMessage(message) as { ok: true; value: T } | { ok: false; error: string; code?: string } | undefined
  if (!reply) throw new Error('VaultSpec Pass isn’t responding. Reload the extension and try again.')
  if (!reply.ok) throw Object.assign(new Error(reply.error), { code: reply.code })
  return reply.value
}
