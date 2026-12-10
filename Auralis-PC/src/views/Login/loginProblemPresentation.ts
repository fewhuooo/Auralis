import { t, type Message } from '../../i18n.ts'
import type { ApiProblemDetails } from '../../api/protocol.ts'

export interface LoginProblemPresentation {
  fieldErrors: Record<string, string[]>
  actionError: string
}

const messages = {
  invalidCredentials: {
    'zh-CN': '用户名/邮箱或密码不正确。',
    en: 'Incorrect username/email or password.',
    ja: 'ユーザー名・メールアドレスまたはパスワードが正しくありません。',
  },
  invalidEmailCode: {
    'zh-CN': '邮箱验证码无效或已过期。',
    en: 'The email verification code is invalid or expired.',
    ja: 'メール認証コードが無効か、有効期限が切れています。',
  },
  invalidUsernameAt: {
    'zh-CN': '用户名不能包含 @ 字符。',
    en: 'Username must not contain @.',
    ja: 'ユーザー名に @ を含めることはできません。',
  },
  usernameRequired: {
    'zh-CN': '请输入用户名或邮箱。',
    en: 'Enter your username or email.',
    ja: 'ユーザー名またはメールアドレスを入力してください。',
  },
  passwordTooLong: {
    'zh-CN': '密码太长，请缩短后重试。',
    en: 'Password must not exceed 72 UTF-8 bytes.',
    ja: 'パスワードは 72 UTF-8 バイト以内にしてください。',
  },
  passwordRequirements: {
    'zh-CN': '密码至少 8 位，且包含大写字母、小写字母和符号。',
    en: 'Password must contain uppercase and lowercase letters and a symbol.',
    ja: 'パスワードには大文字・小文字・記号を含めてください。',
  },
  usernameTaken: {
    'zh-CN': '该用户名已被注册。',
    en: 'This username is already registered.',
    ja: 'このユーザー名はすでに登録されています。',
  },
  accountTaken: {
    'zh-CN': '用户名或邮箱已被注册。',
    en: 'This username or email is already registered.',
    ja: 'このユーザー名またはメールアドレスはすでに登録されています。',
  },
  emailServiceUnavailable: {
    'zh-CN': '邮箱验证服务暂不可用，请稍后重试。',
    en: 'Email verification service is unavailable. Try again later.',
    ja: 'メール認証サービスは現在利用できません。しばらくしてからもう一度お試しください。',
  },
  rateLimited: {
    'zh-CN': '操作过于频繁，请稍后再试。',
    en: 'Too many requests. Try again later.',
    ja: 'リクエストが多すぎます。しばらくしてからもう一度お試しください。',
  },
  invalidInput: {
    'zh-CN': '输入内容有误，请检查后重试。',
    en: 'Please check your input and try again.',
    ja: '入力内容をご確認のうえ、もう一度お試しください。',
  },
  networkUnavailable: {
    'zh-CN': '无法连接服务器，请检查网络或服务地址后重试。',
    en: 'Unable to reach the server. Check your connection and try again.',
    ja: 'サーバーに接続できません。ネットワーク接続をご確認のうえ、もう一度お試しください。',
  },
  serviceUnavailable: {
    'zh-CN': '服务暂不可用，请稍后重试。',
    en: 'The service is temporarily unavailable. Try again later.',
    ja: 'サービスは一時的に利用できません。しばらくしてからもう一度お試しください。',
  },
  failed: {
    'zh-CN': '操作失败，请重试。',
    en: 'Something went wrong. Try again.',
    ja: '操作に失敗しました。もう一度お試しください。',
  },
  separator: { 'zh-CN': '；', en: '; ', ja: '；' },
} satisfies Record<string, Message>

const knownServerMessages: Record<string, Message> = {
  'The email verification code is invalid or expired': messages.invalidEmailCode,
  'Username must not contain @': messages.invalidUsernameAt,
  'Username is required': messages.usernameRequired,
  'Password must not exceed 72 UTF-8 bytes': messages.passwordTooLong,
  'Password must contain uppercase and lowercase letters and a symbol': messages.passwordRequirements,
  'Invalid credentials': messages.invalidCredentials,
  'Username is already registered': messages.usernameTaken,
  'Username or email is already registered': messages.accountTaken,
  'Account email delivery is unavailable': messages.emailServiceUnavailable,
  'Request validation failed': messages.invalidInput,
}

export function formatLoginProblem(
  problem: ApiProblemDetails,
  normalizedFieldErrors: Record<string, string[]>,
  summarizedFieldErrors: string,
): LoginProblemPresentation {
  const fieldErrors = localizeFieldErrors(normalizedFieldErrors)
  const fieldSummary = Object.values(fieldErrors).flat().join(t(messages.separator))
  if (fieldSummary) {
    return { fieldErrors, actionError: fieldSummary }
  }

  const localizedSummary = localizeSummary(summarizedFieldErrors)
  if (localizedSummary) {
    return { fieldErrors, actionError: localizedSummary }
  }

  return {
    fieldErrors,
    actionError: resolveActionError(problem),
  }
}

function translateKnownText(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const matched = knownServerMessages[trimmed]
  return matched ? t(matched) : null
}

function localizeFieldErrors(normalized: Record<string, string[]>): Record<string, string[]> {
  const localized: Record<string, string[]> = {}
  for (const [field, entries] of Object.entries(normalized)) {
    const next: string[] = []
    for (const raw of entries) {
      const trimmed = raw.trim()
      if (!trimmed) continue
      const message = translateKnownText(trimmed) ?? trimmed
      if (!next.includes(message)) next.push(message)
    }
    if (next.length > 0) localized[field] = next
  }
  return localized
}

function localizeSummary(summary: string): string {
  const trimmed = summary.trim()
  if (!trimmed) return ''
  const direct = translateKnownText(trimmed)
  if (direct) return direct

  return trimmed
    .split('；')
    .map((part) => {
      const segment = part.trim()
      if (!segment) return ''
      return translateKnownText(segment) ?? segment
    })
    .filter(Boolean)
    .join(t(messages.separator))
}

function resolveActionError(problem: ApiProblemDetails): string {
  const code = typeof problem.code === 'string' ? problem.code.trim().toUpperCase() : ''
  const detail = typeof problem.detail === 'string' ? problem.detail.trim() : ''

  if (code === 'UNAUTHENTICATED' || problem.status === 401) {
    return t(messages.invalidCredentials)
  }
  if (code === 'MUTATION_REJECTED' || problem.status === 409) {
    return detail === 'Username is already registered'
      ? t(messages.usernameTaken)
      : t(messages.accountTaken)
  }
  if (code === 'SERVICE_UNAVAILABLE' || problem.status === 503) {
    return detail === 'Account email delivery is unavailable'
      ? t(messages.emailServiceUnavailable)
      : t(messages.serviceUnavailable)
  }
  if (code === 'RATE_LIMITED' || problem.status === 429) {
    return t(messages.rateLimited)
  }
  if (code === 'VALIDATION_FAILED' || problem.status === 400) {
    return translateKnownText(detail) ?? (detail || t(messages.invalidInput))
  }
  if (problem.status === 0) {
    return t(messages.networkUnavailable)
  }
  if (problem.status >= 500) {
    return t(messages.serviceUnavailable)
  }
  return translateKnownText(detail) ?? (detail || problem.title || t(messages.failed))
}
