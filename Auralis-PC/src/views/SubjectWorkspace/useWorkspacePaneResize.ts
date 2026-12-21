import { ref } from 'vue'

export function useWorkspacePaneResize() {
  const tier2Width = ref(25)
  const rightWidth = ref(25)
  const isResizing = ref(false)
  let activeResizeCleanup: (() => void) | null = null

  const stopActiveResize = () => {
    activeResizeCleanup?.()
  }

  const beginPaneResize = (e: MouseEvent, onDrag: (deltaPercent: number) => void) => {
    e.preventDefault()
    stopActiveResize()
    const containerEl = document.querySelector('.workspace-container')
    const containerWidth = containerEl ? containerEl.getBoundingClientRect().width : window.innerWidth
    if (containerWidth <= 0) return
    isResizing.value = true
    const startX = e.clientX
    const onMove = (ev: MouseEvent) => {
      const deltaPercent = ((ev.clientX - startX) / containerWidth) * 100
      onDrag(deltaPercent)
    }
    const cleanup = () => {
      if (activeResizeCleanup === cleanup) {
        activeResizeCleanup = null
      }
      isResizing.value = false
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', cleanup)
      window.removeEventListener('blur', cleanup)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    activeResizeCleanup = cleanup
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', cleanup)
    window.addEventListener('blur', cleanup)
  }

  const startResizeLeft = (e: MouseEvent) => {
    const startW = tier2Width.value
    beginPaneResize(e, (deltaPercent) => {
      tier2Width.value = Math.max(15, Math.min(45, startW + deltaPercent))
    })
  }

  const startResizeRight = (e: MouseEvent) => {
    const startW = rightWidth.value
    beginPaneResize(e, (deltaPercent) => {
      rightWidth.value = Math.max(15, Math.min(45, startW - deltaPercent))
    })
  }

  return {
    tier2Width,
    rightWidth,
    isResizing,
    stopActiveResize,
    startResizeLeft,
    startResizeRight,
  }
}
