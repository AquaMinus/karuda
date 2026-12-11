import type { BoardZone } from './arena3x16'
import { DuelArenaScene } from './DuelArenaScene'
import type {
  ArenaPhase,
  BoardControllerOptions,
  BoardPhysicsConfig,
  CameraMode,
  Card3DInput,
  OpponentHoverInput,
  OpponentSwipeInput,
  PointerInputType,
  SafeAreaInsets,
} from './types'

/**
 * 纯 Three.js 对外外观（Facade），隔绝 React UI 与 3D 物理引擎及双人刀光循环。
 */
export class BoardController {
  private readonly arena: DuelArenaScene
  private rafId: number | null = null
  private resizeObserver: ResizeObserver | null = null
  private readonly onResize: () => void
  private readonly onPreventGesture: (e: Event) => void

  constructor(options: BoardControllerOptions) {
    this.arena = new DuelArenaScene(options.container, options.callbacks, options.physicsConfig)
    this.onResize = () => this.arena.resize()
    this.onPreventGesture = (e: Event) => {
      if (e.cancelable) e.preventDefault()
    }
    window.addEventListener('resize', this.onResize)
    window.addEventListener('orientationchange', this.onResize)
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.arena.resize())
      this.resizeObserver.observe(options.container)
    }

    const dom = this.arena.renderer?.domElement ?? options.container
    dom.addEventListener('pointerenter', this.arena.handlePointerEnter)
    dom.addEventListener('pointerleave', this.arena.handlePointerLeave)
    dom.addEventListener('pointerdown', this.arena.handlePointerDown)
    dom.addEventListener('pointermove', this.arena.handlePointerMove)
    dom.addEventListener('pointercancel', this.arena.handlePointerUp)
    dom.addEventListener('gesturestart', this.onPreventGesture, { passive: false })
    dom.addEventListener('gesturechange', this.onPreventGesture, { passive: false })
    window.addEventListener('pointerup', this.arena.handlePointerUp)
    window.addEventListener('pointercancel', this.arena.handlePointerUp)
    window.addEventListener('keydown', this.arena.handleKeyDown)
    window.addEventListener('keyup', this.arena.handleKeyUp)
    document.addEventListener('visibilitychange', this.arena.handleVisibilityChange)

    this.startLoop()
  }

  syncCards(selfCards: Card3DInput[], enemyCards: Card3DInput[]): void {
    this.arena.syncCards(selfCards, enemyCards)
  }

  setPhysicsConfig(cfg: BoardPhysicsConfig): void {
    this.arena.setPhysicsConfig(cfg)
  }

  setTrackStartPerfMs(ms?: number): void {
    this.arena.setTrackStartPerfMs(ms)
  }

  setPhase(phase: ArenaPhase): void {
    this.arena.setPhase(phase)
  }

  setCameraMode(mode: CameraMode): void {
    this.arena.setCameraMode(mode)
  }

  setCameraPitchDeg(deg: number): void {
    this.arena.setCameraPitchDeg(deg)
  }

  setCameraZoomPct(pct: number): void {
    this.arena.setCameraZoomPct(pct)
  }

  setFocusSelf(enabled: boolean): void {
    this.arena.setFocusSelf(enabled)
  }

  setSafeInsets(insets: SafeAreaInsets): void {
    this.arena.setSafeInsets(insets)
  }

  notifyInputType(inputType: PointerInputType): void {
    this.arena.notifyInputType(inputType)
  }

  setShowHitbox(enabled: boolean): void {
    this.arena.setShowHitbox(enabled)
  }

  setPointerSuspended(suspended: boolean): void {
    this.arena.setPointerSuspended(suspended)
  }

  applyOpponentHover(input: OpponentHoverInput): void {
    this.arena.applyOpponentHover(input)
  }

  applyOpponentSwipe(input: OpponentSwipeInput): void {
    this.arena.applyOpponentSwipe(input)
  }

  launchWinningCard(cardId: number, dir?: { x: number; z: number }, glowHex?: number, useHitStop?: boolean): void {
    this.arena.launchWinningCard(cardId, dir, glowHex, useHitStop)
  }

  resetDisplacedCards(): void {
    this.arena.resetDisplacedCards()
  }

  triggerSendFlight(card: Card3DInput, toZone: BoardZone, toSlot: number, discardedOverflow: boolean): void {
    this.arena.triggerSendFlight(card, toZone, toSlot, discardedOverflow)
  }

  private startLoop(): void {
    const tick = () => {
      this.arena.renderFrame()
      this.rafId = requestAnimationFrame(tick)
    }
    this.rafId = requestAnimationFrame(tick)
  }

  dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect()
      this.resizeObserver = null
    }
    const dom = this.arena.renderer?.domElement ?? null
    if (dom) {
      dom.removeEventListener('pointerenter', this.arena.handlePointerEnter)
      dom.removeEventListener('pointerleave', this.arena.handlePointerLeave)
      dom.removeEventListener('pointerdown', this.arena.handlePointerDown)
      dom.removeEventListener('pointermove', this.arena.handlePointerMove)
      dom.removeEventListener('pointercancel', this.arena.handlePointerUp)
      dom.removeEventListener('gesturestart', this.onPreventGesture)
      dom.removeEventListener('gesturechange', this.onPreventGesture)
    }
    window.removeEventListener('resize', this.onResize)
    window.removeEventListener('orientationchange', this.onResize)
    window.removeEventListener('pointerup', this.arena.handlePointerUp)
    window.removeEventListener('pointercancel', this.arena.handlePointerUp)
    window.removeEventListener('keydown', this.arena.handleKeyDown)
    window.removeEventListener('keyup', this.arena.handleKeyUp)
    document.removeEventListener('visibilitychange', this.arena.handleVisibilityChange)
    this.arena.dispose()
  }
}
