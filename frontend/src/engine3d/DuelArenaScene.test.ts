// @vitest-environment happy-dom
import * as THREE from 'three'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DuelArenaScene } from './DuelArenaScene'
import type { Card3DInput } from './types'

function mockCanvas2D() {
  const noop = () => {}
  const grad = { addColorStop: noop }
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    beginPath: noop,
    closePath: noop,
    arc: noop,
    rect: noop,
    clip: noop,
    moveTo: noop,
    lineTo: noop,
    fill: noop,
    save: noop,
    restore: noop,
    drawImage: noop,
    fillText: noop,
    createRadialGradient: () => grad,
    createLinearGradient: () => grad,
  }
  return vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as unknown as CanvasRenderingContext2D)
}

function makeCard(id: number, slotIndex: number): Card3DInput {
  return {
    id,
    displayText: `Track ${id}`,
    series: 'Test Anime',
    coverUrl: '',
    slotIndex,
    mask: null,
  }
}

describe('DuelArenaScene v2 物理限制、轨迹对称与 NaN 保护', () => {
  let getContextSpy: ReturnType<typeof mockCanvas2D>

  beforeEach(() => {
    getContextSpy = mockCanvas2D()
  })

  afterEach(() => {
    getContextSpy.mockRestore()
    vi.restoreAllMocks()
  })

  it('切标签页大跨度 dt 与 NaN 状态不会导致卡牌隐身', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const scene = new DuelArenaScene(container)

    scene.syncCards([makeCard(1, 0), makeCard(2, 1)], [makeCard(101, 0), makeCard(102, 1)])
    const nowSpy = vi.spyOn(performance, 'now')
    nowSpy.mockReturnValueOnce(1000)
    scene.renderFrame()

    const internalCards = (scene as unknown as {
      boardCards: Array<{ mesh: { position: { x: number; y: number; z: number } }; state: string }>
    }).boardCards
    expect(internalCards.length).toBe(4)
    internalCards[0].mesh.position.x = Number.NaN
    internalCards[0].state = 'displaced'

    nowSpy.mockReturnValueOnce(121_000)
    scene.renderFrame()

    expect(internalCards.length).toBe(4)
    for (const c of internalCards) {
      expect(Number.isFinite(c.mesh.position.x)).toBe(true)
      expect(Number.isFinite(c.mesh.position.y)).toBe(true)
      expect(Number.isFinite(c.mesh.position.z)).toBe(true)
    }

    scene.dispose()
    container.remove()
  })

  it('syncCards 收到非法非数组不会清空已有卡牌，且对手刀光触发物理碰撞', () => {
    const container = document.createElement('div')
    const scene = new DuelArenaScene(container)
    scene.setPhase('duel')
    scene.syncCards([makeCard(10, 0)], [makeCard(20, 15)])

    scene.syncCards(undefined as unknown as Card3DInput[], [makeCard(20, 15)])
    const internal = (scene as unknown as {
      boardCards: Array<{ card: { id: number }; state: string; vel: { y: number } }>
    }).boardCards
    expect(internal.length).toBe(2)

    // 模拟对手在敌阵左侧 (slot 15 镜像后约 X=-40.78, Z=-5.15) 低速划过，仅发生平面轻拨（vel.y === 0）
    scene.applyOpponentSwipe({
      committed_zone: 'enemy',
      speed_cm_s: 60,
      is_end: true,
      points: [
        { x: -42, z: -8, t_ms: 10 },
        { x: -39, z: -2, t_ms: 80 },
      ],
    })
    const oppCard = internal.find(c => c.card.id === 20)!
    expect(oppCard.state).toBe('displaced')
    expect(oppCard.vel.y).toBe(0)

    scene.dispose()
  })

  it('setPointerSuspended(true) 时立刻隐藏自定义手掌指针回调', () => {
    const onCursorChange = vi.fn()
    const container = document.createElement('div')
    const scene = new DuelArenaScene(container, { onCursorChange })
    scene.handlePointerEnter()
    scene.setPointerSuspended(true)

    expect(onCursorChange).toHaveBeenLastCalledWith(expect.objectContaining({ visible: false }))
    scene.dispose()
  })

  it('超过 maxSwipeDistanceCm 自动收剑停笔并进入 swipeCooldownMs 冷却期', () => {
    const onSwipeTrail = vi.fn()
    const container = document.createElement('div')
    const scene = new DuelArenaScene(container, { onSwipeTrail }, {
      maxSwipeDistanceCm: 10,
      swipeCooldownMs: 350,
    })
    scene.setPhase('duel')

    const priv = scene as unknown as {
      isSwiping: boolean
      swipeTotalDist: number
      beginPlayerSwipe: (pt: THREE.Vector3, nowMs: number) => void
      continuePlayerSwipe: (pt: THREE.Vector3, cx: number, cy: number, nowMs: number) => void
    }

    priv.beginPlayerSwipe(new THREE.Vector3(-20, 0, 10), 1000)
    expect(priv.isSwiping).toBe(true)

    // 一次大幅移动 20cm，被 maxSwipeDistanceCm=10 截断并触发冷却
    priv.continuePlayerSwipe(new THREE.Vector3(0, 0, 10), 300, 300, 1040)
    expect(priv.isSwiping).toBe(false)
    expect(priv.swipeTotalDist).toBeCloseTo(10, 4)
    expect(onSwipeTrail).toHaveBeenLastCalledWith(expect.objectContaining({ is_end: true }))

    // 350ms 冷却内再次起笔应被拦截
    priv.beginPlayerSwipe(new THREE.Vector3(-15, 0, 10), 1200)
    expect(priv.isSwiping).toBe(false)

    // 冷却期结束后允许再次起笔
    priv.beginPlayerSwipe(new THREE.Vector3(-15, 0, 10), 1400)
    expect(priv.isSwiping).toBe(true)

    scene.dispose()
  })

  it('触控端待机呼吸、90ms 突刺半透明残影零碰撞与 220ms 松手平滑归位', () => {
    const onSwipeContact = vi.fn()
    const onPointerHover = vi.fn()
    const onSwipeTrail = vi.fn()
    const container = document.createElement('div')
    const scene = new DuelArenaScene(container, { onSwipeContact, onPointerHover, onSwipeTrail })
    scene.setPhase('duel')
    // slot 19 位于敌阵中排 X≈-24.47, Z=-13.45（恰好位于待机位 (0,-27.5) 直线连往 P_start (-28,-4) 的途径旁）
    // slot 35 位于己阵后排 X≈-24.47, Z=+21.75（位于待机位 (0,+27.5) 连往 (-28,+4) 的突刺路径上）
    scene.syncCards([makeCard(10, 35)], [makeCard(20, 19)])

    scene.notifyInputType('touch')
    expect(onPointerHover).toHaveBeenLastCalledWith(expect.objectContaining({ input_type: 'touch', active: false }))

    const priv = scene as unknown as {
      selfHandGroup: THREE.Group
      opponentHandGroup: THREE.Group
      playerLungeTrail: { nodes: unknown[] }
      opponentLungeTrail: { nodes: unknown[] }
      beginPlayerSwipe: (pt: THREE.Vector3, nowMs: number) => void
      endPlayerSwipe: (withCooldown: boolean, nowMs?: number) => void
      boardCards: Array<{ card: { id: number }; state: string }>
    }

    const nowSpy = vi.spyOn(performance, 'now')
    nowSpy.mockReturnValue(1000)
    scene.renderFrame()
    expect(priv.selfHandGroup.visible).toBe(true)
    expect(priv.selfHandGroup.position.z).toBeCloseTo(27.5, 2)
    expect(Math.abs(priv.selfHandGroup.position.y - 3.0)).toBeLessThanOrEqual(0.26)

    // 1) 本地触控端落指于 (-28, +4)，从 (0, +27.5) 冲刺经过 slot 35 但绝对零碰撞
    nowSpy.mockReturnValue(1010)
    priv.beginPlayerSwipe(new THREE.Vector3(-28, 0, 4), 1010)
    nowSpy.mockReturnValue(1055)
    scene.renderFrame()
    expect(priv.playerLungeTrail.nodes.length).toBeGreaterThanOrEqual(2)
    expect(onSwipeContact).not.toHaveBeenCalled()
    expect(priv.boardCards.find(c => c.card.id === 10)?.state).toBe('idle')

    // 2) 松手后经过 >90ms 完成突刺并平滑归位 (0, 3.0, +27.5)，回位过程无新刀光
    priv.endPlayerSwipe(true, 1110)
    expect(onSwipeTrail).toHaveBeenLastCalledWith(expect.objectContaining({ input_type: 'touch', is_end: true }))
    nowSpy.mockReturnValue(1120)
    scene.renderFrame()
    nowSpy.mockReturnValue(1360)
    scene.renderFrame()
    expect(priv.selfHandGroup.position.z).toBeCloseTo(27.5, 2)

    // 3) 触控对手在 (-28, -4) 挥扫，突刺段穿过敌阵 slot 19 但绝不误撞该牌
    nowSpy.mockReturnValue(1400)
    scene.applyOpponentHover({ x: 0, z: -27.5, active: false, input_type: 'touch' })
    scene.renderFrame()
    expect(priv.opponentHandGroup.visible).toBe(true)
    expect(priv.opponentHandGroup.position.z).toBeCloseTo(-27.5, 2)

    scene.applyOpponentSwipe({
      committed_zone: 'enemy',
      speed_cm_s: 120,
      is_end: true,
      input_type: 'touch',
      points: [
        { x: -28, z: -4, t_ms: 1410 },
        { x: -29, z: -3, t_ms: 1440 },
      ],
    })
    nowSpy.mockReturnValue(1450)
    scene.renderFrame()
    expect(priv.opponentLungeTrail.nodes.length).toBeGreaterThanOrEqual(2)
    expect(priv.boardCards.find(c => c.card.id === 20)?.state).toBe('idle')

    nowSpy.mockReturnValue(1510)
    scene.renderFrame()
    nowSpy.mockReturnValue(1760)
    scene.renderFrame()
    expect(priv.opponentHandGroup.position.z).toBeCloseTo(-27.5, 2)

    scene.dispose()
  })

  it('布阵期 focusSelf 推近后在进入 countdown / 准备锁定时自动恢复全景', () => {
    const container = document.createElement('div')
    const scene = new DuelArenaScene(container)
    const priv = scene as unknown as { focusSelf: boolean; camTargetLookAt: THREE.Vector3 }

    scene.setPhase('arranging')
    scene.setFocusSelf(true)
    expect(priv.focusSelf).toBe(true)
    expect(priv.camTargetLookAt.z).toBeCloseTo(13.45, 2)

    scene.setPhase('countdown')
    expect(priv.focusSelf).toBe(false)
    expect(priv.camTargetLookAt.z).toBe(0)

    scene.setPhase('arranging')
    scene.setFocusSelf(true)
    scene.setPhysicsConfig({ arrangeLocked: true })
    expect(priv.focusSelf).toBe(false)
    expect(priv.camTargetLookAt.z).toBe(0)

    scene.dispose()
  })
})
