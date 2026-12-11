import * as THREE from 'three'
import { R_JUDGE, R_VISUAL } from './arena3x16'
import type { TrailSkinConfig } from './types'

export const DEFAULT_TRAIL_SKINS = {
  playerCyan: { id: 'player_cyan', coreColor: 0xe0f2fe, glowColor: 0x22d3ee } as TrailSkinConfig,
  opponentCrimson: { id: 'opponent_crimson', coreColor: 0xffe4e6, glowColor: 0xf43f5e } as TrailSkinConfig,
  playerLungeCyan: {
    id: 'player_lunge_cyan',
    coreColor: 0xe0f2fe,
    glowColor: 0x22d3ee,
    swipeGlowHalf: 1.05,
    swipeCoreHalf: 0.42,
    swipeGlowOpacity: 0.2,
    swipeCoreOpacity: 0.38,
    swipeMaxAgeMs: 170,
  } as TrailSkinConfig,
  opponentLungeCrimson: {
    id: 'opponent_lunge_crimson',
    coreColor: 0xffe4e6,
    glowColor: 0xf43f5e,
    swipeGlowHalf: 1.05,
    swipeCoreHalf: 0.42,
    swipeGlowOpacity: 0.2,
    swipeCoreOpacity: 0.38,
    swipeMaxAgeMs: 170,
  } as TrailSkinConfig,
} as const

interface TrailNode {
  x: number
  z: number
  t: number
  isSwipe: boolean
}

/**
 * 模块化双层《水果忍者》动态刀光渲染器（支持皮肤替换）：
 * - 悬停期：Y = 3.15cm，75ms 短余影，柔和提示走位
 * - 挥扫期：Y = 0.45cm，220ms 拖尾，外发光宽 2*R_VISUAL (8cm) + 内亮核宽 2*R_JUDGE (6.4cm)
 */
export class FruitNinjaTrail {
  private readonly nodes: TrailNode[] = []
  private readonly glowGeo = new THREE.BufferGeometry()
  private readonly glowVerts: Float32Array
  private readonly glowMat: THREE.MeshBasicMaterial
  private readonly glowMesh: THREE.Mesh

  private readonly coreGeo = new THREE.BufferGeometry()
  private readonly coreVerts: Float32Array
  private readonly coreMat: THREE.MeshBasicMaterial
  private readonly coreMesh: THREE.Mesh

  private readonly skin: TrailSkinConfig

  constructor(
    private readonly scene: THREE.Scene,
    skin: TrailSkinConfig,
    private readonly maxNodes = 64,
  ) {
    this.skin = skin
    const maxQuads = maxNodes * 2
    this.glowVerts = new Float32Array(maxQuads * 6 * 3)
    this.glowGeo.setAttribute('position', new THREE.BufferAttribute(this.glowVerts, 3))
    this.glowMat = new THREE.MeshBasicMaterial({
      color: skin.glowColor,
      transparent: true,
      opacity: skin.glowOpacity ?? 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    this.glowMesh = new THREE.Mesh(this.glowGeo, this.glowMat)
    this.glowMesh.frustumCulled = false
    this.glowMesh.visible = false
    this.scene.add(this.glowMesh)

    this.coreVerts = new Float32Array(maxQuads * 6 * 3)
    this.coreGeo.setAttribute('position', new THREE.BufferAttribute(this.coreVerts, 3))
    this.coreMat = new THREE.MeshBasicMaterial({
      color: skin.coreColor,
      transparent: true,
      opacity: skin.coreOpacity ?? 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    this.coreMesh = new THREE.Mesh(this.coreGeo, this.coreMat)
    this.coreMesh.frustumCulled = false
    this.coreMesh.visible = false
    this.scene.add(this.coreMesh)
  }

  addPoint(x: number, z: number, isSwipe: boolean, nowMs: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(nowMs)) return
    const last = this.nodes[this.nodes.length - 1]
    if (last && last.isSwipe === isSwipe) {
      const d = Math.hypot(x - last.x, z - last.z)
      if (d < 0.25) return
      if (d > 2.2) {
        const steps = Math.min(12, Math.floor(d / 2.2))
        for (let k = 1; k <= steps; k++) {
          const r = k / (steps + 1)
          this.nodes.push({
            x: last.x + (x - last.x) * r,
            z: last.z + (z - last.z) * r,
            t: last.t + (nowMs - last.t) * r,
            isSwipe,
          })
        }
      }
    }
    this.nodes.push({ x, z, t: nowMs, isSwipe })
    while (this.nodes.length > this.maxNodes) this.nodes.shift()
  }

  clear(): void {
    this.nodes.length = 0
    this.glowMesh.visible = false
    this.coreMesh.visible = false
  }

  update(nowMs: number): void {
    const swipeAge = this.skin.swipeMaxAgeMs ?? 220
    while (this.nodes.length > 0) {
      const maxAge = this.nodes[0].isSwipe ? swipeAge : 75
      if (nowMs - this.nodes[0].t > maxAge) this.nodes.shift()
      else break
    }
    if (this.nodes.length < 2) {
      this.glowMesh.visible = false
      this.coreMesh.visible = false
      return
    }

    const isSwipeMode = this.nodes[this.nodes.length - 1].isSwipe
    const yPos = isSwipeMode ? 0.45 : 3.15
    this.glowMat.opacity = isSwipeMode ? (this.skin.swipeGlowOpacity ?? this.skin.glowOpacity ?? 0.34) : 0.16
    this.coreMat.opacity = isSwipeMode ? (this.skin.swipeCoreOpacity ?? this.skin.coreOpacity ?? 0.72) : 0.32

    let gPtr = 0
    let cPtr = 0
    let quadCount = 0

    for (let i = 0; i < this.nodes.length - 1; i++) {
      const p0 = this.nodes[i]
      const p1 = this.nodes[i + 1]
      if (p0.isSwipe !== p1.isSwipe) continue

      const dx = p1.x - p0.x
      const dz = p1.z - p0.z
      const len = Math.hypot(dx, dz)
      if (len < 1e-4) continue
      const nx = -dz / len
      const nz = dx / len

      const maxAge = p1.isSwipe ? swipeAge : 75
      const life0 = Math.max(0.05, 1 - (nowMs - p0.t) / maxAge)
      const life1 = Math.max(0.05, 1 - (nowMs - p1.t) / maxAge)

      const baseGlowHalf = p1.isSwipe ? (this.skin.swipeGlowHalf ?? R_VISUAL) : 0.75
      const baseCoreHalf = p1.isSwipe ? (this.skin.swipeCoreHalf ?? R_JUDGE) : 0.32

      const gw0 = baseGlowHalf * life0
      const gw1 = baseGlowHalf * life1
      const cw0 = baseCoreHalf * life0
      const cw1 = baseCoreHalf * life1

      this.glowVerts.set([
        p0.x - nx * gw0, yPos, p0.z - nz * gw0,
        p0.x + nx * gw0, yPos, p0.z + nz * gw0,
        p1.x - nx * gw1, yPos, p1.z - nz * gw1,
        p0.x + nx * gw0, yPos, p0.z + nz * gw0,
        p1.x + nx * gw1, yPos, p1.z + nz * gw1,
        p1.x - nx * gw1, yPos, p1.z - nz * gw1,
      ], gPtr)
      gPtr += 18

      this.coreVerts.set([
        p0.x - nx * cw0, yPos + 0.03, p0.z - nz * cw0,
        p0.x + nx * cw0, yPos + 0.03, p0.z + nz * cw0,
        p1.x - nx * cw1, yPos + 0.03, p1.z - nz * cw1,
        p0.x + nx * cw0, yPos + 0.03, p0.z + nz * cw0,
        p1.x + nx * cw1, yPos + 0.03, p1.z + nz * cw1,
        p1.x - nx * cw1, yPos + 0.03, p1.z - nz * cw1,
      ], cPtr)
      cPtr += 18
      quadCount++
    }

    if (quadCount === 0) {
      this.glowMesh.visible = false
      this.coreMesh.visible = false
      return
    }

    this.glowMesh.visible = true
    this.coreMesh.visible = true
    this.glowGeo.setDrawRange(0, quadCount * 6)
    this.coreGeo.setDrawRange(0, quadCount * 6)
    this.glowGeo.attributes.position.needsUpdate = true
    this.coreGeo.attributes.position.needsUpdate = true
  }

  dispose(): void {
    this.scene.remove(this.glowMesh)
    this.scene.remove(this.coreMesh)
    this.glowGeo.dispose()
    this.coreGeo.dispose()
    this.glowMat.dispose()
    this.coreMat.dispose()
  }
}
