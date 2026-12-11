import { createNotifier } from 'statocysts'

/**
 * Server酱 Max 直发：填 scmax://scx-<uid>-<24位Key>
 * 从 Key 反推专属域名 https://<uid>.max.ft07.com，避免 host_mismatch
 */
const SCMAX_PREFIX = 'scmax://'

function resolveScMax(target: string) {
  const key = target.slice(SCMAX_PREFIX.length).replace(/\/+$/, '')
  const matched = /^scx-(\d+)-[A-Za-z0-9]+$/.exec(key)
  if (!matched) {
    throw new TypeError('Invalid Server酱 Max key: expected scx-<uid>-<24位base62>')
  }
  return { key, url: `https://${matched[1]}.max.ft07.com/v1/send` }
}

async function sendScMax(target: string, title: string, desp: string) {
  const { key, url } = resolveScMax(target)
  // /v1/send 的 desp 上限 32 KB（按 UTF-8 字节计），超出会返回 400 invalid_body
  const safeDesp = new TextEncoder().encode(desp).length > 32 * 1024
    ? `${desp.slice(0, 9000)}\n\n…（内容过长已截断）`
    : desp
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({ title, desp: safeDesp }),
  })
  if (!response.ok) {
    // 不回显 url / key，避免 Secret 进入日志
    throw new Error(`Server酱 Max 推送失败: HTTP ${response.status}`)
  }
}

export function toArray<T>(value: T | T[]): T[] {
  return Array.isArray(value) ? value : [value]
}

export interface CreateMessageCollectorOptions {
  notificationUrls?: string | string[]
  onError?: () => void
}

export interface CollectOptions {
  output?: boolean // Whether to output to console (default: false)
  isError?: boolean // Whether this is an error message (default: false)
}

export interface MessageCollector {
  // Console only (不收集到通知)
  log: (message: string) => void
  error: (message: string) => void

  // Notification only (不输出到控制台)
  notify: (message: string) => void
  notifyError: (message: string) => void

  // Console + Notification (同时输出和收集)
  info: (message: string) => void
  infoError: (message: string) => void

  // Utility
  push: () => Promise<void>
  hasError: () => boolean

  /** @deprecated Use notify(), info(), or notifyError() instead */
  collect: (message: string, options?: CollectOptions) => void
}

export function createMessageCollector(options: CreateMessageCollectorOptions): MessageCollector {
  const messages: string[] = []
  let hasError = false

  const log = (message: string) => {
    console.log(message)
  }

  const error = (message: string) => {
    console.error(message)
    hasError = true
  }

  // Notification only methods
  const notify = (message: string) => {
    messages.push(message)
  }

  const notifyError = (message: string) => {
    messages.push(message)
    hasError = true
  }

  // Combined methods (Console + Notification)
  const info = (message: string) => {
    console.log(message)
    messages.push(message)
  }

  const infoError = (message: string) => {
    console.error(message)
    messages.push(message)
    hasError = true
  }

  /** @deprecated Use notify(), info(), or notifyError() instead */
  const collect = (message: string, opts: CollectOptions = {}) => {
    const { output = false, isError = false } = opts

    // Add to notification messages
    messages.push(message)

    // Output to console if requested
    if (output) {
      console[isError ? 'error' : 'log'](message)
    }

    // Mark as error if needed
    if (isError) {
      hasError = true
    }
  }

  const push = async () => {
    const title = '【森空岛每日签到】'
    const content = messages.join('\n\n')
    // getSplitByComma 不 trim、不过滤空串，这里兜底清理一次
    const urls = options.notificationUrls
      ? toArray(options.notificationUrls).map(url => url.trim()).filter(Boolean)
      : []

    if (urls.length > 0) {
      const scMaxTargets = urls.filter(url => url.startsWith(SCMAX_PREFIX))
      const statoTargets = urls.filter(url => !url.startsWith(SCMAX_PREFIX))

      const pending: Promise<void>[] = statoTargets.length > 0
        ? [createNotifier(statoTargets).send({ title, body: content })]
        : []
      pending.push(...scMaxTargets.map(url => sendScMax(url, title, content)))

      // 单个渠道失败不影响其他渠道，也不让通知失败拖垮签到任务
      const results = await Promise.allSettled(pending)
      for (const result of results) {
        if (result.status === 'rejected') {
          console.error('[notify] send failed:', result.reason)
          hasError = true
        }
      }
    }

    // Exit with error if any error occurred
    if (hasError && options.onError) {
      options.onError()
    }
  }

  return { log, error, notify, notifyError, info, infoError, collect, push, hasError: () => hasError } as const
}
