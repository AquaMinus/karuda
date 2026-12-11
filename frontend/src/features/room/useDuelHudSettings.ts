import { useCallback, useState } from 'react'
import {
  DEFAULT_CAMERA_PITCH_DEG,
  DEFAULT_CAMERA_ZOOM_PCT,
  clampCameraPitchDeg,
  clampCameraZoomPct,
} from '../../engine3d/cameraFraming'

const ZOOM_STORAGE_KEY = 'karuta3d_camera_zoom_pct'
const PITCH_STORAGE_KEY = 'karuta3d_camera_pitch_deg'

function readStoredNumber(key: string, clampFn: (v?: number) => number, fallback: number): number {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    return clampFn(Number(raw))
  } catch {
    return fallback
  }
}

function writeStoredNumber(key: string, val: number): void {
  try {
    window.localStorage.setItem(key, String(val))
  } catch { /* ignore */ }
}

/**
 * 1v1 3D 对战唯一视效与辅助设置数据源（外部顶栏控制，3D 舞台只消费状态不重复挂载菜单）。
 */
export function useDuelHudSettings() {
  const [cameraZoomPct, setZoomState] = useState<number>(() =>
    readStoredNumber(ZOOM_STORAGE_KEY, clampCameraZoomPct, DEFAULT_CAMERA_ZOOM_PCT),
  )
  const [cameraPitchDeg, setPitchState] = useState<number>(() =>
    readStoredNumber(PITCH_STORAGE_KEY, clampCameraPitchDeg, DEFAULT_CAMERA_PITCH_DEG),
  )
  const [showHitbox, setShowHitbox] = useState(true)
  const [auditionEnabled, setAuditionEnabled] = useState(true)
  const [compactHud, setCompactHud] = useState(false)

  const setCameraZoomPct = useCallback((val: number) => {
    const next = clampCameraZoomPct(val)
    setZoomState(next)
    writeStoredNumber(ZOOM_STORAGE_KEY, next)
  }, [])

  const setCameraPitchDeg = useCallback((val: number) => {
    const next = clampCameraPitchDeg(val)
    setPitchState(next)
    writeStoredNumber(PITCH_STORAGE_KEY, next)
  }, [])

  const resetView = useCallback(() => {
    setZoomState(DEFAULT_CAMERA_ZOOM_PCT)
    setPitchState(DEFAULT_CAMERA_PITCH_DEG)
    writeStoredNumber(ZOOM_STORAGE_KEY, DEFAULT_CAMERA_ZOOM_PCT)
    writeStoredNumber(PITCH_STORAGE_KEY, DEFAULT_CAMERA_PITCH_DEG)
  }, [])

  return {
    cameraZoomPct,
    setCameraZoomPct,
    cameraPitchDeg,
    setCameraPitchDeg,
    showHitbox,
    setShowHitbox,
    auditionEnabled,
    setAuditionEnabled,
    compactHud,
    setCompactHud,
    resetView,
  }
}

export type DuelHudSettings = ReturnType<typeof useDuelHudSettings>
