// @vitest-environment happy-dom
import JSZip from 'jszip'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { HttpError, api } from '../api/client'
import { readPackManifest, withUploadRetry } from './cardPack'
import { importDeckPack } from './deckPack'

describe('withUploadRetry', () => {
  it('遇到 429 限流或 5xx 时自动退避重试直至成功', async () => {
    vi.useFakeTimers()
    try {
      const fn = vi
        .fn<() => Promise<string>>()
        .mockRejectedValueOnce(new HttpError('rate limit exceeded', 429, 'RATE_LIMITED'))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce('ok')

      const p = withUploadRetry(fn, 3)
      await vi.runAllTimersAsync()
      await expect(p).resolves.toBe('ok')
      expect(fn).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('遇到 400 参数错误时不重试直接抛出', async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new HttpError('bad audio', 400, 'BAD_REQUEST'))

    await expect(withUploadRetry(fn, 3)).rejects.toThrow('bad audio')
    expect(fn).toHaveBeenCalledTimes(1)
  })
})

describe('pack manifest compatibility', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('readPackManifest 兼容嵌套外层目录的 manifest.json', async () => {
    const zip = new JSZip()
    zip.file('karuta-cards-2026-12-08/manifest.json', JSON.stringify({ version: 1, cards: [] }))
    const res = await readPackManifest<{ version: number; cards: unknown[] }>(zip, '无效的牌组包')
    expect(res.basePrefix).toBe('karuta-cards-2026-12-08/')
    expect(res.manifest.version).toBe(1)
  })

  it('importDeckPack 兼容无 deck 字段的牌包并按文件名自动创建牌组', async () => {
    const zip = new JSZip()
    zip.file('karuta-cards-2026-12-08/manifest.json', JSON.stringify({
      version: 1,
      cards: [
        {
          display_text: '轻音少女',
          series: '轻音少女',
          tags: '动画',
          audios: [{ file: 'c0/a0', hint: '', duration: 10 }],
        },
      ],
    }))
    zip.file('karuta-cards-2026-12-08/c0/a0', new Uint8Array([1, 2, 3]))
    const buf = await zip.generateAsync({ type: 'arraybuffer' })
    const file = new File([buf], 'karuta-cards-2026-12-08.zip', { type: 'application/zip' })
    Object.defineProperty(file, 'arrayBuffer', { value: async () => buf })

    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 2,
          height: 3,
          getContext: () => null,
          toBlob: (cb: (b: Blob) => void) => cb(new Blob([new Uint8Array([1])])),
        } as unknown as HTMLElement
      }
      return document.createElementNS('http://www.w3.org/1999/xhtml', tag)
    })

    const createDeckSpy = vi.spyOn(api.decks, 'create').mockResolvedValue({
      id: 42,
      owner_id: 1,
      name: 'karuta-cards-2026-12-08',
      description: '',
      card_count: 0,
      is_public: false,
      share_level: 'private',
      edit_level: 'add_only',
      created_at: '',
    })
    const createCardSpy = vi.spyOn(api.cards, 'create').mockResolvedValue({
      id: 99,
      owner_id: 1,
      cover_url: '',
      display_text: '轻音少女',
      series: '轻音少女',
      tags: '动画',
      is_shared: false,
      sort_order: 0,
    })
    const addCardsSpy = vi.spyOn(api.decks, 'addCards').mockResolvedValue(undefined)

    const out = await importDeckPack(file)
    expect(createDeckSpy).toHaveBeenCalledWith('karuta-cards-2026-12-08', '', 'private', 'add_only')
    expect(createCardSpy).toHaveBeenCalledTimes(1)
    expect(addCardsSpy).toHaveBeenCalledWith(42, [99])
    expect(out).toEqual({ deckId: 42, created: 1, failed: 0 })
  })
})
