import type { CardDisplayMode } from '../../api/types'

/**
 * 1v1 传统 3D 歌牌建房配置模型
 */
export interface RoomConfig {
  /** 游戏模式：固定为 1v1 决斗模式（duel） */
  mode: 'duel'
  /** 是否开启模糊牌面 */
  maskEnabled: boolean
  /** 模糊难度（遮罩比例档位） */
  maskDifficulty: 'easy' | 'normal' | 'hard'
  /** 每首歌从随机位置开始播放 */
  randomStart: boolean
  /** 随机起始位置上限（百分比） */
  randomStartMax: number
  /** 对阵：总牌数（传统 50 牌：每人 25 张铺满 8-9-8 阵地） */
  duelTotalCards: number
  /** 对阵：对方区牌面倒置 */
  duelFlip: boolean
  /** 对阵：超时未抢的歌重入队 */
  duelRequeue: boolean
  /** 对阵：最大轮次（0 = 无限） */
  duelMaxRounds: number
  /** 对阵：每首限时（秒） */
  duelRoundTime: number
  /** 对阵：备战排阵时间（秒） */
  duelArrangeTime: number
  /** 歌牌卡面显示：纯图片（默认） / 图片+底部窄边毛玻璃歌名 */
  duelCardDisplay: CardDisplayMode
  /** 私密房（列表隐藏，凭码可进） */
  isPrivate: boolean
}

/** 默认建房配置：传统 1v1 50 牌（25 vs 25 · 8-9-8 阵地） */
export const defaultRoomConfig: RoomConfig = {
  mode: 'duel',
  maskEnabled: false,
  maskDifficulty: 'normal',
  randomStart: false,
  randomStartMax: 50,
  duelTotalCards: 50,
  duelFlip: true,
  duelRequeue: true,
  duelMaxRounds: 0,
  duelRoundTime: 15,
  duelArrangeTime: 15,
  duelCardDisplay: 'image_only',
  isPrivate: false,
}
