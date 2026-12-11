import * as THREE from 'three'
import { TOUCH_LUNGE_MS, TOUCH_RETURN_MS } from './cameraFraming'
import type { FruitNinjaTrail } from './trailMesh'

export type TouchHandMode = 'standby' | 'lunging' | 'swiping' | 'returning'

export interface TouchHandStepResult {
  shadowScale: number
  isLunging: boolean
  isSwiping: boolean
}

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  return 1 - Math.pow(1 - c, 3)
}

/**
 * 触控玩家常驻构手动作状态机（己方与对手严格对称复用）：
 * - standby：底线待机位（±27.5 cm）呼吸动画（振幅 0.25 cm）
 * - lunging：落指约 90ms 从待机位冲向 P_start（仅写细半透明残影，零碰撞）
 * - swiping：到达 P_start 后切换双层《水果忍者》实体刀光
 * - returning：抬手约 220ms 平滑退回待机位，无刀光无碰撞
 */
export class TouchHandAnimator {
  mode: TouchHandMode = 'standby'
  readonly pos: THREE.Vector3
  readonly standbyPos: THREE.Vector3
  private readonly lungeFrom = new THREE.Vector3()
  private readonly lungeTo = new THREE.Vector3()
  private lungeStartMs = 0
  private readonly returnFrom = new THREE.Vector3()
  private returnStartMs = 0
  private queuedPts: Array<{ x: number; z: number; tMs: number }> = []
  private pendingReturnAfterLunge = false

  constructor(
    standby: { x: number; y: number; z: number },
    private readonly mainTrail: FruitNinjaTrail,
    private readonly lungeTrail: FruitNinjaTrail,
  ) {
    this.standbyPos = new THREE.Vector3(standby.x, standby.y, standby.z)
    this.pos = this.standbyPos.clone()
  }

  resetStandby(): void {
    this.mode = 'standby'
    this.pos.copy(this.standbyPos)
    this.queuedPts.length = 0
    this.pendingReturnAfterLunge = false
  }

  beginLunge(startX: number, startZ: number, nowMs: number): void {
    if (!Number.isFinite(startX) || !Number.isFinite(startZ)) return
    this.lungeFrom.copy(this.pos)
    this.lungeTo.set(startX, 0.5, startZ)
    this.lungeStartMs = nowMs
    this.pendingReturnAfterLunge = false
    this.queuedPts = [{ x: startX, z: startZ, tMs: nowMs }]
    this.mode = 'lunging'
    this.lungeTrail.addPoint(this.lungeFrom.x, this.lungeFrom.z, true, nowMs)
  }

  pushSwipePoint(x: number, z: number, nowMs: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return
    if (this.mode === 'lunging') {
      this.queuedPts.push({ x, z, tMs: nowMs })
      return
    }
    this.mode = 'swiping'
    this.pos.set(x, 0.5, z)
    this.mainTrail.addPoint(x, z, true, nowMs)
  }

  beginReturn(nowMs: number): void {
    if (this.mode === 'lunging') {
      this.pendingReturnAfterLunge = true
      return
    }
    if (this.mode === 'standby' || this.mode === 'returning') return
    this.returnFrom.copy(this.pos)
    this.returnStartMs = nowMs
    this.pendingReturnAfterLunge = false
    this.mode = 'returning'
  }

  update(nowMs: number): TouchHandStepResult {
    if (this.mode === 'lunging') {
      const rawT = Math.max(0, Math.min(1, (nowMs - this.lungeStartMs) / TOUCH_LUNGE_MS))
      const eased = easeOutCubic(rawT)
      this.pos.lerpVectors(this.lungeFrom, this.lungeTo, eased)
      this.lungeTrail.addPoint(this.pos.x, this.pos.z, true, nowMs)
      if (rawT >= 1) {
        this.pos.copy(this.lungeTo)
        for (const pt of this.queuedPts) {
          this.mainTrail.addPoint(pt.x, pt.z, true, nowMs)
          this.pos.set(pt.x, 0.5, pt.z)
        }
        this.queuedPts.length = 0
        if (this.pendingReturnAfterLunge) {
          this.returnFrom.copy(this.pos)
          this.returnStartMs = nowMs
          this.pendingReturnAfterLunge = false
          this.mode = 'returning'
        } else {
          this.mode = 'swiping'
        }
      }
      return {
        shadowScale: THREE.MathUtils.lerp(1.15, 0.75, eased),
        isLunging: rawT < 1,
        isSwiping: true,
      }
    }

    if (this.mode === 'swiping') {
      this.pos.y = 0.5
      return { shadowScale: 0.75, isLunging: false, isSwiping: true }
    }

    if (this.mode === 'returning') {
      const rawR = Math.max(0, Math.min(1, (nowMs - this.returnStartMs) / TOUCH_RETURN_MS))
      const eased = easeOutCubic(rawR)
      this.pos.lerpVectors(this.returnFrom, this.standbyPos, eased)
      if (rawR >= 1) {
        this.pos.copy(this.standbyPos)
        this.mode = 'standby'
      }
      return {
        shadowScale: THREE.MathUtils.lerp(0.75, 1.15, eased),
        isLunging: false,
        isSwiping: false,
      }
    }

    this.pos.set(
      this.standbyPos.x,
      this.standbyPos.y + Math.sin(nowMs * 0.005) * 0.25,
      this.standbyPos.z,
    )
    return { shadowScale: 1.15, isLunging: false, isSwiping: false }
  }
}
