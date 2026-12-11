// @vitest-environment happy-dom
import { StrictMode } from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { useAudioPreload } from './useAudioPreload'
import type { Card } from '../../api/types'

function makeCard(id: number): Card {
  return {
    id,
    display_text: `Card ${id}`,
    series: 'Test',
    tags: '',
    cover_url: `/uploads/covers/c${id}.jpg`,
    audio_url: `/uploads/audio/a${id}.mp3`,
    owner_id: 1,
    is_shared: true,
    share_level: 'public',
    sort_order: id,
  }
}

function Harness({ cards }: { cards: Card[] }) {
  const { preloadProgress } = useAudioPreload(cards, 'waiting')
  return (
    <div data-testid="progress">
      {preloadProgress ? `${preloadProgress.loaded}/${preloadProgress.total}` : 'idle'}
    </div>
  )
}

describe('useAudioPreload', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('在 React StrictMode 双挂载下也能顺利完成全部封面与前 3 首音频预加载', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    } as Response)

    const origImage = globalThis.Image
    class MockImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) {
        setTimeout(() => this.onload?.(), 0)
      }
    }
    vi.stubGlobal('Image', MockImage)

    try {
      const cards = [makeCard(1), makeCard(2), makeCard(3), makeCard(4)]
      const { getByTestId } = render(
        <StrictMode>
          <Harness cards={cards} />
        </StrictMode>,
      )

      await waitFor(() => {
        expect(getByTestId('progress').textContent).toBe('7/7')
      })
    } finally {
      vi.stubGlobal('Image', origImage)
    }
  })
})
