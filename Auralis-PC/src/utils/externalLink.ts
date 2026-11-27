/** Validates external URLs strictly against HTTP(S) protocols to block unsafe scheme navigation. */
export function isSafeExternalHttpUrl(rawUrl: string): string | null {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    return parsed.toString()
  } catch {
    return null
  }
}

/** Opens a validated external HTTP(S) URL in a new window with noopener/noreferrer isolation. */
export function openSafeExternalUrl(rawUrl: string): boolean {
  const safeUrl = isSafeExternalHttpUrl(rawUrl)
  if (!safeUrl || typeof window === 'undefined' || typeof window.open !== 'function') {
    return false
  }
  const opened = window.open(safeUrl, '_blank', 'noopener,noreferrer')
  if (opened) {
    opened.opener = null
  }
  return true
}
