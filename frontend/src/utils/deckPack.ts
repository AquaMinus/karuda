import type { Card } from '../api/types'
import { api } from '../api/client'
import { loadPackZip, readPackManifest, uploadPackCard, type PackCard, type PackProgress } from './cardPack'

/**
 * 牌组包导出/导入（v8 增补）：manifest 带牌组元数据 + 全部卡片元数据与媒体，
 * 可跨机器完整重建（旧「封面 zip」升级为可导入的牌组包）。导入创建为私有牌组，
 * 卡片默认私有——安全默认，导入后自行调整共享。
 */
interface DeckPackManifest {
  version: 1
  deck?: { name?: string; description?: string }
  cards: PackCard[]
}

async function fetchBlob(url: string): Promise<Blob | null> {
  try {
    const resp = await fetch(url)
    return resp.ok ? await resp.blob() : null
  } catch {
    return null
  }
}

/** 导出牌组包 zip（manifest + 媒体） */
export async function exportDeckPack(deck: { name: string; description?: string }, cards: Card[]): Promise<Blob> {
  const JSZip = (await import('jszip')).default
  const zip = new JSZip()
  const manifest: DeckPackManifest = {
    version: 1,
    deck: { name: deck.name, description: deck.description || '' },
    cards: [],
  }

  for (let i = 0; i < cards.length; i++) {
    const c = cards[i]
    const dir = `c${i}`
    const entry: PackCard = { display_text: c.display_text, series: c.series || '', tags: c.tags || '', audios: [] }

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
    } catch { /* 单卡拉取失败跳过音频，元数据保留 */ }
    manifest.cards.push(entry)
  }

  zip.file('manifest.json', JSON.stringify(manifest))
  return zip.generateAsync({ type: 'blob' })
}

/** 导入牌组包：建私有牌组 + 逐卡重建 + 批量入组（同时兼容无 deck 字段的牌包 .zip） */
export async function importDeckPack(
  file: File,
  onProgress?: (p: PackProgress) => void,
): Promise<{ deckId: number; created: number; failed: number }> {
  const zip = await loadPackZip(file, onProgress)
  const { manifest, basePrefix } = await readPackManifest<DeckPackManifest>(zip, '无效的牌组包')
  if (!Array.isArray(manifest?.cards) || (!manifest?.deck?.name?.trim() && manifest.cards.length === 0)) {
    throw new Error('无效的牌组包：数据不完整')
  }

  const fallbackName = file.name.replace(/\.zip$/i, '').trim() || '导入牌组'
  const deckName = manifest.deck?.name?.trim() || fallbackName
  const deck = await api.decks.create(deckName, manifest.deck?.description || '', 'private', 'add_only')
  const total = manifest.cards.length
  const addedIds: number[] = []
  let created = 0
  let failed = 0
  onProgress?.({ stage: 'uploading', done: 0, total, failed: 0 })

  for (const entry of manifest.cards) {
    try {
      const cardId = await uploadPackCard(zip, entry, basePrefix)
      if (cardId !== null) {
        addedIds.push(cardId)
        created++
      } else {
        failed++
      }
    } catch {
      failed++
    }
    onProgress?.({ stage: 'uploading', done: created + failed, total, failed })
  }

  if (addedIds.length > 0) {
    onProgress?.({ stage: 'linking', done: created + failed, total, failed })
    await api.decks.addCards(deck.id, addedIds)
  }
  return { deckId: deck.id, created, failed }
}
