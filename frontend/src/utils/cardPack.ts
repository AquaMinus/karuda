import type JSZip from 'jszip'
import type { Card } from '../api/types'
import { HttpError, api } from '../api/client'

/**
 * 卡片牌包导出/导入（P2，jszip 动态加载不进主包）。
 * 导出：manifest.json + 每卡 cover/音频二进制；导入：解析后走现有
 * create/addAudio API（服务端 magic bytes 嗅探格式，无需 mime）。
 * 导入一律 is_shared=false（安全默认，导入后再自行公开）。
 */
export interface PackAudio {
  file: string
  hint: string
  duration: number
}
export interface PackCard {
  display_text: string
  series: string
  tags: string
  cover?: string
  audios: PackAudio[]
}
interface PackManifest {
  version: 1
  cards: PackCard[]
}
export interface PackProgress {
  stage: 'parsing' | 'uploading' | 'linking'
  done: number
  total: number
  failed: number
}

/** 遇到限流（429）或临时网络抖动时自动退避重试，避免大包中途断流 */
export async function withUploadRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      const retryable =
        (err instanceof HttpError && (err.status === 429 || err.status >= 500)) ||
        err instanceof TypeError
      if (!retryable || attempt >= maxRetries) throw err
      await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)))
    }
  }
}

/** 安全加载大体积 .zip：先让出 1 帧渲染解析提示，并转换内存不足异常为可读提示 */
export async function loadPackZip(
  file: File,
  onProgress?: (p: PackProgress) => void,
): Promise<JSZip> {
  onProgress?.({ stage: 'parsing', done: 0, total: 0, failed: 0 })
  await new Promise(resolve => setTimeout(resolve, 0))
  const JSZipCtor = (await import('jszip')).default
  try {
    return await JSZipCtor.loadAsync(file)
  } catch (err) {
    if (err instanceof RangeError) {
      throw new Error('压缩包过大或浏览器内存不足，请拆分后分批导入')
    }
    throw err
  }
}

/** 查找并解析 zip 内的 manifest.json（兼容解压后重压缩的多一层目录前缀） */
export async function readPackManifest<T>(zip: JSZip, invalidLabel: string): Promise<{ manifest: T; basePrefix: string }> {
  let mf = zip.file('manifest.json')
  let basePrefix = ''
  if (!mf) {
    const nested = zip.file(/(?:^|\/)manifest\.json$/)
      .filter(f => !f.dir && !f.name.startsWith('__MACOSX/'))
      .sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0]
    if (!nested) throw new Error(`${invalidLabel}：缺少 manifest.json`)
    mf = nested
    const slash = nested.name.lastIndexOf('/')
    basePrefix = slash >= 0 ? nested.name.slice(0, slash + 1) : ''
  }
  const manifest = JSON.parse(await mf.async('string')) as T
  return { manifest, basePrefix }
}

/** 从 zip 单卡条目提取媒体并建卡（cardPack/deckPack 共用） */
export async function uploadPackCard(zip: JSZip, entry: PackCard, basePrefix = ''): Promise<number | null> {
  const resolveEntry = (relPath: string) => zip.file(`${basePrefix}${relPath}`) ?? zip.file(relPath)
  const first = entry.audios?.[0]
  const audioBlob = first ? await resolveEntry(first.file)?.async('blob') : null
  if (!audioBlob) return null

  const fd = new FormData()
  fd.append('audio', new File([audioBlob], 'a0'))
  fd.append('audio_duration', String(first.duration ?? 0))
  const coverBlob = entry.cover ? await resolveEntry(entry.cover)?.async('blob') : await placeholderCover()
  if (coverBlob) fd.append('cover', new File([coverBlob], 'cover'))
  fd.append('display_text', entry.display_text || '—')
  fd.append('series', entry.series || '')
  fd.append('tags', entry.tags || '')
  fd.append('is_shared', 'false')
  if (first.hint) fd.append('hint_text', first.hint)

  const card = await withUploadRetry(() => api.cards.create(fd))
  for (let j = 1; j < entry.audios.length; j++) {
    const a = entry.audios[j]
    const blob = await resolveEntry(a.file)?.async('blob')
    if (!blob) continue
    const afd = new FormData()
    afd.append('audio', new File([blob], `a${j}`))
    afd.append('audio_duration', String(a.duration ?? 0))
    if (a.hint) afd.append('hint_text', a.hint)
    await withUploadRetry(() => api.cards.addAudio(card.id, afd))
  }
  return card.id
}

async function fetchBlob(url: string): Promise<Blob | null> {
  try {
    const resp = await fetch(url)
    return resp.ok ? await resp.blob() : null
  } catch {
    return null
  }
}

/** 占位封面底色：canvas 无法消费 CSS 类，运行时从设计 token 解析（var 引用，禁止字面量色值） */
function placeholderFill(): string {
  const css = getComputedStyle(document.documentElement)
  return `rgb(${css.getPropertyValue('--color-ink-deep').trim()})`
}

/** 1×1 深色占位 PNG（后端封面必填；无封面卡导出后重导入兜底）——cardPack/deckPack 共用 */
export async function placeholderCover(): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = 2
  canvas.height = 3
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = placeholderFill()
    ctx.fillRect(0, 0, 2, 3)
  }
  // canvas.toBlob 为回调式 API，且本项目 lib=ES2020 无 Promise.withResolvers——
  // 保留构造器形式（ts-promise-withResolvers 规则的 lib 约束例外）
  return new Promise<Blob>(resolve => canvas.toBlob(b => resolve(b ?? new Blob()), 'image/png'))
}

/** 导出选中卡片为牌包 zip */
export async function exportCardPack(cards: Card[]): Promise<Blob> {
  const JSZip = (await import('jszip')).default
  const zip = new JSZip()
  const manifest: PackManifest = { version: 1, cards: [] }

  for (let i = 0; i < cards.length; i++) {
    const c = cards[i]
    const entry: PackCard = { display_text: c.display_text, series: c.series || '', tags: c.tags || '', audios: [] }
    const dir = `c${i}`

    const coverBlob = c.cover_url ? await fetchBlob(c.cover_url) : null
    if (coverBlob) {
      zip.file(`${dir}/cover`, coverBlob)
      entry.cover = `${dir}/cover`
    }

    try {
      const detail = await api.cards.get(c.id)
      for (let j = 0; j < (detail.audios?.length ?? 0); j++) {
        const a = detail.audios[j]
        const blob = await fetchBlob(a.audio_url)
        if (!blob) continue
        zip.file(`${dir}/a${j}`, blob)
        entry.audios.push({ file: `${dir}/a${j}`, hint: a.hint_text || '', duration: a.duration_sec ?? 0 })
      }
    } catch { /* 单卡详情拉取失败跳过其音频，元数据仍保留 */ }

    manifest.cards.push(entry)
  }

  zip.file('manifest.json', JSON.stringify(manifest))
  return zip.generateAsync({ type: 'blob' })
}

/** 触发浏览器下载 */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/** 导入牌包：逐卡 create + 追加音频，返回成败计数 */
export async function importCardPack(
  file: File,
  onProgress?: (p: PackProgress) => void,
): Promise<{ created: number; failed: number }> {
  const zip = await loadPackZip(file, onProgress)
  const { manifest, basePrefix } = await readPackManifest<PackManifest>(zip, '无效的牌包')
  if (!manifest?.cards?.length) throw new Error('无效的牌包：没有卡片数据')

  const total = manifest.cards.length
  let created = 0
  let failed = 0
  onProgress?.({ stage: 'uploading', done: 0, total, failed: 0 })

  for (const entry of manifest.cards) {
    try {
      const cardId = await uploadPackCard(zip, entry, basePrefix)
      if (cardId !== null) created++
      else failed++
    } catch {
      failed++
    }
    onProgress?.({ stage: 'uploading', done: created + failed, total, failed })
  }
  return { created, failed }
}
