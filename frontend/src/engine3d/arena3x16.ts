import * as THREE from 'three'

/**
 * 经典 1v1 动漫歌留多 v2 物理尺度契约（1 unit = 1 cm，与后端 karuta3d/config.go 1:1 对齐）：
 * - 有效竞技桌面：87.0 × 52.0 cm（+ 5.0 cm 外缘木框）
 * - 单边 3 行 × 16 列 = 48 个槽位；3.0 cm 中线缓冲区（Z: -1.5 .. +1.5）
 * - 标准竞技歌牌：5.2 × 7.3 × 0.15 cm
 * - 双层碰撞半径：视觉环/外发光 R_VISUAL = 4.0 cm，裁判规则核 R_JUDGE = 3.2 cm
 */
export const ARENA_W = 87.0
export const ARENA_H = 52.0
export const OUTER_MARGIN = 5.0
export const CARD_W = 5.2
export const CARD_H = 7.3
export const CARD_T = 0.15
export const CENTER_BUFFER_HALF = 1.5

export const GRID_ROWS = 3
export const GRID_COLS = 16
export const TOTAL_SLOTS = GRID_ROWS * GRID_COLS // 48
export const COL_STEP = ARENA_W / GRID_COLS // 5.4375 cm
export const SELF_ROW_Z = [5.15, 13.45, 21.75] as const

export const R_VISUAL = 4.0
export const R_JUDGE = 3.2
export const HIT_RADIUS = R_JUDGE + CARD_W * 0.36
export const SMASH_SPEED_THRESHOLD = 95.0
export const MAX_SWIPE_DURATION_MS = 520
export const DEFAULT_MAX_SWIPE_DISTANCE_CM = 32.0
export const DEFAULT_SWIPE_COOLDOWN_MS = 350

export const DEFAULT_25_SLOTS = [
  0, 1, 2, 13, 14, 15,
  16, 17, 18, 19, 28, 29, 30, 31,
  32, 33, 34, 35, 36, 37, 43, 44, 45, 46, 47,
] as const

export const DEFAULT_12_SLOTS = [
  0, 1, 14, 15,
  16, 17, 30, 31,
  32, 33, 46, 47,
] as const

export type BoardZone = 'self' | 'enemy'

export function colToX(col: number): number {
  return -ARENA_W / 2 + (col + 0.5) * COL_STEP
}

export function getRowCol3x16(slotIndex: number): { row: number; col: number } {
  const safe = Number.isFinite(slotIndex) ? Math.max(0, Math.min(TOTAL_SLOTS - 1, Math.trunc(slotIndex))) : 0
  return {
    row: Math.floor(safe / GRID_COLS),
    col: safe % GRID_COLS,
  }
}

/**
 * 以当前玩家视角计算的 3×16 世界坐标：
 * - 自阵：col 直接从左向右，Z = +SELF_ROW_Z[row]
 * - 敌阵：按 180° 对坐视角镜像映射 col -> 15 - col，Z = -SELF_ROW_Z[row]
 */
export function getSlotPosition3x16(zone: BoardZone, slotIndex: number): THREE.Vector3 {
  const { row, col } = getRowCol3x16(slotIndex)
  if (zone === 'self') {
    return new THREE.Vector3(colToX(col), CARD_T / 2 + 0.02, SELF_ROW_Z[row])
  }
  return new THREE.Vector3(colToX(GRID_COLS - 1 - col), CARD_T / 2 + 0.02, -SELF_ROW_Z[row])
}

/** 根据桌面 Z 坐标判断所在阵地；位于 3.0cm 中线缓冲区则返回 null */
export function detectZoneFromZ(z: number): BoardZone | null {
  if (!Number.isFinite(z)) return null
  if (z >= CENTER_BUFFER_HALF) return 'self'
  if (z <= -CENTER_BUFFER_HALF) return 'enemy'
  return null
}

/** 单侧锁定后，将轨迹点钳制在当前已锁定阵地或桌面合理范围内，防止跨过中线 */
export function clampPointToCommittedZone(pt: THREE.Vector3, committedZone: BoardZone | null): THREE.Vector3 {
  const clamped = pt.clone()
  clamped.x = THREE.MathUtils.clamp(clamped.x, -ARENA_W / 2 - 2, ARENA_W / 2 + 2)
  if (committedZone === 'self') {
    clamped.z = THREE.MathUtils.clamp(clamped.z, CENTER_BUFFER_HALF, ARENA_H / 2 + 2)
  } else if (committedZone === 'enemy') {
    clamped.z = THREE.MathUtils.clamp(clamped.z, -ARENA_H / 2 - 2, -CENTER_BUFFER_HALF)
  } else {
    clamped.z = THREE.MathUtils.clamp(clamped.z, -ARENA_H / 2 - 2, ARENA_H / 2 + 2)
  }
  return clamped
}

/** 二维 XZ 平面点到线段最短距离（连续防穿模扫牌核心） */
export function distPointToSegment2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax
  const abz = bz - az
  const lenSq = abx * abx + abz * abz
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az)
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq))
  return Math.hypot(px - (ax + t * abx), pz - (az + t * abz))
}
