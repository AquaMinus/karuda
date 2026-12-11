import { useCallback, useEffect, useRef, useState } from 'react'
import type { Card } from '../../api/types'

const PRELOAD_CONCURRENCY = 6
const IMAGE_TIMEOUT_MS = 6000
const AUDIO_TIMEOUT_MS = 6000

async function preloadImage(url: string): Promise<void> {
  await new Promise<void>((resolve) => {
    const img = new Image()
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = () => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      img.onload = null
      img.onerror = null
      resolve()
    }
    timer = setTimeout(finish, IMAGE_TIMEOUT_MS)
    img.onload = finish
    img.onerror = finish
    img.src = url
  })
}

async function warmAudioCache(url: string): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), AUDIO_TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (res.ok) await res.arrayBuffer()
  } catch {
    // 预取失败或超时不阻塞等待大厅进入对局
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 音频/封面预取。
 * - 修复 StrictMode 双挂载/房间状态更新打断导致的 0/N 永久卡死问题；
 * - 使用 6 路并发 + fetch HTTP 缓存预热（绕开移动端手势限制导致的 Audio canplaythrough 卡死）。
 */
export function useAudioPreload(cards: Card[], gameStatus: string) {
  const [preloadProgress, setPreloadProgress] = useState<{ loaded: number; total: number } | null>(null)
  const completedKeyRef = useRef('')
  const prefetchedUrlsRef = useRef(new Set<string>())
  const prefetchingUrlsRef = useRef(new Set<string>())

  const prefetchAudioUrls = useCallback(async (urls: string[]) => {
    for (const url of urls) {
      if (!url || prefetchedUrlsRef.current.has(url) || prefetchingUrlsRef.current.has(url)) continue
      prefetchingUrlsRef.current.add(url)
      try {
        await warmAudioCache(url)
        prefetchedUrlsRef.current.add(url)
      } finally {
        prefetchingUrlsRef.current.delete(url)
      }
    }
  }, [])

  const cardsKey = gameStatus === 'waiting' && cards.length > 0
    ? cards.map(c => c.id).join(',')
    : ''

  useEffect(() => {
    if (!cardsKey || completedKeyRef.current === cardsKey) return

    const items: { type: 'image' | 'audio'; url: string }[] = []
    let audioSlots = 3
    cards.forEach((card) => {
      if (card.cover_url) items.push({ type: 'image', url: card.cover_url })
      if (audioSlots > 0 && card.audios?.length) {
        for (const audio of card.audios) {
          if (audioSlots <= 0) break
          if (audio.audio_url) {
            items.push({ type: 'audio', url: audio.audio_url })
            audioSlots--
          }
        }
      } else if (audioSlots > 0 && card.audio_url) {
        items.push({ type: 'audio', url: card.audio_url })
        audioSlots--
      }
    })

    if (!items.length) {
      completedKeyRef.current = cardsKey
      return
    }

    let cancelled = false
    setPreloadProgress({ loaded: 0, total: items.length })

    let nextIdx = 0
    let loaded = 0
    const workerCount = Math.min(PRELOAD_CONCURRENCY, items.length)

    const runWorker = async () => {
      while (!cancelled) {
        const idx = nextIdx++
        if (idx >= items.length) return
        const item = items[idx]
        try {
          if (item.type === 'image') {
            await preloadImage(item.url)
          } else {
            await prefetchAudioUrls([item.url])
          }
        } catch { /* ignore individual asset failure */ }
        loaded++
        if (!cancelled) {
          setPreloadProgress({ loaded, total: items.length })
        }
      }
    }

    void Promise.all(Array.from({ length: workerCount }, () => runWorker())).then(() => {
      if (!cancelled) {
        completedKeyRef.current = cardsKey
      }
    })

    return () => {
      cancelled = true
    }
  }, [cardsKey, cards, prefetchAudioUrls])

  return { preloadProgress, prefetchAudioUrls }
}
