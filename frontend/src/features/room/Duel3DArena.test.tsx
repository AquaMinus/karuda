// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import type { Karuta3DMatchSnapshot } from '../../api/types'
import { Duel3DArena } from './Duel3DArena'
import { RoomControlBar } from './RoomControlBar'
import { RoomBattleView } from './views/RoomBattleView'
import { createInitialRoomState } from './roomReducer'
import type { UseRoomGameDuel } from './useRoomGame'
import { useDuelAudio } from './useDuelAudio'
import { useDuelHudSettings } from './useDuelHudSettings'

const mockState = vi.hoisted(() => ({
  mounts: 0,
  disposes: 0,
  syncCalls: 0,
  suspendedCalls: [] as boolean[],
  zoomCalls: [] as number[],
  pitchCalls: [] as number[],
  focusSelfCalls: [] as boolean[],
}))

vi.mock('../../engine3d/BoardController', () => ({
  BoardController: class MockBoardController {
    constructor() {
      mockState.mounts += 1
    }
    syncCards() {
      mockState.syncCalls += 1
    }
    setPhysicsConfig(cfg: { cameraZoomPct?: number; cameraPitchDeg?: number }) {
      if (typeof cfg.cameraZoomPct === 'number') mockState.zoomCalls.push(cfg.cameraZoomPct)
      if (typeof cfg.cameraPitchDeg === 'number') mockState.pitchCalls.push(cfg.cameraPitchDeg)
    }
    setTrackStartPerfMs() {}
    setPhase() {}
    setCameraMode() {}
    setCameraPitchDeg(deg: number) {
      mockState.pitchCalls.push(deg)
    }
    setCameraZoomPct(pct: number) {
      mockState.zoomCalls.push(pct)
    }
    setFocusSelf(enabled: boolean) {
      mockState.focusSelfCalls.push(enabled)
    }
    setSafeInsets() {}
    notifyInputType() {}
    setShowHitbox() {}
    setPointerSuspended(suspended: boolean) {
      mockState.suspendedCalls.push(suspended)
    }
    applyOpponentHover() {}
    applyOpponentSwipe() {}
    launchWinningCard() {}
    resetDisplacedCards() {}
    triggerSendFlight() {}
    dispose() {
      mockState.disposes += 1
    }
  },
}))

function makeMatchSnapshot(): Karuta3DMatchSnapshot {
  return {
    room_id: 6,
    phase: 'duel',
    deck_size: 25,
    countdown_sec: 0,
    track_num: 3,
    round_time: 12,
    arena_w: 87,
    arena_h: 52,
    card_w: 5.2,
    card_h: 7.3,
    grid_rows: 3,
    grid_cols: 16,
    max_swipe_distance_cm: 32,
    swipe_cooldown_ms: 350,
    bot_user_id: 0,
    bot_difficulty: 'normal',
    player1: {
      user_id: 1,
      username: 'alice',
      cards: [{ id: 10, display_text: 'Card A', series: 'Anime A', cover_url: '', slot_index: 0 }],
      card_count: 1,
      ready: true,
      hits: 1,
      fouls: 0,
      fastest_ms: 420,
    },
    player2: {
      user_id: 2,
      username: 'bob',
      cards: [{ id: 20, display_text: 'Card B', series: 'Anime B', cover_url: '', slot_index: 0 }],
      card_count: 1,
      ready: true,
      hits: 0,
      fouls: 0,
      fastest_ms: 0,
    },
    pending_send_from_id: 0,
    pending_send_count: 0,
    card_display_mode: 'image_only',
  }
}

function makeDuelHookValue(overrides: Partial<UseRoomGameDuel> = {}): UseRoomGameDuel {
  return {
    duelState: makeMatchSnapshot(),
    setDuelState: vi.fn(),
    phase: 'duel',
    setPhase: vi.fn(),
    trackNum: 3,
    setTrackNum: vi.fn(),
    countdownSec: null,
    setCountdownSec: vi.fn(),
    currentTrack: {
      track_num: 3,
      audio_url: '',
      round_time: 12,
      ends_at_ms: Date.now() + 12000,
      start_ratio: 0,
      started_at_ms: Date.now(),
    },
    setCurrentTrack: vi.fn(),
    lastResolution: null,
    setLastResolution: vi.fn(),
    sendPrompt: null,
    setSendPrompt: vi.fn(),
    adjustPendingIds: [],
    setAdjustPendingIds: vi.fn(),
    adjustEndsAtMs: 0,
    setAdjustEndsAtMs: vi.fn(),
    duelEndData: null,
    setDuelEndData: vi.fn(),
    duelSeats: { seat1: { user_id: 1, username: 'alice' }, seat2: { user_id: 2, username: 'bob' } },
    setDuelSeats: vi.fn(),
    banner: null,
    showBanner: vi.fn(),
    clearBanner: vi.fn(),
    fxEvent: null,
    emitFx: vi.fn(),
    botDifficulty: 'normal',
    setBotDifficulty: vi.fn(),
    onSeatUpdate: vi.fn(),
    motionSubRef: { current: null },
    registerMotionSubscriber: vi.fn(),
    onArrangeMove: vi.fn(),
    onToggleReady: vi.fn(),
    onSetDeckSize: vi.fn(),
    onSetCardDisplay: vi.fn(),
    onConfirmAdjust: vi.fn(),
    onSwipeContact: vi.fn(),
    onPointerHover: vi.fn(),
    onSwipeTrail: vi.fn(),
    onGiveCard: vi.fn(),
    ...overrides,
  }
}

function Harness({ duel }: { duel: UseRoomGameDuel }) {
  const audio = useDuelAudio()
  const hud = useDuelHudSettings()
  return (
    <div>
      <RoomControlBar
        connected
        roomId={6}
        roomCode="ABC123"
        isHost
        isPaused={false}
        isReading
        user={{ id: 1, username: 'alice', email: '', created_at: '' }}
        players={[]}
        duel={duel}
        audio={audio}
        hud={hud}
        onPauseResume={vi.fn()}
        onCloseRoom={vi.fn()}
        onLeaveRoom={vi.fn()}
        onDebugEnd={vi.fn()}
      />
      <Duel3DArena
        duel={duel}
        currentUserId={1}
        isSpectator={false}
        isPaused={false}
        audio={audio}
        hud={hud}
      />
    </div>
  )
}

function ArenaOnlyHarness({ duel }: { duel: UseRoomGameDuel }) {
  const audio = useDuelAudio()
  return (
    <Duel3DArena
      duel={duel}
      currentUserId={1}
      isSpectator={false}
      isPaused={false}
      audio={audio}
    />
  )
}

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  mockState.mounts = 0
  mockState.disposes = 0
  mockState.syncCalls = 0
  mockState.suspendedCalls = []
  mockState.zoomCalls = []
  mockState.pitchCalls = []
  mockState.focusSelfCalls = []
})

describe('Duel3DArena v2 无剧透盲听、场景稳态与 HUD 边界回归', () => {
  it('播放器位于外部顶栏而不遮挡 3D 场景，重渲染不重建 Three.js 舞台', () => {
    const first = makeDuelHookValue()
    const { rerender, unmount } = render(<Harness duel={first} />)

    expect(mockState.mounts).toBe(1)
    expect(mockState.disposes).toBe(0)
    expect(mockState.syncCalls).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/队列余/)).toBeNull()
    expect(screen.queryByText(/曲名辅助提示/)).toBeNull()
    expect(screen.getByText('盲听抢牌中…')).toBeTruthy()
    expect(screen.getAllByText(/第 3 首/).length).toBeGreaterThanOrEqual(1)

    rerender(<Harness duel={{ ...first, trackNum: 4 }} />)
    rerender(<Harness duel={{ ...first, phase: 'verdict_reveal' }} />)
    expect(mockState.mounts).toBe(1)
    expect(mockState.disposes).toBe(0)

    unmount()
    expect(mockState.disposes).toBe(1)

    // 单独渲染 Duel3DArena 确认 3D 舞台内部不再包含盲听播放器、固定对局信息、记分板或重复设置菜单
    render(<ArenaOnlyHarness duel={first} />)
    expect(screen.queryByText('盲听抢牌中…')).toBeNull()
    expect(screen.queryByText('经典 1v1 动漫歌留多')).toBeNull()
    expect(screen.queryByRole('button', { name: '画面与操作设置' })).toBeNull()
    expect(screen.queryByLabelText('布阵期点击试听')).toBeNull()
  })

  it('战后调整阶段允许牌河变动方点击确认，未变动方显示等待提示', () => {
    const onConfirmAdjust = vi.fn()
    const adjusting = makeDuelHookValue({
      phase: 'post_adjust',
      adjustPendingIds: [1],
      adjustEndsAtMs: Date.now() + 28000,
      onConfirmAdjust,
    })
    const { rerender } = render(<ArenaOnlyHarness duel={adjusting} />)
    const btn = screen.getByRole('button', { name: '调整完毕 · 确定' })
    fireEvent.click(btn)
    expect(onConfirmAdjust).toHaveBeenCalledTimes(1)

    rerender(<ArenaOnlyHarness duel={{ ...adjusting, adjustPendingIds: [2] }} />)
    expect(screen.getByText(/等待对方调整阵型/)).toBeTruthy()
  })

  it('鼠标移入任意 2D HUD 时立刻隐藏自定义手掌指针并挂起 3D 环', () => {
    render(<Harness duel={makeDuelHookValue()} />)
    const topLeft = screen.getByText('经典 1v1 动漫歌留多')
    fireEvent.pointerMove(topLeft)
    expect(mockState.suspendedCalls).toContain(true)
  })

  it('外置设置菜单全局唯一（无重复控件），持久化保存缩放(85~125%)与俯角(60~85°)及精简HUD开关', () => {
    const first = render(<Harness duel={makeDuelHookValue()} />)
    fireEvent.click(screen.getByRole('button', { name: '画面与操作设置' }))

    // 断言所有设置控件只存在唯一一份，严禁重复渲染
    expect(screen.getAllByLabelText('画面缩放')).toHaveLength(1)
    expect(screen.getAllByLabelText('竞技俯角')).toHaveLength(1)
    expect(screen.getAllByLabelText('布阵期点击试听')).toHaveLength(1)
    expect(screen.getAllByLabelText('显示双层手掌碰撞环')).toHaveLength(1)

    const zoomSlider = screen.getByLabelText('画面缩放') as HTMLInputElement
    const pitchSlider = screen.getByLabelText('竞技俯角') as HTMLInputElement
    fireEvent.change(zoomSlider, { target: { value: '118' } })
    fireEvent.change(pitchSlider, { target: { value: '76' } })
    expect(mockState.zoomCalls).toContain(118)
    expect(mockState.pitchCalls).toContain(76)
    expect(window.localStorage.getItem('karuta3d_camera_zoom_pct')).toBe('118')
    expect(window.localStorage.getItem('karuta3d_camera_pitch_deg')).toBe('76')

    fireEvent.click(screen.getByRole('button', { name: '精简 HUD' }))
    expect(screen.queryByText('经典 1v1 动漫歌留多')).toBeNull()
    expect(screen.getByRole('button', { name: '展开 HUD' })).toBeTruthy()
    first.unmount()

    render(<Harness duel={makeDuelHookValue()} />)
    fireEvent.click(screen.getByRole('button', { name: '画面与操作设置' }))
    expect((screen.getByLabelText('画面缩放') as HTMLInputElement).value).toBe('118')
    expect((screen.getByLabelText('竞技俯角') as HTMLInputElement).value).toBe('76')
  })

  it('仅布阵期提供「放大自阵 / 恢复全景」且点准备或进入 countdown 后自动恢复全景', () => {
    const arranging = makeDuelHookValue({
      phase: 'arranging',
      duelState: {
        ...makeMatchSnapshot(),
        phase: 'arranging',
        player1: { ...makeMatchSnapshot().player1, ready: false },
        player2: { ...makeMatchSnapshot().player2, ready: false },
      },
    })
    const { rerender } = render(<ArenaOnlyHarness duel={arranging} />)
    const focusBtn = screen.getByRole('button', { name: '放大自阵' })
    fireEvent.click(focusBtn)
    expect(mockState.focusSelfCalls).toContain(true)
    expect(screen.getByRole('button', { name: '恢复全景' })).toBeTruthy()

    rerender(<ArenaOnlyHarness duel={{ ...arranging, phase: 'countdown' }} />)
    expect(mockState.focusSelfCalls[mockState.focusSelfCalls.length - 1]).toBe(false)
    expect(screen.queryByRole('button', { name: '放大自阵' })).toBeNull()
    expect(screen.queryByRole('button', { name: '恢复全景' })).toBeNull()
  })

  it('竖屏时显示非破坏性横屏引导遮罩，旋转回横屏后自动消失且保持场景挂载', () => {
    const origW = window.innerWidth
    const origH = window.innerHeight
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 })

    const baseState = createInitialRoomState()
    const roomState = {
      ...baseState,
      loading: false,
      status: 'reading' as const,
      roomState: {
        room: {
          id: 6,
          code: 'ABC123',
          host_id: 1,
          deck_id: 1,
          mode: 'duel',
          status: 'reading',
          interval_sec: 15,
          created_at: '',
        },
        players: [],
        remaining_count: 50,
      },
      players: [],
    }
    const { MemoryRouter } = require('react-router-dom') as typeof import('react-router-dom')
    function BattleHarness() {
      const audio = useDuelAudio()
      return (
        <MemoryRouter>
          <RoomBattleView
            state={roomState}
            user={{ id: 1, username: 'alice', email: '', created_at: '' }}
            connected
            chatMessages={[]}
            eggEvent={null}
            duel={makeDuelHookValue()}
            audio={audio}
            onChatSend={vi.fn()}
            onEgg={vi.fn()}
            onPauseResume={vi.fn()}
            onCloseRoom={vi.fn()}
            onLeaveRoom={vi.fn()}
            onDebugEnd={vi.fn()}
          />
        </MemoryRouter>
      )
    }

    render(<BattleHarness />)
    expect(screen.getByText('请横屏旋转设备以获得最佳 3D 歌牌体验')).toBeTruthy()
    expect(mockState.mounts).toBe(1)

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 844 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 390 })
    fireEvent(window, new Event('resize'))
    expect(screen.queryByText('请横屏旋转设备以获得最佳 3D 歌牌体验')).toBeNull()
    expect(mockState.mounts).toBe(1)
    expect(mockState.disposes).toBe(0)

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: origW })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: origH })
  })
})
