import * as THREE from 'three'
import {
  ARENA_H,
  ARENA_W,
  type BoardZone,
  CARD_H,
  CARD_T,
  CARD_W,
  DEFAULT_MAX_SWIPE_DISTANCE_CM,
  DEFAULT_SWIPE_COOLDOWN_MS,
  HIT_RADIUS,
  MAX_SWIPE_DURATION_MS,
  OUTER_MARGIN,
  R_JUDGE,
  R_VISUAL,
  SMASH_SPEED_THRESHOLD,
  TOTAL_SLOTS,
  clampPointToCommittedZone,
  detectZoneFromZ,
  distPointToSegment2D,
  getSlotPosition3x16,
} from './arena3x16'
import {
  DEFAULT_CAMERA_PITCH_DEG,
  DEFAULT_CAMERA_ZOOM_PCT,
  DEFAULT_SAFE_INSETS,
  DESKTOP_SAFE_INSETS,
  ENEMY_STANDBY_POS,
  SELF_STANDBY_POS,
  clampCameraPitchDeg,
  clampCameraZoomPct,
  computeCameraFraming,
  normalizeInputType,
  readCoarsePointerDefault,
} from './cameraFraming'
import { TouchHandAnimator } from './handMotion'
import { createTatamiTexture, getCardTexture } from './textures'
import { DEFAULT_TRAIL_SKINS, FruitNinjaTrail } from './trailMesh'
import type { CardDisplayMode } from '../api/types'
import type {
  ArenaPhase,
  BoardControllerCallbacks,
  BoardPhysicsConfig,
  CameraMode,
  Card3DInput,
  OpponentHoverInput,
  OpponentSwipeInput,
  PointerInputType,
  SafeAreaInsets,
  TrailPointInput,
} from './types'

type CardAnimState = 'idle' | 'displaced' | 'resetting' | 'flying_arc' | 'eliminated_flying' | 'removed'

interface Card3DEntity {
  card: Card3DInput
  zone: BoardZone
  slotIndex: number
  baseRotY: number
  mesh: THREE.Mesh
  mats: THREE.MeshStandardMaterial[]
  topMat: THREE.MeshStandardMaterial
  highlightMesh: THREE.Mesh
  highlightMat: THREE.MeshBasicMaterial
  haloMesh: THREE.Mesh
  haloMat: THREE.MeshBasicMaterial
  homePos: THREE.Vector3
  vel: THREE.Vector3
  angVel: THREE.Vector3
  state: CardAnimState
  fadeTimer: number
  arcProgress: number
  arcStart: THREE.Vector3
  arcEnd: THREE.Vector3
}

interface BurstParticle {
  mesh: THREE.Mesh
  mat: THREE.MeshBasicMaterial
  vel: THREE.Vector3
  life: number
  maxLife: number
}

interface SlotVisual {
  slotIndex: number
  hitPlane: THREE.Mesh
  fillMat: THREE.MeshBasicMaterial
  edgeMat: THREE.LineBasicMaterial
}

function isFiniteVec3(v: { x: number; y: number; z: number }): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)
}

function isFiniteVec2(v?: { x: number; z: number } | null): v is { x: number; z: number } {
  return !!v && Number.isFinite(v.x) && Number.isFinite(v.z)
}

function safeSlot(slotIndex: number): number {
  if (!Number.isFinite(slotIndex)) return 0
  return Math.max(0, Math.min(TOTAL_SLOTS - 1, Math.trunc(slotIndex)))
}

/**
 * 纯 Three.js《经典 1v1 动漫歌留多 v2》对战舞台（严格隔离 React / UI）：
 * - 1 unit = 1 cm（87 × 52 cm 有效桌面，5.2 × 7.3 cm 卡牌，3 × 16 = 48 槽位）
 * - 视口自适应 68° / 82° 相机，双层 R_VISUAL=4 / R_JUDGE=3.2 手掌碰撞环
 * - 首次入阵单侧锁定、犯规不中断、最大挥扫行程限制 + 冷却、轻拨/猛击分级物理
 * - 己方青蓝 & 对手绯红双态《水果忍者》动态刀光 + 常驻悬浮手掌 + 五拍演出
 */
export class DuelArenaScene {
  readonly scene = new THREE.Scene()
  readonly camera: THREE.PerspectiveCamera
  readonly renderer: THREE.WebGLRenderer | null

  private cameraPitchDeg = DEFAULT_CAMERA_PITCH_DEG
  private cameraZoomPct = DEFAULT_CAMERA_ZOOM_PCT
  private focusSelf = false
  private customSafeInsets: SafeAreaInsets | null = null
  private readonly camTargetPos = new THREE.Vector3(0, 75, 30)
  private readonly camCurrentLookAt = new THREE.Vector3(0, 0, 0)
  private readonly camTargetLookAt = new THREE.Vector3(0, 0, 0)
  private readonly tableGroup = new THREE.Group()
  private readonly tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)

  private readonly selfSlots: SlotVisual[] = []
  private readonly enemySlots: SlotVisual[] = []

  private readonly handRingGroup = new THREE.Group()
  private readonly outerRingMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
  private readonly innerRingMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
  private readonly diskMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.1, side: THREE.DoubleSide })

  private readonly selfHandGroup = new THREE.Group()
  private readonly selfShadowMesh: THREE.Mesh
  private localInputType: PointerInputType = readCoarsePointerDefault()
  private activePointerId: number | null = null

  private readonly opponentHandGroup = new THREE.Group()
  private readonly opponentShadowMesh: THREE.Mesh
  private readonly opponentPos = new THREE.Vector3(0, 3.2, -16)
  private readonly opponentTargetPos = new THREE.Vector3(0, 3.2, -16)
  private opponentSwipingUntil = 0
  private opponentActive = false
  private opponentInputType: PointerInputType = 'mouse'
  private opponentInSwipeSession = false

  private readonly playerTrail: FruitNinjaTrail
  private readonly playerLungeTrail: FruitNinjaTrail
  private readonly opponentTrail: FruitNinjaTrail
  private readonly opponentLungeTrail: FruitNinjaTrail
  private readonly selfTouchMotion: TouchHandAnimator
  private readonly opponentTouchMotion: TouchHandAnimator

  private readonly particles: BurstParticle[] = []
  private readonly particleGeo = new THREE.BoxGeometry(0.55, 0.55, 0.55)
  private readonly cardGeo = new THREE.BoxGeometry(CARD_W, CARD_T, CARD_H)
  private readonly haloGeo = new THREE.BoxGeometry(CARD_W * 1.16, CARD_T * 1.5, CARD_H * 1.12)

  private boardCards: Card3DEntity[] = []
  private readonly raycaster = new THREE.Raycaster()
  private readonly pointerNDC = new THREE.Vector2()

  private phase: ArenaPhase = 'arranging'
  private arrangeLocked = false
  private cardDisplayMode: CardDisplayMode = 'image_only'
  private showHitbox = true
  private maxSwipeDistanceCm = DEFAULT_MAX_SWIPE_DISTANCE_CM
  private swipeCooldownMs = DEFAULT_SWIPE_COOLDOWN_MS

  private pointerOverCanvas = false
  private pointerSuspended = false
  private trackStartPerfMs = performance.now()
  private lastHoverSendMs = 0
  private lastTrailSendMs = 0

  private isSwiping = false
  private spaceHeld = false
  private swipeStartTimeMs = 0
  private swipeTotalDist = 0
  private cooldownUntilMs = 0
  private committedZone: BoardZone | null = null
  private readonly prevClampedPt = new THREE.Vector3()
  private prevSampleTimeMs = 0
  private readonly touchedCardsInSwipe = new Set<Card3DEntity>()
  private readonly pendingTrailPts: TrailPointInput[] = []

  private selectedPrepCard: Card3DEntity | null = null
  private draggingPrepCard: Card3DEntity | null = null
  private readonly prepDragStartPt = new THREE.Vector3()
  private prepDidDrag = false

  private hitStopTimer = 0
  private lastClockTime = performance.now()

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: BoardControllerCallbacks = {},
    physicsConfig: BoardPhysicsConfig = {},
  ) {
    this.setPhysicsConfig(physicsConfig)
    this.scene.background = new THREE.Color(0x060913)
    this.scene.fog = new THREE.FogExp2(0x060913, 0.0042)

    const width = Math.max(1, container.clientWidth || window.innerWidth)
    const height = Math.max(1, container.clientHeight || window.innerHeight)
    this.camera = new THREE.PerspectiveCamera(42, width / height, 1, 400)
    this.renderer = this.tryCreateRenderer(width, height)
    if (this.renderer) {
      container.appendChild(this.renderer.domElement)
    }

    this.setupLights()
    this.setupTableAndSlots()
    const hands = this.setupHandsAndRings()
    this.selfShadowMesh = hands.selfShadow
    this.opponentShadowMesh = hands.opponentShadow
    this.playerTrail = new FruitNinjaTrail(this.scene, DEFAULT_TRAIL_SKINS.playerCyan)
    this.playerLungeTrail = new FruitNinjaTrail(this.scene, DEFAULT_TRAIL_SKINS.playerLungeCyan)
    this.opponentTrail = new FruitNinjaTrail(this.scene, DEFAULT_TRAIL_SKINS.opponentCrimson)
    this.opponentLungeTrail = new FruitNinjaTrail(this.scene, DEFAULT_TRAIL_SKINS.opponentLungeCrimson)
    this.selfTouchMotion = new TouchHandAnimator(SELF_STANDBY_POS, this.playerTrail, this.playerLungeTrail)
    this.opponentTouchMotion = new TouchHandAnimator(ENEMY_STANDBY_POS, this.opponentTrail, this.opponentLungeTrail)
    this.updateCameraFraming(true)
  }

  private tryCreateRenderer(width: number, height: number): THREE.WebGLRenderer | null {
    try {
      const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
      r.setSize(width, height)
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
      r.shadowMap.enabled = true
      r.shadowMap.type = THREE.PCFSoftShadowMap
      r.domElement.style.touchAction = 'none'
      r.domElement.style.userSelect = 'none'
      ;(r.domElement.style as unknown as Record<string, string>).webkitUserSelect = 'none'
      ;(r.domElement.style as unknown as Record<string, string>).webkitTouchCallout = 'none'
      return r
    } catch {
      return null
    }
  }

  private resolveEffectiveSafeInsets(width: number): SafeAreaInsets {
    const isTouchOrNarrow = this.localInputType === 'touch' || readCoarsePointerDefault() === 'touch' || width < 1024
    if (!this.customSafeInsets) {
      return isTouchOrNarrow ? DEFAULT_SAFE_INSETS : DESKTOP_SAFE_INSETS
    }
    const base = this.customSafeInsets
    if (!isTouchOrNarrow) return base
    return {
      top: Math.max(8, base.top),
      right: Math.max(24, base.right),
      bottom: Math.max(24, base.bottom),
      left: Math.max(24, base.left),
    }
  }

  private updateCameraFraming(immediate: boolean): void {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth)
    const height = Math.max(1, this.container.clientHeight || window.innerHeight)
    const effectiveFocusSelf = this.focusSelf && this.phase === 'arranging' && !this.arrangeLocked
    const framing = computeCameraFraming({
      width,
      height,
      fovDeg: this.camera.fov,
      pitchDeg: this.cameraPitchDeg,
      zoomPct: this.cameraZoomPct,
      focusSelf: effectiveFocusSelf,
      safeInsets: this.resolveEffectiveSafeInsets(width),
    })

    this.camTargetPos.set(framing.position.x, framing.position.y, framing.position.z)
    this.camTargetLookAt.set(framing.lookAt.x, framing.lookAt.y, framing.lookAt.z)
    if (immediate) {
      this.camera.position.copy(this.camTargetPos)
      this.camCurrentLookAt.copy(this.camTargetLookAt)
      this.camera.lookAt(this.camCurrentLookAt)
    }
  }

  private setupLights(): void {
    this.scene.add(new THREE.AmbientLight(0xdbeafe, 0.72))
    const dirLight = new THREE.DirectionalLight(0xfffbeb, 0.92)
    dirLight.position.set(22, 85, 34)
    dirLight.castShadow = true
    dirLight.shadow.mapSize.width = 1024
    dirLight.shadow.mapSize.height = 1024
    dirLight.shadow.camera.left = -56
    dirLight.shadow.camera.right = 56
    dirLight.shadow.camera.top = 40
    dirLight.shadow.camera.bottom = -40
    this.scene.add(dirLight)

    const cyanRim = new THREE.PointLight(0x22d3ee, 0.52, 160)
    cyanRim.position.set(-48, 32, 32)
    this.scene.add(cyanRim)

    const roseRim = new THREE.PointLight(0xf43f5e, 0.44, 160)
    roseRim.position.set(48, 32, -32)
    this.scene.add(roseRim)
  }

  private setupTableAndSlots(): void {
    this.scene.add(this.tableGroup)
    const tatamiW = ARENA_W + OUTER_MARGIN * 2
    const tatamiH = ARENA_H + OUTER_MARGIN * 2

    const tatamiMesh = new THREE.Mesh(
      new THREE.BoxGeometry(tatamiW, 1.4, tatamiH),
      new THREE.MeshStandardMaterial({ map: createTatamiTexture(), roughness: 0.86, metalness: 0.04 }),
    )
    tatamiMesh.position.y = -0.7
    tatamiMesh.receiveShadow = true
    this.tableGroup.add(tatamiMesh)

    const woodTrim = new THREE.Mesh(
      new THREE.BoxGeometry(tatamiW + 3.2, 1.7, tatamiH + 3.2),
      new THREE.MeshStandardMaterial({ color: 0x3b2314, roughness: 0.38, metalness: 0.14 }),
    )
    woodTrim.position.y = -0.95
    woodTrim.receiveShadow = true
    this.tableGroup.add(woodTrim)

    const boundaryEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(ARENA_W, ARENA_H)),
      new THREE.LineBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.48 }),
    )
    boundaryEdges.rotation.x = -Math.PI / 2
    boundaryEdges.position.y = 0.03
    this.tableGroup.add(boundaryEdges)

    const centerBand = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA_W, 3.0),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.12, side: THREE.DoubleSide }),
    )
    centerBand.rotation.x = -Math.PI / 2
    centerBand.position.y = 0.02
    this.tableGroup.add(centerBand)

    const centerLine = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA_W, 0.22),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.85 }),
    )
    centerLine.rotation.x = -Math.PI / 2
    centerLine.position.y = 0.035
    this.tableGroup.add(centerLine)

    const slotGeo = new THREE.PlaneGeometry(CARD_W * 1.01, CARD_H * 1.01)
    const slotEdgeGeo = new THREE.EdgesGeometry(slotGeo)
    ;(['self', 'enemy'] as const).forEach((zone) => {
      for (let i = 0; i < TOTAL_SLOTS; i++) {
        const pos = getSlotPosition3x16(zone, i)
        const edgeMat = new THREE.LineBasicMaterial({
          color: zone === 'self' ? 0x38bdf8 : 0xf43f5e,
          transparent: true,
          opacity: zone === 'self' ? 0.22 : 0.14,
        })
        const edgeLine = new THREE.LineSegments(slotEdgeGeo, edgeMat)
        edgeLine.rotation.x = -Math.PI / 2
        edgeLine.position.set(pos.x, 0.025, pos.z)
        this.tableGroup.add(edgeLine)

        const fillMat = new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0, side: THREE.DoubleSide })
        const hitPlane = new THREE.Mesh(slotGeo, fillMat)
        hitPlane.rotation.x = -Math.PI / 2
        hitPlane.position.set(pos.x, 0.02, pos.z)
        hitPlane.userData = { slotIndex: i }
        this.tableGroup.add(hitPlane)

        const visual: SlotVisual = { slotIndex: i, hitPlane, fillMat, edgeMat }
        if (zone === 'self') this.selfSlots.push(visual)
        else this.enemySlots.push(visual)
      }
    })
  }

  private populatePalmHand(
    group: THREE.Group,
    palmColor: number,
    emissiveColor: number,
    ringColor: number,
    initialPos: { x: number; y: number; z: number },
  ): THREE.Mesh {
    const palmMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(1.4, 1.7, 0.45, 24),
      new THREE.MeshStandardMaterial({ color: palmColor, emissive: emissiveColor, emissiveIntensity: 0.45, roughness: 0.3 }),
    )
    group.add(palmMesh)
    const ringMesh = new THREE.Mesh(
      new THREE.RingGeometry(R_VISUAL - 0.25, R_VISUAL, 36),
      new THREE.MeshBasicMaterial({ color: ringColor, transparent: true, opacity: 0.4, side: THREE.DoubleSide }),
    )
    ringMesh.rotation.x = -Math.PI / 2
    group.add(ringMesh)
    group.position.set(initialPos.x, initialPos.y, initialPos.z)
    group.visible = false
    this.scene.add(group)

    const shadowMesh = new THREE.Mesh(
      new THREE.CircleGeometry(2.3, 24),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }),
    )
    shadowMesh.rotation.x = -Math.PI / 2
    shadowMesh.position.set(initialPos.x, 0.04, initialPos.z)
    shadowMesh.visible = false
    this.scene.add(shadowMesh)
    return shadowMesh
  }

  private setupHandsAndRings(): { selfShadow: THREE.Mesh; opponentShadow: THREE.Mesh } {
    const outerRing = new THREE.Mesh(new THREE.RingGeometry(R_VISUAL - 0.16, R_VISUAL, 48), this.outerRingMat)
    outerRing.rotation.x = -Math.PI / 2
    this.handRingGroup.add(outerRing)

    const innerRing = new THREE.Mesh(new THREE.RingGeometry(R_JUDGE - 0.1, R_JUDGE, 40), this.innerRingMat)
    innerRing.rotation.x = -Math.PI / 2
    this.handRingGroup.add(innerRing)

    const disk = new THREE.Mesh(new THREE.CircleGeometry(R_VISUAL - 0.16, 48), this.diskMat)
    disk.rotation.x = -Math.PI / 2
    this.handRingGroup.add(disk)
    this.handRingGroup.position.y = 0.12
    this.handRingGroup.visible = false
    this.scene.add(this.handRingGroup)

    const selfShadow = this.populatePalmHand(this.selfHandGroup, 0x38bdf8, 0x0284c7, 0x22d3ee, SELF_STANDBY_POS)
    const opponentShadow = this.populatePalmHand(this.opponentHandGroup, 0xfb7185, 0xe11d48, 0xf43f5e, { x: 0, y: 3.2, z: -16 })
    return { selfShadow, opponentShadow }
  }

  private createCard3D(card: Card3DInput, zone: BoardZone): Card3DEntity {
    const slot = safeSlot(card.slotIndex)
    const sideMat = new THREE.MeshStandardMaterial({ color: 0xf5efe6, roughness: 0.5, transparent: true, opacity: 1 })
    const backMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, transparent: true, opacity: 1 })
    const topMat = new THREE.MeshStandardMaterial({
      map: getCardTexture(card, zone === 'enemy', this.cardDisplayMode),
      roughness: 0.35,
      metalness: 0.05,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      transparent: true,
      opacity: 1,
    })
    const mats = [sideMat, sideMat, topMat, backMat, sideMat, sideMat]
    const mesh = new THREE.Mesh(this.cardGeo, mats)
    mesh.castShadow = true
    mesh.receiveShadow = true

    const pos = getSlotPosition3x16(zone, slot)
    const baseRotY = zone === 'enemy' ? Math.PI : 0
    mesh.position.copy(pos)
    mesh.rotation.y = baseRotY

    const highlightMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0, side: THREE.DoubleSide })
    const highlightMesh = new THREE.Mesh(new THREE.PlaneGeometry(CARD_W * 1.14, CARD_H * 1.12), highlightMat)
    highlightMesh.rotation.x = -Math.PI / 2
    highlightMesh.position.y = -0.05
    mesh.add(highlightMesh)

    const haloMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0, side: THREE.DoubleSide })
    const haloMesh = new THREE.Mesh(this.haloGeo, haloMat)
    haloMesh.visible = false
    mesh.add(haloMesh)

    this.scene.add(mesh)
    return {
      card: { ...card, slotIndex: slot },
      zone,
      slotIndex: slot,
      baseRotY,
      mesh,
      mats,
      topMat,
      highlightMesh,
      highlightMat,
      haloMesh,
      haloMat,
      homePos: pos.clone(),
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      state: 'idle',
      fadeTimer: 0,
      arcProgress: 0,
      arcStart: new THREE.Vector3(),
      arcEnd: new THREE.Vector3(),
    }
  }

  /** 将权威牌面同步至 3×16 棋盘（护栏保护局部状态，不销毁飞行/位移演出中的卡牌） */
  syncCards(selfCards: Card3DInput[], enemyCards: Card3DInput[]): void {
    if (!Array.isArray(selfCards) || !Array.isArray(enemyCards)) return

    const incoming = new Map<number, { card: Card3DInput; zone: BoardZone }>()
    selfCards.forEach((c) => {
      if (c && Number.isFinite(c.id)) {
        incoming.set(c.id, { card: { ...c, slotIndex: safeSlot(c.slotIndex) }, zone: 'self' })
      }
    })
    enemyCards.forEach((c) => {
      if (c && Number.isFinite(c.id)) {
        incoming.set(c.id, { card: { ...c, slotIndex: safeSlot(c.slotIndex) }, zone: 'enemy' })
      }
    })

    const kept: Card3DEntity[] = []
    const existingById = new Map<number, Card3DEntity>()
    for (const entity of this.boardCards) {
      if (entity.state === 'eliminated_flying') {
        kept.push(entity)
        continue
      }
      const next = incoming.get(entity.card.id)
      if (!next) {
        this.scene.remove(entity.mesh)
        continue
      }
      existingById.set(entity.card.id, entity)
      kept.push(entity)

      const zoneChanged = entity.zone !== next.zone
      const slotChanged = entity.slotIndex !== next.card.slotIndex
      entity.card = next.card
      entity.zone = next.zone
      entity.slotIndex = next.card.slotIndex
      entity.baseRotY = next.zone === 'enemy' ? Math.PI : 0
      const newHome = getSlotPosition3x16(next.zone, next.card.slotIndex)
      if (!isFiniteVec3(newHome)) continue

      if (zoneChanged) {
        entity.topMat.map = getCardTexture(next.card, next.zone === 'enemy', this.cardDisplayMode)
        entity.topMat.needsUpdate = true
        entity.arcStart.copy(isFiniteVec3(entity.mesh.position) ? entity.mesh.position : newHome)
        entity.arcEnd.copy(newHome)
        entity.homePos.copy(newHome)
        entity.arcProgress = 0
        entity.state = 'flying_arc'
      } else if (slotChanged && entity.state !== 'flying_arc') {
        entity.homePos.copy(newHome)
        entity.state = 'resetting'
      } else if (entity.state === 'idle') {
        entity.homePos.copy(newHome)
        entity.mesh.position.copy(newHome)
        entity.mesh.rotation.set(0, entity.baseRotY, 0)
        entity.mesh.scale.set(1, 1, 1)
      }
    }

    incoming.forEach(({ card, zone }) => {
      if (!existingById.has(card.id)) {
        kept.push(this.createCard3D(card, zone))
      }
    })

    this.boardCards = kept
    this.refreshPhaseHighlights()
  }

  setPhysicsConfig(cfg: BoardPhysicsConfig): void {
    let camDirty = false
    if (Number.isFinite(cfg.maxSwipeDistanceCm) && (cfg.maxSwipeDistanceCm ?? 0) > 5) {
      this.maxSwipeDistanceCm = cfg.maxSwipeDistanceCm!
    }
    if (Number.isFinite(cfg.swipeCooldownMs) && (cfg.swipeCooldownMs ?? 0) >= 0) {
      this.swipeCooldownMs = cfg.swipeCooldownMs!
    }
    if (typeof cfg.arrangeLocked === 'boolean') {
      this.arrangeLocked = cfg.arrangeLocked
      if (this.arrangeLocked) {
        this.selectedPrepCard = null
        this.draggingPrepCard = null
        this.updatePrepSlotHighlights(false)
        if (this.focusSelf) {
          this.focusSelf = false
          camDirty = true
        }
      }
    }
    if (Number.isFinite(cfg.cameraZoomPct)) {
      const nextZoom = clampCameraZoomPct(cfg.cameraZoomPct)
      if (nextZoom !== this.cameraZoomPct) {
        this.cameraZoomPct = nextZoom
        camDirty = true
      }
    }
    if (Number.isFinite(cfg.cameraPitchDeg)) {
      const nextPitch = clampCameraPitchDeg(cfg.cameraPitchDeg)
      if (nextPitch !== this.cameraPitchDeg) {
        this.cameraPitchDeg = nextPitch
        camDirty = true
      }
    }
    if (typeof cfg.focusSelf === 'boolean') {
      const nextFocus = cfg.focusSelf && this.phase === 'arranging' && !this.arrangeLocked
      if (nextFocus !== this.focusSelf) {
        this.focusSelf = nextFocus
        camDirty = true
      }
    }
    if (cfg.safeInsets) {
      this.customSafeInsets = cfg.safeInsets
      camDirty = true
    }
    if (cfg.cardDisplayMode && cfg.cardDisplayMode !== this.cardDisplayMode) {
      this.cardDisplayMode = cfg.cardDisplayMode
      this.boardCards.forEach((c) => {
        c.topMat.map = getCardTexture(c.card, c.zone === 'enemy', this.cardDisplayMode)
        c.topMat.needsUpdate = true
      })
    }
    if (camDirty) {
      this.updateCameraFraming(false)
    }
  }

  private isArrangeablePhase(): boolean {
    return this.phase === 'arranging' || this.phase === 'post_adjust'
  }

  setTrackStartPerfMs(ms = performance.now()): void {
    this.trackStartPerfMs = ms
    this.touchedCardsInSwipe.clear()
    this.playerTrail.clear()
    this.playerLungeTrail.clear()
    if (this.localInputType === 'touch') {
      this.selfTouchMotion.resetStandby()
      this.callbacks.onPointerHover?.({
        x: SELF_STANDBY_POS.x,
        z: SELF_STANDBY_POS.z,
        active: false,
        input_type: 'touch',
      })
    }
  }

  setPhase(phase: ArenaPhase): void {
    const prevPhase = this.phase
    this.phase = phase
    if (!this.isArrangeablePhase()) {
      this.selectedPrepCard = null
      this.draggingPrepCard = null
      this.updatePrepSlotHighlights(false)
    }
    if (phase !== 'arranging' && this.focusSelf) {
      this.focusSelf = false
      this.updateCameraFraming(false)
    } else if (prevPhase !== phase && this.focusSelf) {
      this.updateCameraFraming(false)
    }
    if (phase !== 'duel') {
      const now = performance.now()
      this.endPlayerSwipe(false, now)
      if (this.localInputType === 'touch') this.selfTouchMotion.beginReturn(now)
      if (this.opponentInputType === 'touch') {
        this.opponentInSwipeSession = false
        this.opponentTouchMotion.beginReturn(now)
      }
    } else if (this.localInputType === 'touch') {
      this.selfTouchMotion.resetStandby()
      this.callbacks.onPointerHover?.({
        x: SELF_STANDBY_POS.x,
        z: SELF_STANDBY_POS.z,
        active: false,
        input_type: 'touch',
      })
    }
    this.refreshPhaseHighlights()
  }

  private refreshPhaseHighlights(): void {
    const isSendPick = this.phase === 'send_pick'
    this.boardCards.forEach((c) => {
      if (!this.isCardActive(c)) return
      if (isSendPick && c.zone === 'self') {
        c.highlightMat.color.setHex(0xfbbf24)
        c.highlightMat.opacity = 0.8
      } else if (this.isArrangeablePhase() && !this.arrangeLocked && c.zone === 'self' && this.selectedPrepCard === c) {
        c.highlightMat.color.setHex(0x22d3ee)
        c.highlightMat.opacity = 0.8
      } else {
        c.highlightMat.opacity = 0
      }
    })
  }

  setCameraMode(mode: CameraMode): void {
    this.setCameraPitchDeg(mode === 'top' ? 82 : 68)
  }

  setCameraPitchDeg(deg: number): void {
    this.cameraPitchDeg = clampCameraPitchDeg(deg)
    this.updateCameraFraming(false)
  }

  setCameraZoomPct(pct: number): void {
    this.cameraZoomPct = clampCameraZoomPct(pct)
    this.updateCameraFraming(false)
  }

  setFocusSelf(enabled: boolean): void {
    this.focusSelf = enabled && this.phase === 'arranging' && !this.arrangeLocked
    this.updateCameraFraming(false)
  }

  setSafeInsets(insets: SafeAreaInsets): void {
    this.customSafeInsets = insets
    this.updateCameraFraming(false)
  }

  private updateLocalInputType(pointerType?: string): void {
    if (!pointerType) return
    this.notifyInputType(normalizeInputType(pointerType))
  }

  notifyInputType(inputType: PointerInputType): void {
    if (this.localInputType === inputType) return
    this.localInputType = inputType
    if (inputType === 'touch') {
      this.selfTouchMotion.resetStandby()
      this.emitCursor(0, 0, null, false, 0)
      if (this.phase === 'duel') {
        this.callbacks.onPointerHover?.({
          x: SELF_STANDBY_POS.x,
          z: SELF_STANDBY_POS.z,
          active: false,
          input_type: 'touch',
        })
      }
    }
    this.updateCameraFraming(false)
  }

  setShowHitbox(enabled: boolean): void {
    this.showHitbox = enabled
    if (!enabled) this.handRingGroup.visible = false
  }

  setPointerSuspended(suspended: boolean): void {
    this.pointerSuspended = suspended
    if (suspended) {
      this.pointerOverCanvas = false
      this.handRingGroup.visible = false
      this.emitCursor(0, 0, null, false, 0)
    }
  }

  /** 对手悬停 / 触控待机同步（已转换为查看者视角坐标） */
  applyOpponentHover(input: OpponentHoverInput): void {
    if (!Number.isFinite(input.x) || !Number.isFinite(input.z)) return
    const now = performance.now()
    const inType: PointerInputType = input.input_type ?? (this.opponentInputType === 'touch' ? 'touch' : 'mouse')
    if (inType === 'touch') {
      if (this.opponentInputType !== 'touch') {
        this.opponentInputType = 'touch'
        this.opponentTouchMotion.resetStandby()
      }
      this.opponentActive = true
      if (!input.active) {
        this.opponentInSwipeSession = false
        this.opponentTouchMotion.beginReturn(now)
      } else {
        this.opponentTouchMotion.pushSwipePoint(input.x, input.z, now)
      }
      return
    }

    this.opponentInputType = 'mouse'
    this.opponentActive = input.active
    if (!input.active) return
    this.opponentTargetPos.set(input.x, 3.2, input.z)
    if (this.phase === 'duel') {
      this.opponentTrail.addPoint(input.x, input.z, false, now)
    }
  }

  /** 对手刀光同步与同步卡牌触碰推飞表现（触控首段突刺纯视觉、零碰撞） */
  applyOpponentSwipe(input: OpponentSwipeInput): void {
    if (!Array.isArray(input.points) || input.points.length === 0) return
    const now = performance.now()
    const inType: PointerInputType = input.input_type ?? (this.opponentInputType === 'touch' ? 'touch' : 'mouse')
    const pts = input.points

    // 卡牌物理碰撞严格仅针对真实滑动轨迹段 (pts[0] -> pts[1] -> ...)，绝不包含待机位突刺段
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1]
      const pt = pts[i]
      if (!Number.isFinite(prev.x) || !Number.isFinite(prev.z) || !Number.isFinite(pt.x) || !Number.isFinite(pt.z)) continue
      const dx = pt.x - prev.x
      const dz = pt.z - prev.z
      const len = Math.hypot(dx, dz)
      if (len > 1e-4) {
        const dir = new THREE.Vector3(dx / len, 0, dz / len)
        this.boardCards.forEach((c) => {
          if (!this.isCardActive(c)) return
          if (input.committed_zone && c.zone !== input.committed_zone) return
          const d = distPointToSegment2D(c.mesh.position.x, c.mesh.position.z, prev.x, prev.z, pt.x, pt.z)
          if (d <= HIT_RADIUS) {
            this.applyVelocityGradedPhysics(c, dir, Math.max(60, input.speed_cm_s || 135))
          }
        })
      }
    }

    this.opponentActive = true
    if (inType === 'touch') {
      if (this.opponentInputType !== 'touch') {
        this.opponentInputType = 'touch'
        this.opponentTouchMotion.resetStandby()
      }
      let startIdx = 0
      if (!this.opponentInSwipeSession) {
        const first = pts[0]
        if (Number.isFinite(first.x) && Number.isFinite(first.z)) {
          this.opponentTouchMotion.beginLunge(first.x, first.z, now)
          this.opponentInSwipeSession = true
          startIdx = 1
        }
      }
      for (let i = startIdx; i < pts.length; i++) {
        const pt = pts[i]
        if (Number.isFinite(pt.x) && Number.isFinite(pt.z)) {
          this.opponentTouchMotion.pushSwipePoint(pt.x, pt.z, now)
        }
      }
      if (input.is_end) {
        this.opponentInSwipeSession = false
        this.opponentTouchMotion.beginReturn(now)
      }
      return
    }

    this.opponentInputType = 'mouse'
    this.opponentSwipingUntil = now + 220
    for (const pt of pts) {
      if (Number.isFinite(pt.x) && Number.isFinite(pt.z)) {
        this.opponentTrail.addPoint(pt.x, pt.z, true, now)
      }
    }
    const last = pts[pts.length - 1]
    if (Number.isFinite(last.x) && Number.isFinite(last.z)) {
      this.opponentPos.set(last.x, 0.5, last.z)
      this.opponentTargetPos.set(last.x, 3.2, last.z)
    }
  }

  /** 吹哨击飞目标牌（含 130ms 顿帧与粒子） */
  launchWinningCard(cardId: number, dirVec?: { x: number; z: number }, glowHex = 0xfbbf24, useHitStop = false): void {
    const target = this.boardCards.find(c => c.card.id === cardId && c.state !== 'removed')
    if (!target) return
    if (useHitStop) this.hitStopTimer = 0.13

    target.state = 'eliminated_flying'
    target.fadeTimer = 1.2
    target.haloMat.color.setHex(glowHex)
    target.haloMat.opacity = 0.85
    target.haloMesh.visible = true
    target.topMat.emissive.setHex(glowHex)
    target.topMat.emissiveIntensity = 0.9

    const dir = this.safeVecDir(dirVec, 0.15, -1)
    target.vel.set(dir.x * 55, 38 + Math.random() * 8, dir.z * 55)
    target.angVel.set(12, (Math.random() - 0.5) * 14, 11)
    this.spawnBurst(target.mesh.position, glowHex, 32)
  }

  /** 磁吸归位所有被推开或掀翻的非目标牌 */
  resetDisplacedCards(): void {
    let any = false
    this.boardCards.forEach((c) => {
      if (c.state === 'displaced') {
        c.state = 'resetting'
        any = true
      }
    })
    if (any) this.callbacks.onSnapFeedback?.()
  }

  /** 触发送牌高抛物线飞跃中线落位 */
  triggerSendFlight(card: Card3DInput, toZone: BoardZone, toSlot: number, discardedOverflow: boolean): void {
    if (discardedOverflow) {
      this.launchWinningCard(card.id, { x: 0, z: toZone === 'enemy' ? -1 : 1 }, 0xfbbf24, false)
      return
    }
    const slot = safeSlot(toSlot)
    let entity = this.boardCards.find(c => c.card.id === card.id && c.state !== 'removed')
    if (!entity) {
      entity = this.createCard3D({ ...card, slotIndex: slot }, toZone)
      this.boardCards.push(entity)
    }
    entity.zone = toZone
    entity.slotIndex = slot
    entity.baseRotY = toZone === 'enemy' ? Math.PI : 0
    entity.card = { ...card, slotIndex: slot }
    entity.topMat.map = getCardTexture(entity.card, toZone === 'enemy', this.cardDisplayMode)
    entity.topMat.needsUpdate = true
    entity.arcStart.copy(isFiniteVec3(entity.mesh.position) ? entity.mesh.position : getSlotPosition3x16(toZone, slot))
    entity.arcEnd.copy(getSlotPosition3x16(toZone, slot))
    entity.homePos.copy(entity.arcEnd)
    entity.arcProgress = 0
    entity.state = 'flying_arc'
    this.callbacks.onWhooshFeedback?.()
  }

  private safeVecDir(dir: { x: number; z: number } | undefined, fallbackX: number, fallbackZ: number): THREE.Vector3 {
    if (isFiniteVec2(dir)) {
      const v = new THREE.Vector3(dir.x, 0, dir.z)
      if (v.lengthSq() > 1e-8) return v.normalize()
    }
    return new THREE.Vector3(fallbackX, 0, fallbackZ).normalize()
  }

  private applyVelocityGradedPhysics(c: Card3DEntity, dirVec: THREE.Vector3, speedCmPerSec: number): void {
    if (!this.isCardActive(c)) return
    this.callbacks.onSlapFeedback?.()
    const dir = dirVec.clone()
    if (dir.lengthSq() < 1e-8) dir.set(0, 0, -1)
    else dir.normalize()

    if (speedCmPerSec < SMASH_SPEED_THRESHOLD) {
      const slideSpeed = THREE.MathUtils.clamp(speedCmPerSec * 0.42, 16, 42)
      c.state = 'displaced'
      c.vel.set(dir.x * slideSpeed + (Math.random() - 0.5) * 6, 0, dir.z * slideSpeed + (Math.random() - 0.5) * 6)
      c.angVel.set(0, (Math.random() - 0.5) * 9, 0)
    } else {
      const launchSpeed = THREE.MathUtils.clamp(speedCmPerSec * 0.45, 38, 68)
      c.state = 'displaced'
      c.vel.set(
        dir.x * launchSpeed + (Math.random() - 0.5) * 14,
        18 + Math.random() * 14,
        dir.z * launchSpeed + (Math.random() - 0.5) * 14,
      )
      c.angVel.set((Math.random() - 0.5) * 13, (Math.random() - 0.5) * 15, (Math.random() - 0.5) * 13)
    }
  }

  private spawnBurst(pos: THREE.Vector3, colorHex: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 1 })
      const m = new THREE.Mesh(this.particleGeo, mat)
      m.position.set(pos.x, pos.y + 0.8, pos.z)
      const angle = Math.random() * Math.PI * 2
      const spd = 14 + Math.random() * 28
      this.scene.add(m)
      this.particles.push({
        mesh: m,
        mat,
        vel: new THREE.Vector3(Math.cos(angle) * spd, 18 + Math.random() * 24, Math.sin(angle) * spd),
        life: 0.65 + Math.random() * 0.35,
        maxLife: 1.0,
      })
    }
  }

  private updatePrepSlotHighlights(active: boolean): void {
    const occupied = new Set(this.boardCards.filter(c => c.zone === 'self' && this.isCardActive(c)).map(c => c.slotIndex))
    this.selfSlots.forEach((s) => {
      const isEmpty = !occupied.has(s.slotIndex)
      if (active && this.isArrangeablePhase() && !this.arrangeLocked) {
        s.fillMat.opacity = isEmpty ? 0.24 : 0.08
        s.edgeMat.color.setHex(isEmpty ? 0x34d399 : 0x38bdf8)
        s.edgeMat.opacity = isEmpty ? 0.9 : 0.45
      } else {
        s.fillMat.opacity = 0
        s.edgeMat.color.setHex(0x38bdf8)
        s.edgeMat.opacity = 0.22
      }
    })
  }

  private isCardActive(c: Card3DEntity): boolean {
    return c.state !== 'removed' && c.state !== 'eliminated_flying'
  }

  private getCanvasRect(): DOMRect {
    return this.renderer ? this.renderer.domElement.getBoundingClientRect() : this.container.getBoundingClientRect()
  }

  private updateNDC(clientX: number, clientY: number): void {
    const rect = this.getCanvasRect()
    this.pointerNDC.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
    this.pointerNDC.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
  }

  private getWorldPoint(clientX: number, clientY: number): THREE.Vector3 | null {
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null
    this.updateNDC(clientX, clientY)
    this.raycaster.setFromCamera(this.pointerNDC, this.camera)
    const pt = new THREE.Vector3()
    const hit = this.raycaster.ray.intersectPlane(this.tablePlane, pt)
    if (!hit || !isFiniteVec3(pt) || Math.abs(pt.x) > ARENA_W * 2 || Math.abs(pt.z) > ARENA_H * 2) return null
    return pt
  }

  private getCardAtPointer(clientX: number, clientY: number): Card3DEntity | null {
    this.updateNDC(clientX, clientY)
    this.raycaster.setFromCamera(this.pointerNDC, this.camera)
    const meshes = this.boardCards.filter(c => this.isCardActive(c)).map(c => c.mesh)
    const hits = this.raycaster.intersectObjects(meshes, false)
    return hits.length > 0 ? (this.boardCards.find(c => c.mesh === hits[0].object) ?? null) : null
  }

  private getSelfSlotAtPointer(clientX: number, clientY: number): number | null {
    this.updateNDC(clientX, clientY)
    this.raycaster.setFromCamera(this.pointerNDC, this.camera)
    const hits = this.raycaster.intersectObjects(this.selfSlots.map(s => s.hitPlane), false)
    return hits.length > 0 ? (hits[0].object.userData.slotIndex as number) : null
  }

  private emitCursor(clientX: number, clientY: number, worldPt: THREE.Vector3 | null, swipingNow: boolean, angleRad: number): void {
    const showSvgCursor = this.pointerOverCanvas && !this.pointerSuspended && this.localInputType === 'mouse'
    this.callbacks.onCursorChange?.({ visible: showSvgCursor, clientX, clientY, swiping: swipingNow, angleRad })

    const allowRing = this.showHitbox && !this.pointerSuspended && worldPt
      && (this.localInputType === 'mouse' ? this.pointerOverCanvas : swipingNow)
      && Math.abs(worldPt.x) <= ARENA_W / 2 + 5 && Math.abs(worldPt.z) <= ARENA_H / 2 + 5
    if (allowRing && worldPt) {
      this.handRingGroup.position.set(worldPt.x, 0.12, worldPt.z)
      this.handRingGroup.visible = true
      this.outerRingMat.color.setHex(swipingNow ? 0x38bdf8 : 0x22d3ee)
      this.diskMat.opacity = swipingNow ? 0.18 : 0.08
    } else {
      this.handRingGroup.visible = false
    }
  }

  private beginPlayerSwipe(pt: THREE.Vector3, nowMs: number): void {
    if (nowMs < this.cooldownUntilMs) return
    this.isSwiping = true
    this.swipeStartTimeMs = nowMs
    this.swipeTotalDist = 0
    this.committedZone = detectZoneFromZ(pt.z)
    const startPt = clampPointToCommittedZone(pt, this.committedZone)
    this.prevClampedPt.copy(startPt)
    this.prevSampleTimeMs = nowMs
    this.touchedCardsInSwipe.clear()
    this.pendingTrailPts.length = 0
    this.pendingTrailPts.push({ x: startPt.x, z: startPt.z, t_ms: Math.round(nowMs) })
    if (this.localInputType === 'touch') {
      // 落指瞬间从底线待机位突刺至 P_start（纯视觉半透明残影，严禁参与物理碰撞）
      this.selfTouchMotion.beginLunge(startPt.x, startPt.z, nowMs)
    } else {
      this.playerTrail.addPoint(startPt.x, startPt.z, true, nowMs)
    }
    this.callbacks.onWhooshFeedback?.()
  }

  private continuePlayerSwipe(pt: THREE.Vector3, clientX: number, clientY: number, nowMs: number): void {
    if (!this.isSwiping) return
    if (nowMs - this.swipeStartTimeMs > MAX_SWIPE_DURATION_MS) {
      this.endPlayerSwipe(true, nowMs)
      this.emitCursor(clientX, clientY, pt, false, 0)
      return
    }
    if (this.committedZone === null) {
      this.committedZone = detectZoneFromZ(pt.z)
    }

    let clampedPt = clampPointToCommittedZone(pt, this.committedZone)
    let segDist = clampedPt.distanceTo(this.prevClampedPt)
    if (segDist < 0.25) return

    let reachedDistanceCap = false
    if (this.swipeTotalDist + segDist >= this.maxSwipeDistanceCm) {
      const rem = Math.max(0, this.maxSwipeDistanceCm - this.swipeTotalDist)
      if (rem < 0.1) {
        this.endPlayerSwipe(true, nowMs)
        this.emitCursor(clientX, clientY, pt, false, 0)
        return
      }
      const stepVec = new THREE.Vector3().subVectors(clampedPt, this.prevClampedPt).normalize().multiplyScalar(rem)
      clampedPt = this.prevClampedPt.clone().add(stepVec)
      segDist = rem
      reachedDistanceCap = true
    }

    this.swipeTotalDist += segDist
    const dtSec = Math.max((nowMs - this.prevSampleTimeMs) / 1000, 0.004)
    const speedCmPerSec = segDist / dtSec
    const dir = new THREE.Vector3().subVectors(clampedPt, this.prevClampedPt).normalize()
    const angle = Math.atan2(dir.z, dir.x)

    if (this.localInputType === 'touch') {
      this.selfTouchMotion.pushSwipePoint(clampedPt.x, clampedPt.z, nowMs)
    } else {
      this.playerTrail.addPoint(clampedPt.x, clampedPt.z, true, nowMs)
    }
    this.pendingTrailPts.push({ x: clampedPt.x, z: clampedPt.z, t_ms: Math.round(nowMs) })
    this.emitCursor(clientX, clientY, clampedPt, true, angle)

    if (this.phase === 'duel' && this.committedZone !== null) {
      const zone = this.committedZone
      this.boardCards.forEach((c) => {
        if (!this.isCardActive(c) || c.zone !== zone || this.touchedCardsInSwipe.has(c)) return
        const d = distPointToSegment2D(
          c.mesh.position.x,
          c.mesh.position.z,
          this.prevClampedPt.x,
          this.prevClampedPt.z,
          clampedPt.x,
          clampedPt.z,
        )
        if (d <= HIT_RADIUS) {
          this.touchedCardsInSwipe.add(c)
          this.applyVelocityGradedPhysics(c, dir, speedCmPerSec)
          this.callbacks.onSwipeContact?.({
            card_id: c.card.id,
            touch_zone: zone,
            dir_x: dir.x,
            dir_z: dir.z,
            client_elapsed_ms: Math.max(1, Math.round(nowMs - this.trackStartPerfMs)),
          })
        }
      })
    }

    if (nowMs - this.lastTrailSendMs >= 36) {
      this.flushTrailBatch(speedCmPerSec, false, nowMs)
    }

    this.prevClampedPt.copy(clampedPt)
    this.prevSampleTimeMs = nowMs

    if (reachedDistanceCap) {
      this.endPlayerSwipe(true, nowMs, speedCmPerSec)
      this.emitCursor(clientX, clientY, clampedPt, false, 0)
    }
  }

  private flushTrailBatch(speedCmS: number, isEnd: boolean, nowMs: number): void {
    if (this.pendingTrailPts.length === 0 && !isEnd) return
    this.lastTrailSendMs = nowMs
    this.callbacks.onSwipeTrail?.({
      committed_zone: this.committedZone ?? '',
      points: this.pendingTrailPts.splice(0, this.pendingTrailPts.length),
      speed_cm_s: Math.round(speedCmS),
      is_end: isEnd,
      input_type: this.localInputType,
    })
  }

  private endPlayerSwipe(withCooldown: boolean, nowMs = performance.now(), speedCmS = 120): void {
    if (!this.isSwiping) return
    this.isSwiping = false
    if (withCooldown) {
      this.cooldownUntilMs = nowMs + this.swipeCooldownMs
    }
    this.flushTrailBatch(speedCmS, true, nowMs)
    this.committedZone = null
    this.touchedCardsInSwipe.clear()
    if (this.localInputType === 'touch') {
      this.selfTouchMotion.beginReturn(nowMs)
      this.callbacks.onPointerHover?.({ x: 0, z: 0, active: false, input_type: 'touch' })
    }
  }

  handlePointerEnter = (e?: PointerEvent): void => {
    if (e?.pointerType) this.updateLocalInputType(e.pointerType)
    this.pointerOverCanvas = true
  }

  handlePointerLeave = (e?: PointerEvent): void => {
    if (e?.pointerType) this.updateLocalInputType(e.pointerType)
    this.pointerOverCanvas = false
    this.handRingGroup.visible = false
    this.emitCursor(0, 0, null, false, 0)
    if (this.localInputType === 'mouse') {
      this.callbacks.onPointerHover?.({ x: 0, z: 0, active: false, input_type: 'mouse' })
    }
  }

  handlePointerDown = (e: PointerEvent): void => {
    if (this.activePointerId !== null && (this.isSwiping || this.draggingPrepCard !== null) && e.pointerId !== this.activePointerId) {
      return
    }
    this.updateLocalInputType(e.pointerType)
    this.callbacks.onAudioInteraction?.()
    const nowMs = performance.now()
    const card = this.getCardAtPointer(e.clientX, e.clientY)
    const pt = this.getWorldPoint(e.clientX, e.clientY)

    if (this.isArrangeablePhase() && !this.arrangeLocked) {
      if (card && card.zone === 'self') {
        if (this.phase === 'arranging') {
          this.callbacks.onArrangeCardPreview?.(card.card)
        }
        if (this.selectedPrepCard && this.selectedPrepCard !== card) {
          this.callbacks.onArrangeMove?.(this.selectedPrepCard.slotIndex, card.slotIndex)
          this.selectedPrepCard.highlightMat.opacity = 0
          this.selectedPrepCard = null
          this.updatePrepSlotHighlights(false)
          this.callbacks.onSnapFeedback?.()
          return
        }
        this.activePointerId = e.pointerId
        try { (e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId) } catch { /* ignore */ }
        this.draggingPrepCard = card
        this.prepDragStartPt.copy(pt ?? card.mesh.position)
        this.prepDidDrag = false
        card.highlightMat.color.setHex(0x22d3ee)
        card.highlightMat.opacity = 0.8
        this.updatePrepSlotHighlights(true)
        return
      }
      if (this.selectedPrepCard) {
        const slotIdx = this.getSelfSlotAtPointer(e.clientX, e.clientY)
        if (slotIdx !== null && slotIdx !== this.selectedPrepCard.slotIndex) {
          this.callbacks.onArrangeMove?.(this.selectedPrepCard.slotIndex, slotIdx)
          this.selectedPrepCard.highlightMat.opacity = 0
          this.selectedPrepCard = null
          this.updatePrepSlotHighlights(false)
          this.callbacks.onSnapFeedback?.()
        }
      }
      return
    }

    if (this.phase === 'send_pick') {
      if (card && card.zone === 'self' && this.isCardActive(card)) {
        this.callbacks.onSendCardPick?.(card.card.id)
      }
      return
    }

    if (this.phase === 'duel' && pt) {
      this.activePointerId = e.pointerId
      try { (e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId) } catch { /* ignore */ }
      this.beginPlayerSwipe(pt, nowMs)
      this.emitCursor(e.clientX, e.clientY, pt, this.isSwiping, 0)
    }
  }

  handlePointerMove = (e: PointerEvent): void => {
    if (this.activePointerId !== null && (this.isSwiping || this.draggingPrepCard !== null) && e.pointerId !== this.activePointerId) {
      return
    }
    this.updateLocalInputType(e.pointerType)
    if (this.pointerSuspended) {
      this.pointerOverCanvas = false
      this.emitCursor(0, 0, null, false, 0)
      return
    }
    this.pointerOverCanvas = true
    const nowMs = performance.now()
    const pt = this.getWorldPoint(e.clientX, e.clientY)

    if (this.isArrangeablePhase() && !this.arrangeLocked && this.draggingPrepCard && pt) {
      if (pt.distanceTo(this.prepDragStartPt) > 0.8) this.prepDidDrag = true
      if (this.prepDidDrag) this.draggingPrepCard.mesh.position.set(pt.x, 2.2, pt.z)
      this.emitCursor(e.clientX, e.clientY, pt, false, 0)
      return
    }

    if (this.isSwiping && pt) {
      this.continuePlayerSwipe(pt, e.clientX, e.clientY, nowMs)
    } else if (this.spaceHeld && this.phase === 'duel' && pt) {
      this.beginPlayerSwipe(pt, nowMs)
      this.emitCursor(e.clientX, e.clientY, pt, this.isSwiping, 0)
    } else if (this.localInputType === 'mouse') {
      if (pt && this.phase === 'duel') {
        this.playerTrail.addPoint(pt.x, pt.z, false, nowMs)
        if (nowMs - this.lastHoverSendMs >= 55) {
          this.lastHoverSendMs = nowMs
          this.callbacks.onPointerHover?.({ x: pt.x, z: pt.z, active: true, input_type: 'mouse' })
        }
      }
      this.emitCursor(e.clientX, e.clientY, pt, false, 0)
    }
  }

  handlePointerUp = (e: PointerEvent): void => {
    if (this.activePointerId !== null && e.pointerId !== this.activePointerId) {
      return
    }
    this.updateLocalInputType(e.pointerType)
    const dom = this.renderer?.domElement ?? this.container
    try {
      if (dom.hasPointerCapture?.(e.pointerId)) dom.releasePointerCapture(e.pointerId)
    } catch { /* ignore */ }
    this.activePointerId = null

    if (this.isArrangeablePhase() && this.draggingPrepCard) {
      const card = this.draggingPrepCard
      this.draggingPrepCard = null
      if (this.prepDidDrag) {
        const dropSlot = this.getSelfSlotAtPointer(e.clientX, e.clientY)
        if (dropSlot !== null && dropSlot !== card.slotIndex) {
          this.callbacks.onArrangeMove?.(card.slotIndex, dropSlot)
        } else {
          card.state = 'resetting'
        }
        card.highlightMat.opacity = 0
        this.selectedPrepCard = null
        this.updatePrepSlotHighlights(false)
      } else {
        if (this.selectedPrepCard === card) {
          card.highlightMat.opacity = 0
          this.selectedPrepCard = null
          this.updatePrepSlotHighlights(false)
        } else {
          if (this.selectedPrepCard) this.selectedPrepCard.highlightMat.opacity = 0
          this.selectedPrepCard = card
          card.highlightMat.opacity = 0.8
          this.updatePrepSlotHighlights(true)
        }
      }
      return
    }

    if (this.isSwiping && !this.spaceHeld) {
      this.endPlayerSwipe(true)
      if (this.pointerSuspended || !this.pointerOverCanvas || this.localInputType === 'touch') {
        this.emitCursor(0, 0, null, false, 0)
      } else {
        const pt = this.getWorldPoint(e.clientX, e.clientY)
        this.emitCursor(e.clientX, e.clientY, pt, false, 0)
      }
    }
  }

  handleKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Space' && !e.repeat) {
      const tag = document.activeElement?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      e.preventDefault()
      this.spaceHeld = true
    }
  }

  handleKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Space') {
      this.spaceHeld = false
      if (this.isSwiping) this.endPlayerSwipe(true)
    }
  }

  handleVisibilityChange = (): void => {
    this.lastClockTime = performance.now()
    if (document.hidden) {
      this.activePointerId = null
      this.endPlayerSwipe(false)
      this.emitCursor(0, 0, null, false, 0)
    }
  }

  resize(): void {
    if (!this.renderer) return
    const width = Math.max(1, this.container.clientWidth)
    const height = Math.max(1, this.container.clientHeight)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height)
    this.updateCameraFraming(false)
  }

  private sanitizeCardTransform(c: Card3DEntity): void {
    if (!isFiniteVec3(c.homePos)) {
      c.homePos.copy(getSlotPosition3x16(c.zone, safeSlot(c.slotIndex)))
    }
    const valid = isFiniteVec3(c.mesh.position) && isFiniteVec3(c.mesh.rotation) && isFiniteVec3(c.mesh.scale) && isFiniteVec3(c.vel) && isFiniteVec3(c.angVel)
    if (!valid) {
      c.vel.set(0, 0, 0)
      c.angVel.set(0, 0, 0)
      c.mesh.position.copy(c.homePos)
      c.mesh.rotation.set(0, c.baseRotY, 0)
      c.mesh.scale.set(1, 1, 1)
      if (c.state !== 'eliminated_flying' && c.state !== 'removed') {
        c.state = 'idle'
      }
    }
  }

  renderFrame(): void {
    const now = performance.now()
    const dt = Math.min(Math.max((now - this.lastClockTime) / 1000, 0), 0.05)
    this.lastClockTime = now

    if (!isFiniteVec3(this.camera.position) || !isFiniteVec3(this.camTargetPos) || !isFiniteVec3(this.camCurrentLookAt)) {
      this.updateCameraFraming(true)
    }
    this.camera.position.lerp(this.camTargetPos, 0.12)
    this.camCurrentLookAt.lerp(this.camTargetLookAt, 0.12)
    this.camera.lookAt(this.camCurrentLookAt)

    // 更新双方刀光（含触控半透明突刺残影）与常驻手掌
    this.playerTrail.update(now)
    this.playerLungeTrail.update(now)
    this.opponentTrail.update(now)
    this.opponentLungeTrail.update(now)

    if (this.localInputType === 'touch' && this.phase !== 'ended') {
      const step = this.selfTouchMotion.update(now)
      this.selfHandGroup.visible = true
      this.selfShadowMesh.visible = true
      this.selfHandGroup.position.copy(this.selfTouchMotion.pos)
      this.selfShadowMesh.position.set(this.selfTouchMotion.pos.x, 0.04, this.selfTouchMotion.pos.z)
      this.selfShadowMesh.scale.setScalar(step.shadowScale)
    } else {
      this.selfHandGroup.visible = false
      this.selfShadowMesh.visible = false
    }

    if (this.opponentInputType === 'touch' && this.opponentActive && this.phase !== 'ended') {
      const step = this.opponentTouchMotion.update(now)
      this.opponentHandGroup.visible = true
      this.opponentShadowMesh.visible = true
      this.opponentHandGroup.position.copy(this.opponentTouchMotion.pos)
      this.opponentShadowMesh.position.set(this.opponentTouchMotion.pos.x, 0.04, this.opponentTouchMotion.pos.z)
      this.opponentShadowMesh.scale.setScalar(step.shadowScale)
    } else if (this.opponentInputType === 'mouse' && this.opponentActive && this.phase === 'duel') {
      this.opponentHandGroup.visible = true
      this.opponentShadowMesh.visible = true
      const isOppSwiping = now < this.opponentSwipingUntil
      if (!isOppSwiping) {
        this.opponentPos.lerp(this.opponentTargetPos, 0.18)
        this.opponentPos.y = 3.2 + Math.sin(now * 0.005) * 0.25
        this.opponentShadowMesh.scale.setScalar(1.15)
      } else {
        this.opponentShadowMesh.scale.setScalar(0.75)
      }
      this.opponentHandGroup.position.copy(this.opponentPos)
      this.opponentShadowMesh.position.set(this.opponentPos.x, 0.04, this.opponentPos.z)
    } else {
      this.opponentHandGroup.visible = false
      this.opponentShadowMesh.visible = false
    }

    if (this.isArrangeablePhase() && this.selectedPrepCard && !this.draggingPrepCard) {
      this.selectedPrepCard.mesh.position.y = CARD_T / 2 + 0.65 + Math.sin(now * 0.008) * 0.2
    }

    for (const c of this.boardCards) {
      this.sanitizeCardTransform(c)
    }

    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt)
      this.renderer?.render(this.scene, this.camera)
      return
    }

    for (let i = this.boardCards.length - 1; i >= 0; i--) {
      const c = this.boardCards[i]
      if (c.state === 'eliminated_flying') {
        c.vel.y -= 78 * dt
        c.mesh.position.addScaledVector(c.vel, dt)
        c.mesh.rotation.x += c.angVel.x * dt
        c.mesh.rotation.y += c.angVel.y * dt
        c.mesh.rotation.z += c.angVel.z * dt
        c.fadeTimer -= dt
        const alpha = Math.max(0, Math.min(1, c.fadeTimer / 0.6))
        c.mats.forEach(m => { m.opacity = alpha })
        c.haloMat.opacity = alpha * 0.85
        if (c.fadeTimer <= 0 || !Number.isFinite(c.fadeTimer)) {
          c.state = 'removed'
          this.scene.remove(c.mesh)
          this.boardCards.splice(i, 1)
          continue
        }
      } else if (c.state === 'displaced') {
        if (c.mesh.position.y > CARD_T / 2 + 0.03 || c.vel.y > 0) {
          c.vel.y -= 86 * dt
          c.mesh.position.addScaledVector(c.vel, dt)
          c.mesh.rotation.x += c.angVel.x * dt
          c.mesh.rotation.y += c.angVel.y * dt
          c.mesh.rotation.z += c.angVel.z * dt
          if (c.mesh.position.y <= CARD_T / 2 + 0.02) {
            c.mesh.position.y = CARD_T / 2 + 0.02
            c.mesh.rotation.x = 0
            c.mesh.rotation.z = 0
            c.vel.y = 0
            c.vel.multiplyScalar(0.55)
            c.angVel.set(0, c.angVel.y * 0.5, 0)
          }
        } else {
          // 低速轻拨：榻榻米平面滑行摩擦并保留歪斜角度
          c.mesh.position.x += c.vel.x * dt
          c.mesh.position.z += c.vel.z * dt
          c.mesh.rotation.y += c.angVel.y * dt
          const drag = Math.pow(0.035, dt)
          c.vel.multiplyScalar(drag)
          c.angVel.y *= drag
        }
      } else if (c.state === 'resetting') {
        c.mesh.position.lerp(c.homePos, 0.2)
        c.mesh.rotation.x *= 0.8
        c.mesh.rotation.z *= 0.8
        c.mesh.rotation.y += (c.baseRotY - c.mesh.rotation.y) * 0.22
        if (c.mesh.position.distanceTo(c.homePos) < 0.08) {
          c.mesh.position.copy(c.homePos)
          c.mesh.rotation.set(0, c.baseRotY, 0)
          c.state = 'idle'
        }
      } else if (c.state === 'flying_arc') {
        c.arcProgress += dt * 1.45
        const t = Math.min(1, Math.max(0, c.arcProgress))
        if (!isFiniteVec3(c.arcStart)) c.arcStart.copy(c.homePos)
        if (!isFiniteVec3(c.arcEnd)) c.arcEnd.copy(c.homePos)
        c.mesh.position.lerpVectors(c.arcStart, c.arcEnd, t)
        c.mesh.position.y += Math.sin(t * Math.PI) * 15.0
        c.mesh.rotation.x = Math.sin(t * Math.PI) * 1.1
        c.mesh.rotation.y = THREE.MathUtils.lerp(c.mesh.rotation.y, c.baseRotY, 0.14)
        if (t >= 1) {
          c.mesh.position.copy(c.arcEnd)
          c.mesh.rotation.set(0, c.baseRotY, 0)
          c.state = 'idle'
        }
      }
      this.sanitizeCardTransform(c)
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]
      p.life -= dt
      if (p.life <= 0 || !Number.isFinite(p.life) || !isFiniteVec3(p.mesh.position) || !isFiniteVec3(p.vel)) {
        this.scene.remove(p.mesh)
        p.mat.dispose()
        this.particles.splice(i, 1)
        continue
      }
      p.vel.y -= 64 * dt
      p.mesh.position.addScaledVector(p.vel, dt)
      p.mesh.rotation.x += 7 * dt
      p.mesh.rotation.y += 7 * dt
      p.mat.opacity = Math.max(0, Math.min(1, p.life / Math.max(0.01, p.maxLife)))
    }

    this.renderer?.render(this.scene, this.camera)
  }

  dispose(): void {
    this.playerTrail.dispose()
    this.playerLungeTrail.dispose()
    this.opponentTrail.dispose()
    this.opponentLungeTrail.dispose()
    this.particles.forEach((p) => {
      this.scene.remove(p.mesh)
      p.mat.dispose()
    })
    this.boardCards.forEach(c => this.scene.remove(c.mesh))
    this.boardCards = []
    if (this.renderer) {
      this.renderer.domElement.remove()
      this.renderer.dispose()
    }
  }
}
