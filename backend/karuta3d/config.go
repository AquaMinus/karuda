package karuta3d

import (
	"math/rand"
	"time"

	"karuta/backend/model"
	"karuta/backend/storage"
)

// 物理桌面与 3×16 网格几何常量（1 unit = 1 cm，与前端 Three.js 严格 1:1 对齐）。
const (
	ArenaW             = 87.0
	ArenaH             = 52.0
	CardW              = 5.2
	CardH              = 7.3
	CardT              = 0.15
	CenterBufferHalf   = 1.5
	GridRows           = 3
	GridCols           = 16
	TotalSlotsPerSide  = GridRows * GridCols // 48
	RVisual            = 4.0
	RJudge             = 3.2
	MaxSwipeDistanceCm = 32.0
	SwipeCooldownMs    = 350
	DefaultTrackSec    = 12.0
)

// TimingConfig 控制五拍节奏与观察窗时长（便于单测注入快速时钟）。
type TimingConfig struct {
	CountdownSec    int
	CountdownStep   time.Duration
	TrackTimeout    time.Duration
	HitWindow       time.Duration
	FoulWindow      time.Duration
	BothLockedCap   time.Duration
	VerdictReveal     time.Duration
	SendPickTimeout   time.Duration
	SendFlight        time.Duration
	PostAdjustTimeout time.Duration
	NextPrep          time.Duration
	BotReadyDelay     time.Duration
}

// NormalizeCardDisplayMode 规范化卡面显示模式（默认 image_only 纯图）。
func NormalizeCardDisplayMode(mode string) string {
	if mode == "image_text" {
		return "image_text"
	}
	return "image_only"
}

// DefaultTimingConfig 返回生产默认节拍配置。
func DefaultTimingConfig(roundTimeSec int) TimingConfig {
	trackTimeout := time.Duration(DefaultTrackSec) * time.Second
	if roundTimeSec > 0 {
		trackTimeout = time.Duration(roundTimeSec) * time.Second
	}
	return TimingConfig{
		CountdownSec:    5,
		CountdownStep:   time.Second,
		TrackTimeout:    trackTimeout,
		HitWindow:       900 * time.Millisecond,
		FoulWindow:      2200 * time.Millisecond,
		BothLockedCap:   350 * time.Millisecond,
		VerdictReveal:     1000 * time.Millisecond,
		SendPickTimeout:   6000 * time.Millisecond,
		SendFlight:        800 * time.Millisecond,
		PostAdjustTimeout: 30 * time.Second,
		NextPrep:          600 * time.Millisecond,
		BotReadyDelay:     350 * time.Millisecond,
	}
}

// Default25Slots 经典 25 张以自己视角为基准的默认两翼布局（前 6、中 8、后 11）。
var Default25Slots = []int{
	0, 1, 2, 13, 14, 15,
	16, 17, 18, 19, 28, 29, 30, 31,
	32, 33, 34, 35, 36, 37, 43, 44, 45, 46, 47,
}

// Default12Slots 速战 12 张两翼布局。
var Default12Slots = []int{
	0, 1, 14, 15,
	16, 17, 30, 31,
	32, 33, 46, 47,
}

var preferredFreeSlotOrder = []int{23, 24, 22, 25, 7, 8, 39, 40}

// DefaultDeckSizeFromRoom 根据房间配置推导单边开局发牌数（25 经典 / 12 速战）。
func DefaultDeckSizeFromRoom(roomTotalCards int) int {
	if roomTotalCards == 12 || roomTotalCards == 24 {
		return 12
	}
	return 25
}

// DefaultSlotsForSize 返回指定牌数（25 / 12）的默认槽位序列。
func DefaultSlotsForSize(deckSize int) []int {
	if deckSize == 12 {
		return Default12Slots
	}
	return Default25Slots
}

// MirrorSlot 将己方视角槽位按 180° 对称映射为敌方槽位（row 不变，col -> 15 - col）。
func MirrorSlot(slotIndex int) int {
	row := slotIndex / GridCols
	col := slotIndex % GridCols
	if row < 0 || row >= GridRows || col < 0 || col >= GridCols {
		return 0
	}
	return row*GridCols + (GridCols - 1 - col)
}

// FindFreeSlot 查找单方 48 格内的可用槽位，若全满返回 -1。
func FindFreeSlot(usedSlots map[int]bool) int {
	for _, s := range preferredFreeSlotOrder {
		if !usedSlots[s] {
			return s
		}
	}
	for s := 0; s < TotalSlotsPerSide; s++ {
		if !usedSlots[s] {
			return s
		}
	}
	return -1
}

// BuildUsedSlotSet 汇总当前玩家已占用的槽位集合。
func BuildUsedSlotSet(cardSlots map[int64]int) map[int]bool {
	used := make(map[int]bool, len(cardSlots))
	for _, slot := range cardSlots {
		if slot >= 0 && slot < TotalSlotsPerSide {
			used[slot] = true
		}
	}
	return used
}

// SlotCenterXZ 计算己方视角槽位的标准物理坐标（cm，与前端严格一致）。
func SlotCenterXZ(slotIndex int, isEnemy bool) (float64, float64) {
	colStep := ArenaW / float64(GridCols)
	rowZ := [GridRows]float64{5.15, 13.45, 21.75}
	row := slotIndex / GridCols
	col := slotIndex % GridCols
	if row < 0 || row >= GridRows {
		row = 0
	}
	if col < 0 || col >= GridCols {
		col = 0
	}
	if isEnemy {
		col = (GridCols - 1) - col
		return -ArenaW/2 + (float64(col)+0.5)*colStep, -rowZ[row]
	}
	return -ArenaW/2 + (float64(col)+0.5)*colStep, rowZ[row]
}

func expandAudioItems(cards []*model.Card, room *model.Room) []*AudioItem {
	items := make([]*AudioItem, 0, len(cards))
	for i, c := range cards {
		var path string
		var audioID int64
		var dur float64
		if len(c.Audios) > 0 {
			path = c.Audios[0].AudioPath
			audioID = c.Audios[0].ID
			dur = c.Audios[0].DurationSec
		} else if c.AudioPath != "" {
			path = c.AudioPath
		}
		if path == "" {
			continue
		}
		var startRatio float64
		if room != nil && room.RandomStart {
			maxPct := room.RandomStartMax
			if maxPct <= 0 || maxPct > 80 {
				maxPct = 50
			}
			rng := rand.New(rand.NewSource(room.MaskSeed ^ audioID ^ int64(i+1)))
			startRatio = float64(rng.Intn(maxPct)) / 100.0
		}
		items = append(items, &AudioItem{
			CardID:      c.ID,
			CardAudioID: audioID,
			AudioURL:    storage.FileURL(path, "audio"),
			Title:       c.DisplayText,
			SourceWork:  c.Series,
			DurationSec: dur,
			StartRatio:  startRatio,
		})
	}
	return items
}

// buildBalancedQueue 将场上牌与空札交错排列，避免连续 3 首及以上空札。
func buildBalancedQueue(boardItems, karafudaItems []*AudioItem) []*AudioItem {
	boards := append([]*AudioItem(nil), boardItems...)
	karas := append([]*AudioItem(nil), karafudaItems...)
	rand.Shuffle(len(boards), func(i, j int) { boards[i], boards[j] = boards[j], boards[i] })
	rand.Shuffle(len(karas), func(i, j int) { karas[i], karas[j] = karas[j], karas[i] })

	if len(boards) == 0 {
		return karas
	}
	buckets := make([][]*AudioItem, len(boards)+1)
	order := rand.Perm(len(buckets))
	for _, k := range karas {
		placed := false
		start := rand.Intn(len(buckets))
		for offset := 0; offset < len(buckets); offset++ {
			idx := order[(start+offset)%len(buckets)]
			if len(buckets[idx]) < 2 {
				buckets[idx] = append(buckets[idx], k)
				placed = true
				break
			}
		}
		if !placed {
			idx := rand.Intn(len(buckets))
			buckets[idx] = append(buckets[idx], k)
		}
	}
	all := make([]*AudioItem, 0, len(boards)+len(karas))
	for i, b := range boards {
		all = append(all, buckets[i]...)
		all = append(all, b)
	}
	all = append(all, buckets[len(boards)]...)
	return all
}

// Broadcaster 解耦引擎核心与底层 WebSocket / 数据库持久化实现。
type Broadcaster interface {
	Broadcast(v any)
	SendToUser(userID int64, v any)
	OnMatchEnded(winnerID int64, p1Grabbed, p2Grabbed []int64, firstBlood map[int64]bool)
}

// SessionConfig 构造 karuta3d.Session 的全部只读依赖与玩家席位配置。
type SessionConfig struct {
	Room          *model.Room
	Cards         []*model.Card
	Player1ID     int64
	Player1Name   string
	Player2ID     int64
	Player2Name   string
	BotUserID     int64
	BotDifficulty string
	Timings       *TimingConfig
	Broadcaster   Broadcaster
}

