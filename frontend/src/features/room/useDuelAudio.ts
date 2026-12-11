import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

/**
 * 1v1 3D 歌牌音频引擎：
 * - Web Audio 解码播放真实牌组曲目（支持倒计时前 3 首静默预加载、35% 平滑闪避 ducking、AnalyserNode 实时频谱）
 * - 完整合成音效：风声 whoosh、塌塌米拍牌 slap、哨声 whistle、命中 chime、犯规 foul、归位 snap、倒计时 tick
 */
export function useDuelAudio() {
  const ctxRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const dataArrayRef = useRef<Uint8Array<ArrayBuffer> | null>(null)
  const musicGainRef = useRef<GainNode | null>(null)
  const activeSourceRef = useRef<AudioBufferSourceNode | null>(null)
  const bufferCacheRef = useRef<Map<string, Promise<AudioBuffer>>>(new Map())
  const playTokenRef = useRef(0)
  const isPlayingRef = useRef(false)
  const mutedRef = useRef(false)

  const [muted, setMutedState] = useState(false)

  const ensureCtx = useCallback((): AudioContext | null => {
    try {
      if (!ctxRef.current) {
        const legacyWin = window as unknown as { webkitAudioContext?: typeof AudioContext }
        const Ctor = window.AudioContext || legacyWin.webkitAudioContext
        if (!Ctor) return null
        const ctx = new Ctor()
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 64
        const gain = ctx.createGain()
        gain.gain.value = mutedRef.current ? 0 : 0.85
        gain.connect(analyser)
        analyser.connect(ctx.destination)
        ctxRef.current = ctx
        analyserRef.current = analyser
        musicGainRef.current = gain
        dataArrayRef.current = new Uint8Array(analyser.frequencyBinCount)
      }
      if (ctxRef.current.state === 'suspended') {
        void ctxRef.current.resume().catch(() => null)
      }
      return ctxRef.current
    } catch {
      return null
    }
  }, [])

  const loadDecodedBuffer = useCallback((url: string, ctx: AudioContext): Promise<AudioBuffer> => {
    const cached = bufferCacheRef.current.get(url)
    if (cached) return cached
    const p = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`audio HTTP ${res.status}`)
        return res.arrayBuffer()
      })
      .then(buf => ctx.decodeAudioData(buf))
      .catch((err) => {
        bufferCacheRef.current.delete(url)
        throw err
      })
    bufferCacheRef.current.set(url, p)
    return p
  }, [])

  /** 倒计时期间静默预加载前几首曲目音频 */
  const preloadTracks = useCallback((tracks: Array<{ audio_url: string }>) => {
    if (!Array.isArray(tracks) || tracks.length === 0) return
    const ctx = ensureCtx()
    tracks.slice(0, 3).forEach((t) => {
      if (!t.audio_url) return
      if (ctx) {
        void loadDecodedBuffer(t.audio_url, ctx).catch(() => null)
      } else {
        void fetch(t.audio_url).catch(() => null)
      }
    })
  }, [ensureCtx, loadDecodedBuffer])

  const stopTrack = useCallback(() => {
    playTokenRef.current++
    isPlayingRef.current = false
    if (activeSourceRef.current) {
      try {
        activeSourceRef.current.stop()
        activeSourceRef.current.disconnect()
      } catch { /* ignore */ }
      activeSourceRef.current = null
    }
  }, [])

  /** 裁判吹哨后将背景旋律平滑闪避压低至 35%（而非生硬切断） */
  const duckMusic = useCallback((level = 0.35) => {
    const ctx = ctxRef.current
    const gain = musicGainRef.current
    if (!ctx || !gain || mutedRef.current) return
    const now = ctx.currentTime
    gain.gain.cancelScheduledValues(now)
    gain.gain.setValueAtTime(gain.gain.value, now)
    gain.gain.linearRampToValueAtTime(0.85 * Math.max(0, Math.min(1, level)), now + 0.25)
  }, [])

  const playTrack = useCallback((audioUrl: string, startRatio = 0, durationLimitSec?: number) => {
    stopTrack()
    if (!audioUrl) return
    const ctx = ensureCtx()
    if (!ctx || !musicGainRef.current) return

    const token = ++playTokenRef.current
    isPlayingRef.current = true
    const gain = musicGainRef.current
    gain.gain.cancelScheduledValues(ctx.currentTime)
    gain.gain.setValueAtTime(mutedRef.current ? 0 : 0.85, ctx.currentTime)

    void loadDecodedBuffer(audioUrl, ctx)
      .then((decoded) => {
        if (playTokenRef.current !== token || !ctxRef.current || !musicGainRef.current) return
        const src = ctxRef.current.createBufferSource()
        src.buffer = decoded
        src.loop = decoded.duration < 8
        const offset = Math.max(0, Math.min(decoded.duration * 0.85, decoded.duration * startRatio))
        src.connect(musicGainRef.current)
        if (durationLimitSec && durationLimitSec > 0) {
          src.start(0, offset, durationLimitSec)
        } else {
          src.start(0, offset)
        }
        activeSourceRef.current = src
      })
      .catch(() => {
        if (playTokenRef.current === token) {
          isPlayingRef.current = false
        }
      })
  }, [ensureCtx, loadDecodedBuffer, stopTrack])

  /** 布阵期点击卡面短试听（仅 2.2 秒） */
  const playAudition = useCallback((audioUrl: string) => {
    playTrack(audioUrl, 0, 2.2)
  }, [playTrack])

  const setPaused = useCallback((paused: boolean) => {
    const ctx = ctxRef.current
    if (!ctx) return
    if (paused && ctx.state === 'running') void ctx.suspend().catch(() => null)
    else if (!paused && ctx.state === 'suspended') void ctx.resume().catch(() => null)
  }, [])

  const toggleMute = useCallback((): boolean => {
    const next = !mutedRef.current
    mutedRef.current = next
    setMutedState(next)
    if (musicGainRef.current && ctxRef.current) {
      musicGainRef.current.gain.setValueAtTime(next ? 0 : 0.85, ctxRef.current.currentTime)
    }
    return next
  }, [])

  const playWhoosh = useCallback(() => {
    if (mutedRef.current) return
    const ctx = ensureCtx()
    if (!ctx) return
    const now = ctx.currentTime
    const bufSize = Math.floor(ctx.sampleRate * 0.12)
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate)
    const data = buf.getChannelData(0)
    for (let i = 0; i < bufSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((i / bufSize) * Math.PI)
    }
    const src = ctx.createBufferSource()
    src.buffer = buf
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(520, now)
    filter.frequency.exponentialRampToValueAtTime(1400, now + 0.11)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.18, now)
    gain.gain.exponentialRampToValueAtTime(0.005, now + 0.12)
    src.connect(filter)
    filter.connect(gain)
    gain.connect(ctx.destination)
    src.start(now)
  }, [ensureCtx])

  const playSlap = useCallback(() => {
    if (mutedRef.current) return
    const ctx = ensureCtx()
    if (!ctx) return
    const now = ctx.currentTime
    const bufSize = Math.floor(ctx.sampleRate * 0.13)
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate)
    const data = buf.getChannelData(0)
    for (let i = 0; i < bufSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.22))
    }
    const noise = ctx.createBufferSource()
    noise.buffer = buf
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(1550, now)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.45, now)
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.13)
    noise.connect(filter)
    filter.connect(gain)
    gain.connect(ctx.destination)
    noise.start(now)

    const osc = ctx.createOscillator()
    const oGain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(180, now)
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.11)
    oGain.gain.setValueAtTime(0.32, now)
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12)
    osc.connect(oGain)
    oGain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.12)
  }, [ensureCtx])

  const playWhistle = useCallback(() => {
    if (mutedRef.current) return
    const ctx = ensureCtx()
    if (!ctx) return
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(2450, now)
    osc.frequency.setValueAtTime(2720, now + 0.06)
    g.gain.setValueAtTime(0.001, now)
    g.gain.exponentialRampToValueAtTime(0.09, now + 0.02)
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18)
    osc.connect(g)
    g.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.19)
  }, [ensureCtx])

  const playChime = useCallback(() => {
    if (mutedRef.current) return
    const ctx = ensureCtx()
    if (!ctx) return
    const now = ctx.currentTime
    ;[523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now + idx * 0.05)
      gain.gain.setValueAtTime(0.001, now + idx * 0.05)
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.05 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.05 + 0.32)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + idx * 0.05)
      osc.stop(now + idx * 0.05 + 0.34)
    })
  }, [ensureCtx])

  const playFoul = useCallback(() => {
    if (mutedRef.current) return
    const ctx = ensureCtx()
    if (!ctx) return
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sawtooth'
    osc.frequency.setValueAtTime(160, now)
    osc.frequency.linearRampToValueAtTime(95, now + 0.28)
    gain.gain.setValueAtTime(0.2, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.31)
  }, [ensureCtx])

  const playSnap = useCallback(() => {
    if (mutedRef.current) return
    const ctx = ensureCtx()
    if (!ctx) return
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(640, now)
    osc.frequency.exponentialRampToValueAtTime(1040, now + 0.06)
    gain.gain.setValueAtTime(0.09, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.08)
  }, [ensureCtx])

  const playTick = useCallback((high = false) => {
    if (mutedRef.current) return
    const ctx = ensureCtx()
    if (!ctx) return
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(high ? 880 : 520, now)
    gain.gain.setValueAtTime(0.12, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.13)
  }, [ensureCtx])

  const drawWaveform = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas) return
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d) return
    ctx2d.clearRect(0, 0, canvas.width, canvas.height)
    const bars = 28
    const barW = canvas.width / bars
    const analyser = analyserRef.current
    const data = dataArrayRef.current
    if (analyser && data && isPlayingRef.current && !mutedRef.current) {
      analyser.getByteFrequencyData(data)
    }
    const now = performance.now()
    const styles = getComputedStyle(document.documentElement)
    const infoRgb = styles.getPropertyValue('--color-info').trim() || '255 255 255'
    const goldRgb = styles.getPropertyValue('--color-gold').trim() || '255 255 255'
    for (let i = 0; i < bars; i++) {
      let val = 0.14
      if (isPlayingRef.current) {
        val = data && !mutedRef.current && data[i % data.length] > 0
          ? Math.max(0.16, data[i % data.length] / 255)
          : 0.24 + Math.abs(Math.sin(now * 0.008 + i * 0.55)) * 0.65
      }
      const h = val * (canvas.height - 6)
      ctx2d.fillStyle = `rgb(${i % 2 === 0 ? infoRgb : goldRgb})`
      ctx2d.fillRect(i * barW + 2, (canvas.height - h) / 2, barW - 4, h)
    }
  }, [])

  useEffect(() => () => {
    stopTrack()
    if (ctxRef.current) {
      void ctxRef.current.close().catch(() => null)
      ctxRef.current = null
    }
  }, [stopTrack])

  return useMemo(() => ({
    muted,
    ensureCtx,
    preloadTracks,
    playTrack,
    playAudition,
    stopTrack,
    duckMusic,
    setPaused,
    toggleMute,
    playWhoosh,
    playSlap,
    playWhistle,
    playChime,
    playFoul,
    playSnap,
    playTick,
    drawWaveform,
  }), [muted, ensureCtx, preloadTracks, playTrack, playAudition, stopTrack, duckMusic, setPaused, toggleMute, playWhoosh, playSlap, playWhistle, playChime, playFoul, playSnap, playTick, drawWaveform])
}
