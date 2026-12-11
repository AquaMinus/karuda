import * as THREE from 'three'
import { describe, it, expect } from 'vitest'
import { ARENA_H, ARENA_W, OUTER_MARGIN, SELF_ROW_Z } from './arena3x16'
import {
  DEFAULT_CAMERA_PITCH_DEG,
  DEFAULT_CAMERA_ZOOM_PCT,
  ENEMY_STANDBY_POS,
  SELF_STANDBY_POS,
  clampCameraPitchDeg,
  clampCameraZoomPct,
  computeCameraFraming,
} from './cameraFraming'

describe('cameraFraming 多设备全景计算、安全区边距与缩放/聚焦', () => {
  it.each([
    { label: 'Phone 20:9 横屏 (iPhone)', width: 844, height: 390, insets: { top: 8, right: 24, bottom: 36, left: 48 } },
    { label: 'Tablet 4:3 横屏 (iPad)', width: 1024, height: 768, insets: { top: 8, right: 24, bottom: 24, left: 24 } },
    { label: 'Desktop 16:9 (PC)', width: 1920, height: 1080, insets: { top: 8, right: 12, bottom: 12, left: 12 } },
  ])('$label 完整容纳 87×52cm 外框及底线待机手位且严守安全区边距', ({ width, height, insets }) => {
    const res = computeCameraFraming({
      width,
      height,
      fovDeg: 42,
      pitchDeg: DEFAULT_CAMERA_PITCH_DEG,
      zoomPct: DEFAULT_CAMERA_ZOOM_PCT,
      focusSelf: false,
      safeInsets: insets,
    })

    const cam = new THREE.PerspectiveCamera(42, width / height, 1, 400)
    cam.position.set(res.position.x, res.position.y, res.position.z)
    cam.lookAt(res.lookAt.x, res.lookAt.y, res.lookAt.z)
    cam.updateMatrixWorld()

    const pointsToFit = [
      new THREE.Vector3(-ARENA_W / 2 - OUTER_MARGIN, 0, ARENA_H / 2 + OUTER_MARGIN),
      new THREE.Vector3(ARENA_W / 2 + OUTER_MARGIN, 0, ARENA_H / 2 + OUTER_MARGIN),
      new THREE.Vector3(-ARENA_W / 2 - OUTER_MARGIN, 0, -ARENA_H / 2 - OUTER_MARGIN),
      new THREE.Vector3(ARENA_W / 2 + OUTER_MARGIN, 0, -ARENA_H / 2 - OUTER_MARGIN),
      new THREE.Vector3(SELF_STANDBY_POS.x, 0, SELF_STANDBY_POS.z),
      new THREE.Vector3(ENEMY_STANDBY_POS.x, 0, ENEMY_STANDBY_POS.z),
    ]

    for (const p of pointsToFit) {
      const ndc = p.clone().project(cam)
      const px = ((ndc.x + 1) / 2) * width
      const py = ((1 - ndc.y) / 2) * height
      expect(px).toBeGreaterThanOrEqual(insets.left - 1)
      expect(px).toBeLessThanOrEqual(width - insets.right + 1)
      expect(py).toBeGreaterThanOrEqual(insets.top - 1)
      expect(py).toBeLessThanOrEqual(height - insets.bottom + 1)
    }
  })

  it('画面缩放 (85%~125%) 与俯角 (60°~85°) 正确钳制并改变相机距离与仰角', () => {
    expect(clampCameraZoomPct(50)).toBe(85)
    expect(clampCameraZoomPct(200)).toBe(125)
    expect(clampCameraPitchDeg(40)).toBe(60)
    expect(clampCameraPitchDeg(95)).toBe(85)

    const zoomOut = computeCameraFraming({ width: 1280, height: 720, fovDeg: 42, pitchDeg: 68, zoomPct: 85, focusSelf: false })
    const zoomIn = computeCameraFraming({ width: 1280, height: 720, fovDeg: 42, pitchDeg: 68, zoomPct: 125, focusSelf: false })
    const dOut = Math.hypot(zoomOut.position.y, zoomOut.position.z)
    const dIn = Math.hypot(zoomIn.position.y, zoomIn.position.z)
    expect(dOut).toBeGreaterThan(dIn)
  })

  it('focusSelf 推近相机并将焦点下移至己方 3×16 阵地中央', () => {
    const pan = computeCameraFraming({ width: 844, height: 390, fovDeg: 42, pitchDeg: 68, zoomPct: 100, focusSelf: false })
    const focus = computeCameraFraming({ width: 844, height: 390, fovDeg: 42, pitchDeg: 68, zoomPct: 100, focusSelf: true })
    expect(focus.lookAt.z).toBeCloseTo(SELF_ROW_Z[1], 4)
    expect(focus.position.y).toBeLessThan(pan.position.y)
  })
})
