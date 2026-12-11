package ws

import "karuta/backend/model"

// PlayItem 表示单首待播放音频项。
type PlayItem struct {
	Index       int
	CardID      int64
	AudioPath   string
	HintText    string
	CardAudioID int64
	DurationSec float64
}

// expandToDuelPlayItems 为 1v1 传统歌牌每张牌抽取一首音频构建独立放歌项。
func expandToDuelPlayItems(cards []*model.Card) []*PlayItem {
	items := make([]*PlayItem, 0, len(cards))
	for _, card := range cards {
		if len(card.Audios) > 0 {
			a := card.Audios[0]
			items = append(items, &PlayItem{
				CardID:      card.ID,
				AudioPath:   a.AudioPath,
				HintText:    a.HintText,
				CardAudioID: a.ID,
				DurationSec: a.DurationSec,
			})
		} else if card.AudioPath != "" {
			items = append(items, &PlayItem{
				CardID:    card.ID,
				AudioPath: card.AudioPath,
				HintText:  card.HintText,
			})
		}
	}
	return items
}

func safeSend(client *Client, data []byte) {
	if client == nil || client.send == nil {
		return
	}
	defer func() {
		_ = recover()
	}()
	select {
	case client.send <- data:
	default:
	}
}
