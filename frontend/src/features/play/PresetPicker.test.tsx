// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest'
import type React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { PresetPicker } from './PresetPicker'
import { defaultRoomConfig, type RoomConfig } from './roomConfig'
import type { Deck } from '../../api/types'

vi.mock('framer-motion', () => {
  const cache = new Map<string, unknown>()
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
    motion: new Proxy({}, {
      get: (_t, tag: string) => {
        if (!cache.has(tag)) {
          cache.set(tag, (props: Record<string, unknown>) => {
            const { initial, animate, exit, transition, whileHover, whileTap, layout, variants, ...rest } = props
            const Tag = tag as 'div'
            return <Tag {...(rest as JSX.IntrinsicElements['div'])} />
          })
        }
        return cache.get(tag)
      },
    }),
  }
})

afterEach(cleanup)

const deck = { id: 5, name: '百首动漫歌牌', card_count: 100 } as Deck
const lastConfig: RoomConfig = { ...defaultRoomConfig, duelTotalCards: 40, duelRoundTime: 25 }
const noop = () => {}

describe('PresetPicker 上次配置与 1v1 模板', () => {
  it('有 lastConfig：渲染「上次配置」且默认选中', () => {
    render(
      <PresetPicker open decks={[deck]} lastConfig={lastConfig}
        onSelect={noop} onCustomize={noop} onClose={noop} />,
    )
    expect(screen.getByText('上次配置')).toBeTruthy()
    expect(screen.getByText(/40牌/)).toBeTruthy()
  })

  it('无 lastConfig：默认选中首个 1v1 预设', () => {
    render(
      <PresetPicker open decks={[deck]} lastConfig={null}
        onSelect={noop} onCustomize={noop} onClose={noop} />,
    )
    expect(screen.queryByText('上次配置')).toBeNull()
    expect(screen.getByText('传统歌牌 1v1')).toBeTruthy()
  })
})

describe('PresetPicker 牌组锁定与创建回调', () => {
  it('锁定牌组回填选中并提交 1v1 配置', () => {
    const onSelect = vi.fn()
    const base = { open: false, decks: [] as Deck[], lastConfig: null, onSelect, onCustomize: noop, onClose: noop }
    const { rerender } = render(<PresetPicker {...base} />)
    rerender(<PresetPicker {...base} open decks={[deck]} defaultDeckId={deck.id} />)

    const select = screen.getByRole('combobox') as HTMLButtonElement
    expect(select.disabled).toBe(true)
    expect(select.textContent).toContain('百首动漫歌牌')
    fireEvent.click(screen.getByRole('button', { name: /开辟战场/ }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ mode: 'duel', duelTotalCards: 50 }), deck.id)
  })

  it('空牌组时禁用提交按钮', () => {
    render(
      <PresetPicker open decks={[]} lastConfig={null}
        onSelect={noop} onCustomize={noop} onClose={noop} />,
    )
    expect(screen.getByText(/还没有牌组/)).toBeTruthy()
    expect((screen.getByRole('button', { name: /开辟战场/ }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: /查看完整配置/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('切换「疾速决斗 1v1」后回传 10s 配置', () => {
    const onSelect = vi.fn()
    render(
      <PresetPicker open decks={[deck]} lastConfig={null}
        onSelect={onSelect} onCustomize={noop} onClose={noop} />,
    )
    fireEvent.click(screen.getByText('疾速决斗 1v1'))
    fireEvent.click(screen.getByRole('button', { name: /开辟战场/ }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ mode: 'duel', duelRoundTime: 10 }), 5)
  })

  it('查看完整配置：onCustomize 收到当前配置与牌组', () => {
    const onCustomize = vi.fn()
    render(
      <PresetPicker open decks={[deck]} defaultDeckId={5} lastConfig={lastConfig}
        onSelect={noop} onCustomize={onCustomize} onClose={noop} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /查看完整配置/ }))
    expect(onCustomize).toHaveBeenCalledWith(expect.objectContaining({ duelRoundTime: 25 }), 5)
  })
})
