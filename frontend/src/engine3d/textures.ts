import * as THREE from 'three'
import type { CardDisplayMode, CardMask } from '../api/types'
import type { Card3DInput } from './types'

function cssHex(hex: number): string {
  return new THREE.Color(hex).getStyle()
}

export function createTatamiTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 512
  const ctx = c.getContext('2d')!
  ctx.fillStyle = cssHex(0xc9ba8e)
  ctx.fillRect(0, 0, 512, 512)

  for (let y = 0; y < 512; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.14)'
    ctx.fillRect(0, y, 512, 1.5)
  }
  for (let x = 0; x < 512; x += 14) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.04)'
    ctx.fillRect(x, 0, 2, 512)
  }
  const grad = ctx.createRadialGradient(256, 256, 70, 256, 256, 360)
  grad.addColorStop(0, 'rgba(255,255,255,0.08)')
  grad.addColorStop(1, 'rgba(0,0,0,0.26)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 512, 512)

  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(3, 2)
  return tex
}

const cardTextureCache = new Map<string, THREE.CanvasTexture>()

function drawMaskOverlay(ctx: CanvasRenderingContext2D, mask: CardMask, x: number, y: number, w: number, h: number): void {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  switch (mask.type) {
    case 'clip-edge': {
      const r = mask.ratio ?? 0.5
      ctx.fillStyle = 'rgba(0, 0, 0, 0.92)'
      const dir = mask.direction ?? 'top'
      if (dir === 'top') ctx.fillRect(x, y + h * r, w, h * (1 - r))
      else if (dir === 'bottom') ctx.fillRect(x, y, w, h * (1 - r))
      else if (dir === 'left') ctx.fillRect(x + w * r, y, w * (1 - r), h)
      else ctx.fillRect(x, y, w * (1 - r), h)
      break
    }
    case 'stripe': {
      const step = Math.max(12, Math.round((mask.width ?? 0.08) * w * 2))
      ctx.fillStyle = 'rgba(0, 0, 0, 0.86)'
      for (let i = -h; i < w + h; i += step * 2) {
        ctx.beginPath()
        ctx.moveTo(x + i, y)
        ctx.lineTo(x + i + step, y)
        ctx.lineTo(x + i + step - h, y + h)
        ctx.lineTo(x + i - h, y + h)
        ctx.closePath()
        ctx.fill()
      }
      break
    }
    case 'spotlight': {
      const cx = x + (mask.cx ?? 0.5) * w
      const cy = y + (mask.cy ?? 0.5) * h
      const r = (mask.radius ?? 0.22) * Math.min(w, h)
      const g = ctx.createRadialGradient(cx, cy, r * 0.8, cx, cy, r * 1.15)
      g.addColorStop(0, 'rgba(0,0,0,0)')
      g.addColorStop(1, 'rgba(0,0,0,0.92)')
      ctx.fillStyle = g
      ctx.fillRect(x, y, w, h)
      break
    }
    default: {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.68)'
      ctx.fillRect(x, y, w, h)
      break
    }
  }
  ctx.restore()
}

function paintCardBase(
  ctx: CanvasRenderingContext2D,
  card: Card3DInput,
  isEnemy: boolean,
  img: HTMLImageElement | null,
  displayMode: CardDisplayMode,
): void {
  const c1 = isEnemy ? 0xbe123c : 0x0284c7
  const c2 = isEnemy ? 0x4c0519 : 0x0f172a

  ctx.fillStyle = cssHex(0xfaf6ee)
  ctx.fillRect(0, 0, 260, 365)

  ctx.strokeStyle = cssHex(isEnemy ? 0xe11d48 : 0x0284c7)
  ctx.lineWidth = 8
  ctx.strokeRect(7, 7, 246, 351)

  const artX = 11
  const artY = 11
  const artW = 238
  const artH = 343

  const drawCover = () => {
    if (!img || img.naturalWidth <= 0) return
    const scale = Math.max(artW / img.naturalWidth, artH / img.naturalHeight)
    const dw = img.naturalWidth * scale
    const dh = img.naturalHeight * scale
    ctx.drawImage(img, artX + (artW - dw) / 2, artY + (artH - dh) / 2, dw, dh)
  }

  if (img && img.naturalWidth > 0) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(artX, artY, artW, artH)
    ctx.clip()
    drawCover()
    ctx.restore()
  } else {
    const grad = ctx.createLinearGradient(artX, artY, artX + artW, artY + artH)
    grad.addColorStop(0, cssHex(c1))
    grad.addColorStop(1, cssHex(c2))
    ctx.fillStyle = grad
    ctx.fillRect(artX, artY, artW, artH)

    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)'
    ctx.beginPath()
    ctx.arc(198, 72, 44, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.arc(52, 240, 34, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)'
    ctx.font = 'bold 64px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('♪', 130, 175)
  }

  if (card.mask) {
    drawMaskOverlay(ctx, card.mask, artX, artY, artW, artH)
  }

  if (displayMode === 'image_text') {
    const barH = 52
    const barY = artY + artH - barH

    ctx.save()
    ctx.beginPath()
    ctx.rect(artX, barY, artW, barH)
    ctx.clip()

    if (img && img.naturalWidth > 0 && 'filter' in ctx) {
      ctx.filter = 'blur(8px)'
      drawCover()
      ctx.filter = 'none'
    }

    const glass = ctx.createLinearGradient(artX, barY, artX, barY + barH)
    glass.addColorStop(0, 'rgba(0, 0, 0, 0.54)')
    glass.addColorStop(1, 'rgba(0, 0, 0, 0.74)')
    ctx.fillStyle = glass
    ctx.fillRect(artX, barY, artW, barH)

    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)'
    ctx.fillRect(artX, barY, artW, 1.5)

    const rawTitle = (card.displayText || 'KARUTA').trim()
    const title = rawTitle.length > 11 ? `${rawTitle.slice(0, 10)}…` : rawTitle
    const fontSize = title.length > 8 ? 17 : title.length > 6 ? 19 : 21
    ctx.font = `700 ${fontSize}px "Noto Sans SC", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)'
    ctx.fillText(title, 130, barY + barH / 2 + 1.5, artW - 18)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)'
    ctx.fillText(title, 130, barY + barH / 2, artW - 18)
    ctx.restore()
  }
}

export function getCardTexture(
  card: Card3DInput,
  isEnemy: boolean,
  displayMode: CardDisplayMode = 'image_only',
): THREE.CanvasTexture {
  const maskKey = card.mask ? `${card.mask.type}_${card.mask.direction ?? ''}_${card.mask.ratio ?? ''}` : 'none'
  const key = `${card.id}_${isEnemy ? 'E' : 'S'}_${displayMode}_${card.coverUrl}_${maskKey}`
  const existing = cardTextureCache.get(key)
  if (existing) return existing

  const canvas = document.createElement('canvas')
  canvas.width = 260
  canvas.height = 365
  const ctx = canvas.getContext('2d')!
  paintCardBase(ctx, card, isEnemy, null, displayMode)

  const tex = new THREE.CanvasTexture(canvas)
  tex.anisotropy = 4
  cardTextureCache.set(key, tex)

  if (card.coverUrl) {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      paintCardBase(ctx, card, isEnemy, img, displayMode)
      tex.needsUpdate = true
    }
    img.src = card.coverUrl
  }

  return tex
}

export function clearCardTextureCache(): void {
  cardTextureCache.forEach(tex => tex.dispose())
  cardTextureCache.clear()
}
