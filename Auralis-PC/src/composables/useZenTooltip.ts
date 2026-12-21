import { computed, ref } from 'vue'

export type ZenTooltipPlacement = 'top' | 'bottom'

export interface ZenTooltipState {
  key: string
  text: string
  left: number
  top: number
  placement: ZenTooltipPlacement
}

export interface UseZenTooltipOptions {
  maxWidth?: number
}

export function useZenTooltip(options: UseZenTooltipOptions = {}) {
  const maxWidth = options.maxWidth ?? 250
  const zenTooltip = ref<ZenTooltipState | null>(null)

  const hideZenTooltip = () => {
    zenTooltip.value = null
  }

  const showZenTooltip = (
    event: Event,
    key: string,
    text: string,
    preferredPlacement: ZenTooltipPlacement = 'top',
  ) => {
    const el = event.currentTarget as HTMLElement | null
    if (!el || typeof el.getBoundingClientRect !== 'function' || typeof window === 'undefined') return
    const rect = el.getBoundingClientRect()
    const halfWidth = maxWidth / 2
    const viewportWidth = window.innerWidth || 1280
    const clampedCenter = Math.min(
      Math.max(rect.left + rect.width / 2, halfWidth + 12),
      Math.max(halfWidth + 12, viewportWidth - halfWidth - 12),
    )
    const placement: ZenTooltipPlacement = preferredPlacement === 'top' && rect.top < 72 ? 'bottom' : preferredPlacement
    zenTooltip.value = {
      key,
      text,
      left: clampedCenter,
      top: placement === 'bottom' ? rect.bottom + 8 : rect.top - 8,
      placement,
    }
  }

  const zenTooltipStyle = computed(() => {
    if (!zenTooltip.value) return undefined
    return {
      left: `${zenTooltip.value.left}px`,
      top: `${zenTooltip.value.top}px`,
    }
  })

  return {
    zenTooltip,
    zenTooltipStyle,
    hideZenTooltip,
    showZenTooltip,
  }
}
