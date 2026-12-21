import { locale, t } from '@/i18n'
import { messages } from './workspaceMessages'

export const timeAgo = (iso: string): string => {
  if (!iso) return ''
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 1) return t(messages.justNow)
  const formatter = new Intl.RelativeTimeFormat(locale.value, { style: 'short' })
  if (m < 60) return formatter.format(-m, 'minute')
  const h = Math.floor(m / 60)
  if (h < 24) return formatter.format(-h, 'hour')
  return Number.isFinite(h) ? formatter.format(-Math.floor(h / 24), 'day') : ''
}
