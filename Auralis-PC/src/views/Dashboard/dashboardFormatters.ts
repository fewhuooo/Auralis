import { locale, t } from '@/i18n'

const FILE_EXTENSION_SUFFIX_PATTERN = /\.(pdf|docx?|pptx?|md|txt|csv|xlsx?|png|jpe?g|webp)$/i

export function splitContinueItemTitle(
  title: string,
  kind: 'file' | 'subject',
): { baseTitle: string; badgeText: string } {
  if (kind === 'subject') {
    return {
      baseTitle: title,
      badgeText: t({ 'zh-CN': '学科', en: 'SUBJECT', ja: '科目' }),
    }
  }
  const trimmed = title.trim()
  const match = FILE_EXTENSION_SUFFIX_PATTERN.exec(trimmed)
  if (match) {
    const baseTitle = trimmed.slice(0, match.index).trim()
    if (baseTitle) {
      return {
        baseTitle,
        badgeText: match[1].toUpperCase(),
      }
    }
  }
  return {
    baseTitle: title,
    badgeText: 'FILE',
  }
}

export function formatTodoDisplayTitle(title: string, subject?: string): string {
  const trimmedTitle = title.trim()
  const trimmedSubject = subject?.trim() ?? ''
  if (!trimmedTitle || !trimmedSubject) return title
  const escaped = trimmedSubject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const prefixPattern = new RegExp(`^(?:${escaped}\\s*[:：]|\\[\\s*${escaped}\\s*\\]|【\\s*${escaped}\\s*】)\\s*`)
  const stripped = trimmedTitle.replace(prefixPattern, '').trim()
  return stripped || title
}

export function formatRelativeMs(timestampMs: number): string {
  if (!timestampMs) return ''
  const diffMins = Math.max(0, Math.floor((Date.now() - timestampMs) / 60_000))
  if (diffMins < 1) return t({ 'zh-CN': '刚刚', en: 'Just now', ja: 'たった今' })
  if (diffMins < 60) return t({ 'zh-CN': '{count} 分钟前', en: '{count}m ago', ja: '{count}分前' }, { count: diffMins })
  const hours = Math.floor(diffMins / 60)
  if (hours < 24) return t({ 'zh-CN': '{count} 小时前', en: '{count}h ago', ja: '{count}時間前' }, { count: hours })
  return t({ 'zh-CN': '{count} 天前', en: '{count}d ago', ja: '{count}日前' }, { count: Math.floor(hours / 24) })
}

export function formatTaskDue(dueAt?: string): string {
  if (!dueAt) return ''
  const d = new Date(dueAt)
  if (Number.isNaN(d.getTime())) return ''
  return t(
    { 'zh-CN': '{date} 截止', en: 'Due {date}', ja: '期限 {date}' },
    { date: new Intl.DateTimeFormat(locale.value, { month: 'numeric', day: 'numeric' }).format(d) },
  )
}
