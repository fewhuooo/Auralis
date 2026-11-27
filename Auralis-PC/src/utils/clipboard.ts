/** Copies plain text reliably across secure contexts and HTTP LAN origins while preserving selection ranges. */
export async function copyTextSafely(text: string): Promise<boolean> {
  if (!text) return false
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof window !== 'undefined' && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall back to execCommand when Clipboard API permission is denied.
    }
  }
  if (typeof document === 'undefined' || !document.body) return false
  const prevFocused = document.activeElement as HTMLElement | null
  const selection = typeof window !== 'undefined' ? window.getSelection() : null
  const savedRanges: Range[] = []
  if (selection && selection.rangeCount > 0) {
    for (let i = 0; i < selection.rangeCount; i += 1) {
      savedRanges.push(selection.getRangeAt(i).cloneRange())
    }
  }
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', 'true')
  textarea.style.position = 'fixed'
  textarea.style.top = '-9999px'
  textarea.style.left = '-9999px'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  textarea.setSelectionRange(0, textarea.value.length)
  let copied = false
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  } finally {
    document.body.removeChild(textarea)
    if (selection) {
      selection.removeAllRanges()
      for (const range of savedRanges) {
        selection.addRange(range)
      }
    }
    prevFocused?.focus?.()
  }
  return copied
}
