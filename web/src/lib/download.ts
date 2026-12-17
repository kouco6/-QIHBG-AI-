export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_')
}

export function downloadBlob(name: string, body: string | Blob, type = 'application/json') {
  const blob = typeof body === 'string' ? new Blob([body], { type }) : body
  const link = document.createElement('a')
  link.download = safeFileName(name)
  const url = URL.createObjectURL(blob)
  try {
    link.href = url
    link.click()
  } finally {
    // 浏览器开始读取后再释放，即便 click 抛错也要回收。
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

export function downloadText(name: string, body: string, type = 'text/plain;charset=utf-8') {
  downloadBlob(name, body, type)
}

export function downloadJson(name: string, value: unknown, type = 'application/json') {
  downloadText(name, JSON.stringify(value, null, 2), type)
}
