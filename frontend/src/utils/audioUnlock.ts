let sharedUnlockCtx: AudioContext | null = null

/**
 * 在真实点击 / 触摸手势回调中解锁移动端浏览器 Web AudioContext，
 * 确保后续倒计时与无剧透放歌不会被自动播放策略拦截。
 */
export function unlockAudioOnGesture(existingCtx?: AudioContext | null): void {
  try {
    if (existingCtx) {
      if (existingCtx.state === 'suspended') {
        void existingCtx.resume().catch(() => null)
      }
      return
    }
    const legacyWin = window as unknown as { webkitAudioContext?: typeof AudioContext }
    const AudioCtor = window.AudioContext || legacyWin.webkitAudioContext
    if (!AudioCtor) return
    if (!sharedUnlockCtx) {
      sharedUnlockCtx = new AudioCtor()
    }
    if (sharedUnlockCtx.state === 'suspended') {
      void sharedUnlockCtx.resume().catch(() => null)
    }
    const osc = sharedUnlockCtx.createOscillator()
    const gain = sharedUnlockCtx.createGain()
    gain.gain.value = 0.001
    osc.connect(gain)
    gain.connect(sharedUnlockCtx.destination)
    osc.start(0)
    osc.stop(sharedUnlockCtx.currentTime + 0.02)
  } catch { /* 静默降级（测试环境/无音频设备） */ }
}
