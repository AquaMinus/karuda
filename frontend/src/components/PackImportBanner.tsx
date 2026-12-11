import { PanelSurface, ProgressBar } from './ui'
import type { PackProgress } from '../utils/cardPack'

interface PackImportBannerProps {
  progress: PackProgress | null
  fileSizeBytes?: number
}

/** 牌组/牌库 zip 导入实时进度条（共用组件，消除 DecksPage / CardLibraryPage 重复实现） */
export function PackImportBanner({ progress, fileSizeBytes = 0 }: PackImportBannerProps) {
  if (!progress) return null

  const sizeMb = fileSizeBytes > 0 ? Math.round(fileSizeBytes / (1024 * 1024)) : 0
  const pct =
    progress.stage === 'parsing'
      ? 12
      : progress.stage === 'linking'
        ? 98
        : Math.round((progress.done / Math.max(1, progress.total)) * 100)

  const label =
    progress.stage === 'parsing'
      ? `正在解压解析压缩包${sizeMb > 0 ? `（${sizeMb} MB）` : ''}，大文件请稍候…`
      : progress.stage === 'linking'
        ? `正在将歌牌关联至牌组（${progress.done} / ${progress.total}）…`
        : `正在导入歌牌 ${progress.done} / ${progress.total}`

  return (
    <PanelSurface variant="ink" radius="xl" className="mb-4 p-3.5 border border-gold/25">
      <div className="flex items-center justify-between gap-3 mb-2">
        <span className="text-caption font-medium text-gold-light">{label}</span>
        <span className="text-tiny tabular-nums text-muted">
          {progress.stage === 'uploading' ? `${pct}%` : ''}
          {progress.failed > 0 ? ` · 失败 ${progress.failed}` : ''}
        </span>
      </div>
      <ProgressBar value={pct} tone={progress.failed > 0 ? 'warning' : 'gold'} shimmer />
    </PanelSurface>
  )
}
