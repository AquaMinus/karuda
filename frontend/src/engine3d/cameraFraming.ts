import * as THREE from 'three'
import { ARENA_H, ARENA_W, OUTER_MARGIN, SELF_ROW_Z } from './arena3x16'
import type { PointerInputType, SafeAreaInsets } from './types'

export const SELF_STANDBY_POS = { x: 0, y: 3.0, z: 27.5 } as const
export const ENEMY_STANDBY_POS = { x: 0, y: 3.0, z: -27.5 } as const

export const TOUCH_LUNGE_MS = 90
export const TOUCH_RETURN_MS = 220

export const DEFAULT_CAMERA_ZOOM_PCT = 100
export const MIN_CAMERA_ZOOM_PCT = 85
export const MAX_CAMERA_ZOOM_PCT = 125

export const DEFAULT_CAMERA_PITCH_DEG = 68
export const MIN_CAMERA_PITCH_DEG = 60
export const MAX_CAMERA_PITCH_DEG = 85

export const DEFAULT_SAFE_INSETS: SafeAreaInsets = { top: 8, right: 24, bottom: 24, left: 24 }
export const DESKTOP_SAFE_INSETS: SafeAreaInsets = { top: 8, right: 12, bottom: 12, left: 12 }

export function clampCameraZoomPct(pct?: number): number {
  if (!Number.isFinite(pct)) return DEFAULT_CAMERA_ZOOM_PCT
  return Math.max(MIN_CAMERA_ZOOM_PCT, Math.min(MAX_CAMERA_ZOOM_PCT, Math.round(pct!)))
}

export function clampCameraPitchDeg(deg?: number): number {
  if (!Number.isFinite(deg)) return DEFAULT_CAMERA_PITCH_DEG
  return Math.max(MIN_CAMERA_PITCH_DEG, Math.min(MAX_CAMERA_PITCH_DEG, Math.round(deg!)))
}

export function normalizeInputType(pointerType?: string): PointerInputType {
  return pointerType === 'touch' || pointerType === 'pen' ? 'touch' : 'mouse'
}

export function readCoarsePointerDefault(): PointerInputType {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(pointer: coarse)').matches) return 'touch'
    } catch { /* ignore */ }
  }
  return 'mouse'
}

export interface CameraFramingInput {
  width: number
  height: number
  fovDeg: number
  pitchDeg: number
  zoomPct: number
  focusSelf: boolean
  safeInsets?: SafeAreaInsets
}

export interface CameraFramingResult {
  position: { x: number; y: number; z: number }
  lookAt: { x: number; y: number; z: number }
}

/**
 * 数学自适应全景与聚焦自阵相机计算：
 * - 完整包含 87×52cm 有效桌面、5cm 榻榻米外框以及 z = ±27.5cm 待机构手位
 * - 在移动端扣除左右及底部 24px + env(safe-area-inset-*) 安全边距，防止横扫边缘触发系统手势
 */
export function computeCameraFraming(input: CameraFramingInput): CameraFramingResult {
  const w = Math.max(1, Number.isFinite(input.width) ? input.width : 1280)
  const h = Math.max(1, Number.isFinite(input.height) ? input.height : 720)
  const insets = input.safeInsets ?? DEFAULT_SAFE_INSETS

  const top = Math.max(0, Number.isFinite(insets.top) ? insets.top : 0)
  const right = Math.max(0, Number.isFinite(insets.right) ? insets.right : 0)
  const bottom = Math.max(0, Number.isFinite(insets.bottom) ? insets.bottom : 0)
  const left = Math.max(0, Number.isFinite(insets.left) ? insets.left : 0)

  const halfAvailX = Math.max(48, Math.min(w / 2 - left, w / 2 - right))
  const halfAvailY = Math.max(48, Math.min(h / 2 - top, h / 2 - bottom))
  const wScale = Math.max(0.25, Math.min(1, (halfAvailX * 2) / w))
  const hScale = Math.max(0.25, Math.min(1, (halfAvailY * 2) / h))

  const pitchRad = THREE.MathUtils.degToRad(clampCameraPitchDeg(input.pitchDeg))
  const vFovRad = THREE.MathUtils.degToRad(Math.max(15, Math.min(90, input.fovDeg || 42)))
  const tanHalfV = Math.tan(vFovRad / 2)
  const aspect = Math.max(0.2, w / h)
  const tanHalfH = tanHalfV * aspect

  const targetW = input.focusSelf ? ARENA_W + 6 : ARENA_W + OUTER_MARGIN * 2 + 4
  const targetH = input.focusSelf ? 26 : ARENA_H + OUTER_MARGIN * 2 + 5
  const lookZ = input.focusSelf ? SELF_ROW_Z[1] : 0

  const halfW = targetW / 2
  const halfH = targetH / 2
  const nearZMargin = halfH * Math.cos(pitchRad)
  const distH = halfW / Math.max(0.05, tanHalfH * wScale) + nearZMargin
  const distV = (halfH * Math.sin(pitchRad)) / Math.max(0.05, tanHalfV * hScale) + nearZMargin

  const zoomFactor = clampCameraZoomPct(input.zoomPct) / 100
  const dist = (Math.max(distV, distH) * 1.02) / zoomFactor

  return {
    position: {
      x: 0,
      y: dist * Math.sin(pitchRad),
      z: lookZ + dist * Math.cos(pitchRad),
    },
    lookAt: { x: 0, y: 0, z: lookZ },
  }
}
