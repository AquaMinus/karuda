import { useState, useEffect, useRef, type FormEvent } from 'react'
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import { AnimatePresence } from 'framer-motion'
import {
  Swords, Check, Layers, Wrench, EyeOff, Globe,
  RefreshCw, FlipHorizontal2, Dices, Play, AlertCircle, Music,
} from 'lucide-react'
import { Button, Skeleton, PageContainer, HeroHeader, Dialog, PanelSurface, Input, Stepper, Toggle, OptionCard, FadeIn } from '../components/ui'
import { useMyDecks, usePublicDecks } from '../api/queries'
import { paths } from '../routes/paths'
import { createRoomFromConfig, writeLastConfig } from '../features/play/roomCreate'
import { matchPreset, saveCustomPreset } from '../features/play/presets'
import { deckDisambiguator, duplicatedDeckNames } from '../features/play/deckLabel'
import { defaultRoomConfig, type RoomConfig } from '../features/play/roomConfig'
import type { Room } from '../api/types'

export { defaultRoomConfig }
export type { RoomConfig }

/** 新建 1v1 战场页：选牌组 + 调整传统歌牌规则配置 */
export function NewRoomPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const presetDeckId = searchParams.get('deck_id')
  const presetState = location.state as { presetConfig?: RoomConfig } | null
  const presetLabel = presetState?.presetConfig ? matchPreset(presetState.presetConfig)?.label : undefined

  const { data: myDecks = [], isLoading: loadingMyDecks } = useMyDecks()
  const { data: publicDecks = [], isLoading: loadingPublicDecks } = usePublicDecks()
  const loadingDecks = loadingMyDecks || loadingPublicDecks
  const decks = [...myDecks, ...publicDecks.filter(pd => !myDecks.some(md => md.id === pd.id))]
  const duplicatedNames = duplicatedDeckNames(decks)

  const [selectedDeckId, setSelectedDeckId] = useState<number | null>(
    presetDeckId ? parseInt(presetDeckId, 10) : null,
  )
  const [config, setConfig] = useState<RoomConfig>(
    presetState?.presetConfig ? { ...defaultRoomConfig, ...presetState.presetConfig, mode: 'duel' } : defaultRoomConfig,
  )
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [presetDialogOpen, setPresetDialogOpen] = useState(false)
  const [presetName, setPresetName] = useState('')
  const [createdRoom, setCreatedRoom] = useState<Room | null>(null)
  const [copied, setCopied] = useState(false)

  const advancedCount = [
    config.isPrivate,
    config.randomStart,
  ].filter(Boolean).length

  const handleSavePreset = () => {
    const label = presetName.trim()
    if (!label) return
    saveCustomPreset(label, config)
    setPresetDialogOpen(false)
    setPresetName('')
  }

  function update<K extends keyof RoomConfig>(key: K, value: RoomConfig[K]) {
    setConfig(prev => ({ ...prev, [key]: value }))
  }

  useEffect(() => {
    if (!selectedDeckId && decks.length > 0) {
      const preferred = decks.find(d => d.card_count >= 50) ?? decks[0]
      setSelectedDeckId(preferred.id)
    }
  }, [decks, selectedDeckId])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedDeckId) return
    setCreating(true)
    setError(null)
    try {
      const room = await createRoomFromConfig(selectedDeckId, config)
      writeLastConfig(config)
      setCreatedRoom(room)
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败，请重试')
    } finally {
      setCreating(false)
    }
  }

  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
  }, [])
  const copyCode = async () => {
    if (!createdRoom) return
    await navigator.clipboard.writeText(createdRoom.code).catch(() => null)
    setCopied(true)
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = setTimeout(() => setCopied(false), 2000)
  }

  return (
    <PageContainer size="lg">
      <HeroHeader
        icon={<Swords size={20} />}
        title="创建 1v1 决斗房"
        subtitle={presetLabel ? `基于：${presetLabel}` : '传统 50 牌 · 8-9-8 阵地 · 3D 滑屏歌牌'}
        onBack={() => navigate(-1)}
      />

      <AnimatePresence mode="wait">
        {createdRoom ? (
          <FadeIn key="success" className="bg-surface border border-border rounded-xl p-8 text-center">
            <div className="text-5xl mb-2">🏯</div>
            <p className="text-gold font-serif text-base mb-1">1v1 房间已创建</p>
            <p className="text-muted text-xs mb-4 tracking-widest">把邀请码发给对手，或在房间内添加 AI 陪练开战</p>
            <div
              className="font-serif text-6xl font-bold tracking-[0.2em] text-gold cursor-pointer mb-2 hover:scale-105 transition-transform duration-200"
              onClick={copyCode}
            >
              {createdRoom.code}
            </div>
            <p
              className={`text-success text-xs mb-1 flex items-center justify-center gap-1 transition-opacity duration-base ${
                copied ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <Check size={12} />
              复制成功
            </p>
            <p className="text-muted text-xs mb-8">点击邀请码即可复制</p>
            <Button size="lg" className="w-full font-serif" icon={<Play size={16} />} onClick={() => navigate(paths.room(createdRoom.id))}>
              进入房间
            </Button>
          </FadeIn>
        ) : (
          <FadeIn key="form">
            <form onSubmit={handleSubmit} className="flex flex-col lg:flex-row lg:items-start lg:justify-center gap-6">
              <PanelSurface variant="abyss" radius="2xl" className="p-6 flex flex-col gap-6 w-full lg:w-[560px]">
                {/* 牌组选择 */}
                <div>
                  <label className="text-gold/70 text-xs mb-3 tracking-widest font-serif flex items-center gap-1.5">
                    <Layers size={12} />
                    选择牌组 *
                  </label>
                  {loadingDecks ? (
                    <div className="py-2">
                      <Skeleton variant="row" rows={2} />
                    </div>
                  ) : decks.length === 0 ? (
                    <div className="text-muted text-sm text-center py-4">
                      还没有牌组
                      <Button variant="link" size="xs" type="button" className="ml-1" onClick={() => navigate(paths.decks())}>
                        去创建一副！
                      </Button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 max-h-scroll-lg overflow-y-auto">
                      {decks.map((deck) => (
                        <OptionCard
                          key={deck.id}
                          selected={selectedDeckId === deck.id}
                          onSelect={() => setSelectedDeckId(deck.id)}
                          layout="row"
                          icon={
                            <div className="w-8 h-8 rounded-lg flex items-center justify-center font-serif text-gold text-sm shrink-0 bg-gold/10 border border-gold/20">
                              <Music size={16} />
                            </div>
                          }
                          title={<span className="font-sans font-medium truncate block">{deck.name}</span>}
                          desc={`${deck.card_count} 张${deck.card_count >= 50 ? ' · 可铺满 8-9-8' : ''}${deckDisambiguator(deck, duplicatedNames)}`}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* 固定 1v1 模式声明 */}
                <PanelSurface variant="abyss" radius="xl" className="p-4 border border-gold/30 bg-gold/5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-gold text-xs font-serif font-bold flex items-center gap-1.5">
                        <Swords size={14} />
                        传统 1v1 竞技歌牌（3D 版）
                      </h3>
                      <p className="text-[10px] text-muted mt-1">
                        双方各占 8-9-8（25 格）阵地，默认 50 牌在场，牌组余牌作空札，支持滑动扇飞与送牌机制。
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full border border-gold/40 bg-gold/15 px-2.5 py-0.5 text-[10px] font-bold text-gold">
                      1v1 唯一模式
                    </span>
                  </div>
                </PanelSurface>

                {/* 1v1 对战参数 */}
                <PanelSurface variant="abyss" radius="xl" className="p-4">
                  <h3 className="text-gold-light/90 text-xs font-serif mb-3 flex items-center gap-1.5">
                    <Swords size={12} />
                    1v1 传统规则配置
                  </h3>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs text-white/70">在场总牌数</p>
                        <p className="text-[10px] text-muted/70">双方均分，传统标准为 50 牌（25 vs 25）</p>
                      </div>
                      <Stepper
                        value={config.duelTotalCards}
                        onDecrease={() => update('duelTotalCards', Math.max(10, config.duelTotalCards - 10))}
                        onIncrease={() => update('duelTotalCards', Math.min(50, config.duelTotalCards + 10))}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs text-white/70">每首限时</p>
                        <p className="text-[10px] text-muted/70">超时无人听出则保留原阵地</p>
                      </div>
                      <Stepper
                        value={config.duelRoundTime}
                        onDecrease={() => update('duelRoundTime', Math.max(10, config.duelRoundTime - 5))}
                        onIncrease={() => update('duelRoundTime', Math.min(60, config.duelRoundTime + 5))}
                        suffix="s"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs text-white/70">备战摆牌时间</p>
                        <p className="text-[10px] text-muted/70">开局调整 8-9-8 阵地布局(秒)</p>
                      </div>
                      <Stepper
                        value={config.duelArrangeTime}
                        onDecrease={() => update('duelArrangeTime', Math.max(10, config.duelArrangeTime - 5))}
                        onIncrease={() => update('duelArrangeTime', Math.min(120, config.duelArrangeTime + 5))}
                        suffix="s"
                        wide
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs text-white/70">最大轮次</p>
                        <p className="text-[10px] text-muted/70">0 = 无限（直至清零）</p>
                      </div>
                      <Stepper
                        value={config.duelMaxRounds}
                        onDecrease={() => update('duelMaxRounds', Math.max(0, config.duelMaxRounds - 5))}
                        onIncrease={() => update('duelMaxRounds', config.duelMaxRounds + 5)}
                        display={config.duelMaxRounds || '∞'}
                      />
                    </div>
                    <div className="pt-1">
                      <p className="text-xs text-white/70 mb-2">歌牌卡面展示方式</p>
                      <div className="grid grid-cols-2 gap-2">
                        {([
                          { key: 'image_only', label: '纯图片卡面', desc: '满幅封面图，无文字遮挡' },
                          { key: 'image_text', label: '图片 + 歌名', desc: '满幅封面 + 底部窄边毛玻璃歌名' },
                        ] as const).map(({ key, label, desc }) => (
                          <OptionCard
                            key={key}
                            selected={config.duelCardDisplay === key}
                            onSelect={() => update('duelCardDisplay', key)}
                            layout="column"
                            title={label}
                            desc={desc}
                          />
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2 pt-1">
                      <div
                        onClick={() => update('duelFlip', !config.duelFlip)}
                        className={`flex items-center gap-3 p-2.5 rounded-lg cursor-pointer transition-all ${
                          config.duelFlip ? 'bg-gold/10 border border-gold/25' : 'bg-white/5 border border-white/5'
                        }`}
                      >
                        <Toggle checked={config.duelFlip} />
                        <div>
                          <p className="text-xs font-medium text-white/80 flex items-center gap-1.5">
                            <FlipHorizontal2 size={12} />
                            敌阵牌面倒置
                          </p>
                          <p className="text-[10px] text-muted/70">真实对坐视角，对手歌牌朝向对面</p>
                        </div>
                      </div>
                      <div
                        onClick={() => update('duelRequeue', !config.duelRequeue)}
                        className={`flex items-center gap-3 p-2.5 rounded-lg cursor-pointer transition-all ${
                          config.duelRequeue ? 'bg-gold/10 border border-gold/25' : 'bg-white/5 border border-white/5'
                        }`}
                      >
                        <Toggle checked={config.duelRequeue} />
                        <div>
                          <p className="text-xs font-medium text-white/80 flex items-center gap-1.5">
                            <RefreshCw size={12} />
                            未抢曲目重入队列
                          </p>
                          <p className="text-[10px] text-muted/70">超时未抢或犯规未消的曲目稍后再读</p>
                        </div>
                      </div>
                    </div>
                  </div>
                </PanelSurface>

                {/* 模糊牌面 */}
                <div>
                  <label className="text-gold/70 text-xs mb-3 tracking-widest font-serif flex items-center gap-1.5">
                    <EyeOff size={12} />
                    模糊牌面
                  </label>
                  <div
                    onClick={() => update('maskEnabled', !config.maskEnabled)}
                    className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-all cursor-pointer ${
                      config.maskEnabled
                        ? 'bg-gold/10 border border-gold/30'
                        : 'bg-white/5 border border-white/5 hover:border-gold/20'
                    }`}
                  >
                    <Toggle checked={config.maskEnabled} size="lg" />
                    <div>
                      <span className={`text-sm ${config.maskEnabled ? 'text-white/90' : 'text-white/70'}`}>开启模糊牌面</span>
                      <p className="text-xs text-gold/70 mt-0.5">3D 卡牌封面会叠加密封遮罩</p>
                    </div>
                  </div>
                  {config.maskEnabled && (
                    <div className="grid grid-cols-3 gap-2 mt-3">
                      {([
                        { key: 'easy', label: '简单', desc: '遮1/4' },
                        { key: 'normal', label: '普通', desc: '遮1/2' },
                        { key: 'hard', label: '困难', desc: '遮3/4' },
                      ] as const).map(({ key, label, desc }) => (
                        <OptionCard
                          key={key}
                          selected={config.maskDifficulty === key}
                          onSelect={() => update('maskDifficulty', key)}
                          layout="column"
                          title={label}
                          desc={desc}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* 高级设置 */}
                <button
                  type="button"
                  onClick={() => setAdvancedOpen(v => !v)}
                  className="flex items-center justify-between w-full px-4 py-3 rounded-lg border border-white/10 bg-white/5 hover:border-gold/30 transition-all"
                >
                  <span className="text-xs font-medium text-white/70 flex items-center gap-1.5">
                    <Wrench size={12} /> 高级设置
                    {advancedCount > 0 && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-gold/15 text-gold">{advancedCount} 项已调</span>
                    )}
                  </span>
                  <span className="text-[10px] text-muted">{advancedOpen ? '收起 ▲' : '展开 ▼'}</span>
                </button>
                {advancedOpen && (
                  <>
                    <PanelSurface variant="abyss" radius="xl" className="p-4">
                      <h3 className="text-gold-light/90 text-xs font-serif mb-3 flex items-center gap-1.5">
                        <Dices size={12} />
                        随机片段
                      </h3>
                      <div
                        onClick={() => update('randomStart', !config.randomStart)}
                        className={`flex items-center gap-3 p-2.5 rounded-lg cursor-pointer transition-all ${
                          config.randomStart ? 'bg-gold/10 border border-gold/25' : 'bg-white/5 border border-white/5'
                        }`}
                      >
                        <Toggle checked={config.randomStart} />
                        <div>
                          <p className="text-xs font-medium text-white/80 flex items-center gap-1.5">
                            <Play size={12} />
                            每首歌从随机位置开始播放
                          </p>
                          <p className="text-[10px] text-muted/70">不从头播，考验快速听辨能力</p>
                        </div>
                      </div>
                      {config.randomStart && (
                        <div className="mt-3 flex items-center gap-2">
                          <span className="text-muted text-xs">最大起始位置</span>
                          <Stepper
                            value={config.randomStartMax}
                            onDecrease={() => update('randomStartMax', Math.max(10, config.randomStartMax - 10))}
                            onIncrease={() => update('randomStartMax', Math.min(80, config.randomStartMax + 10))}
                            editable={{ min: 10, max: 80, onEdit: v => update('randomStartMax', v) }}
                          />
                          <span className="text-white/70 text-xs">%</span>
                        </div>
                      )}
                    </PanelSurface>

                    <div
                      onClick={() => update('isPrivate', !config.isPrivate)}
                      className={`flex items-center gap-3 p-3 rounded-lg cursor-pointer transition-all duration-200 ${
                        config.isPrivate ? 'border border-gold/30 bg-gold/5' : 'border border-white/10 bg-white/5 hover:border-white/20'
                      }`}
                    >
                      <Toggle checked={config.isPrivate} size="lg" />
                      <div>
                        <p className={`text-sm font-medium flex items-center gap-1.5 ${config.isPrivate ? 'text-gold/90' : 'text-white/70'}`}>
                          {config.isPrivate ? <EyeOff size={12} /> : <Globe size={12} />}
                          {config.isPrivate ? '私密房间' : '公开房间'}
                        </p>
                        <p className="text-[10px] text-muted/70">
                          {config.isPrivate ? '不在大厅展示，凭邀请码进入' : '展示在首页活跃战场列表'}
                        </p>
                      </div>
                    </div>
                  </>
                )}
              </PanelSurface>

              {/* 右栏配置摘要 */}
              <aside className="w-full lg:w-[320px] lg:shrink-0 lg:sticky lg:top-[calc(var(--header-h)_+_1rem)]">
                <PanelSurface variant="ink" radius="2xl" title="配置摘要">
                  <div className="p-5 flex flex-col gap-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-muted/70 flex items-center gap-1.5 shrink-0">
                        <Layers size={12} />
                        牌组
                      </span>
                      <span className="text-sm text-white/80 truncate">
                        {decks.find((d) => d.id === selectedDeckId)?.name ?? '未选择'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      {[
                        '传统1v1',
                        `${config.duelTotalCards}牌(8-9-8)`,
                        `${config.duelRoundTime}s/首`,
                        config.duelFlip ? '对方倒置' : null,
                        config.maskEnabled ? `模糊·${config.maskDifficulty === 'easy' ? '简单' : config.maskDifficulty === 'hard' ? '困难' : '普通'}` : null,
                        config.isPrivate ? '私密' : null,
                      ].filter(Boolean).map(tag => (
                        <span key={tag} className="text-xs px-2.5 py-1 rounded-full bg-gold/10 border border-gold/20 text-gold/90">{tag}</span>
                      ))}
                    </div>

                    <Button variant="link" size="xs" type="button" className="self-center" onClick={() => setPresetDialogOpen(true)}>
                      ⭐ 把当前配置保存为我的预设
                    </Button>

                    {error && (
                      <p className="text-crimson text-sm bg-crimson/10 border border-crimson/30 rounded-lg px-3 py-2.5 flex items-center justify-center gap-1.5">
                        <AlertCircle size={16} className="shrink-0" />
                        {error}
                      </p>
                    )}

                    <Button
                      type="submit"
                      size="lg"
                      loading={creating}
                      disabled={!selectedDeckId}
                      icon={<Swords size={16} />}
                      className="w-full font-serif"
                    >
                      创建 1v1 房间
                    </Button>
                  </div>
                </PanelSurface>
              </aside>
            </form>
          </FadeIn>
        )}
      </AnimatePresence>

      <Dialog
        open={presetDialogOpen}
        title="保存为我的预设"
        onClose={() => setPresetDialogOpen(false)}
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPresetDialogOpen(false)}>取消</Button>
            <Button size="sm" disabled={!presetName.trim()} onClick={handleSavePreset}>保存</Button>
          </>
        }
      >
        <Input
          value={presetName}
          onChange={e => setPresetName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') handleSavePreset() }}
          maxLength={20}
          placeholder="给这组配置起个名字（20 字内）"
          autoFocus
        />
        <p className="text-[10px] text-muted/70 mt-2">保存后可在「快速开局」弹层一键使用</p>
      </Dialog>
    </PageContainer>
  )
}
