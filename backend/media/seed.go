package media

import (
	"bytes"
	"context"
	"encoding/binary"
	"image"
	"image/color"
	"image/png"
	"log"
	"math"

	"karuta/backend/model"
	"karuta/backend/store"
)

// BotUsername 为内置 AI 陪练账号名称。
const BotUsername = "AI·绫波千早"

type starterTrack struct {
	Title string
	Anime string
	Tags  string
	Hint  string
	Color color.RGBA
	Freq  float64
}

// 100 首动漫曲目（覆盖 ref/3d_demo.html 64 首 + 36 首经典动画曲目），用于构建 50 牌在场 + 50 张空札的传统歌牌示范牌组。
var traditionalStarterTracks = []starterTrack{
	{Title: "红莲华", Anime: "鬼灭之刃", Tags: "OP,热血", Hint: "LiSA · 鬼灭之刃 OP1", Color: color.RGBA{220, 38, 38, 255}, Freq: 330.0},
	{Title: "残酷天使", Anime: "EVA", Tags: "经典,OP", Hint: "高桥洋子 · EVA OP", Color: color.RGBA{124, 58, 237, 255}, Freq: 349.2},
	{Title: "青鸟", Anime: "火影忍者", Tags: "OP,燃曲", Hint: "生物股长 · 疾风传 OP3", Color: color.RGBA{2, 132, 199, 255}, Freq: 392.0},
	{Title: "打上花火", Anime: "烟花", Tags: "抒情,TM", Hint: "DAOKO×米津玄师", Color: color.RGBA{79, 70, 229, 255}, Freq: 523.3},
	{Title: "光るなら", Anime: "四月是你的谎言", Tags: "OP,青春", Hint: "Goose house · 四谎 OP1", Color: color.RGBA{236, 72, 153, 255}, Freq: 440.0},
	{Title: "Unravel", Anime: "东京喰种", Tags: "OP,神曲", Hint: "TK from 凛冽时雨", Color: color.RGBA{153, 27, 27, 255}, Freq: 466.2},
	{Title: "Secret Base", Anime: "未闻花名", Tags: "ED,催泪", Hint: "你给我的所有", Color: color.RGBA{56, 189, 248, 255}, Freq: 329.6},
	{Title: "Butter-Fly", Anime: "数码宝贝", Tags: "OP,童年", Hint: "和田光司", Color: color.RGBA{245, 158, 11, 255}, Freq: 392.0},
	{Title: "恋爱循环", Anime: "化物语", Tags: "萌系,OP", Hint: "花泽香菜 · 千石抚子", Color: color.RGBA{244, 114, 182, 255}, Freq: 523.3},
	{Title: "白金迪斯科", Anime: "伪物语", Tags: "OP,洗脑", Hint: "井口裕香 · 阿良良木月火", Color: color.RGBA{232, 121, 249, 255}, Freq: 440.0},
	{Title: "Only My Railgun", Anime: "超电磁炮", Tags: "电音,OP", Hint: "fripSide · 超炮 OP1", Color: color.RGBA{249, 115, 22, 255}, Freq: 493.9},
	{Title: "God Knows", Anime: "凉宫春日", Tags: "插曲,燃曲", Hint: "平野绫 · 凉宫春日的忧郁", Color: color.RGBA{234, 179, 8, 255}, Freq: 329.6},
	{Title: "前前前世", Anime: "你的名字", Tags: "剧场版,OP", Hint: "RADWIMPS", Color: color.RGBA{37, 99, 235, 255}, Freq: 440.0},
	{Title: "Lemon", Anime: "日系金曲", Tags: "抒情", Hint: "米津玄师", Color: color.RGBA{250, 204, 21, 255}, Freq: 329.6},
	{Title: "アイドル", Anime: "我推的孩子", Tags: "OP,YOASOBI", Hint: "YOASOBI · IDOL", Color: color.RGBA{217, 70, 239, 255}, Freq: 554.4},
	{Title: "千本樱", Anime: "Vocaloid", Tags: "V家,经典", Hint: "初音未来", Color: color.RGBA{251, 113, 133, 255}, Freq: 293.7},
	{Title: "鸟之诗", Anime: "AIR", Tags: "OP,Key社", Hint: "Lia · 国歌", Color: color.RGBA{14, 165, 233, 255}, Freq: 523.3},
	{Title: "群青", Anime: "蓝色时期", Tags: "流行,YOASOBI", Hint: "YOASOBI", Color: color.RGBA{59, 130, 246, 255}, Freq: 392.0},
	{Title: "回回奇谭", Anime: "咒术回战", Tags: "OP,燃曲", Hint: "Eve · 咒术 OP1", Color: color.RGBA{15, 118, 110, 255}, Freq: 311.1},
	{Title: "怪物", Anime: "动物狂想曲", Tags: "OP,YOASOBI", Hint: "BEASTARS S2 OP", Color: color.RGBA{190, 18, 60, 255}, Freq: 370.0},
	{Title: "红莲的弓矢", Anime: "进击的巨人", Tags: "OP,燃曲", Hint: "Linked Horizon", Color: color.RGBA{185, 28, 28, 255}, Freq: 293.7},
	{Title: "Crossing Field", Anime: "刀剑神域", Tags: "OP,热血", Hint: "LiSA · SAO OP1", Color: color.RGBA{29, 78, 216, 255}, Freq: 440.0},
	{Title: "Peace Sign", Anime: "我的英雄学院", Tags: "OP,燃曲", Hint: "米津玄师", Color: color.RGBA{22, 163, 74, 255}, Freq: 392.0},
	{Title: "勇者", Anime: "葬送的芙莉莲", Tags: "OP,YOASOBI", Hint: "YOASOBI · OP1", Color: color.RGBA{99, 102, 241, 255}, Freq: 493.9},
	{Title: "青春情结", Anime: "孤独摇滚", Tags: "OP,摇滚", Hint: "纽带乐队", Color: color.RGBA{236, 72, 153, 255}, Freq: 329.6},
	{Title: "KICK BACK", Anime: "电锯人", Tags: "OP,摇滚", Hint: "米津玄师", Color: color.RGBA{234, 88, 12, 255}, Freq: 277.2},
	{Title: "新时代", Anime: "海贼王 RED", Tags: "剧场版,Ado", Hint: "Ado · 新时代", Color: color.RGBA{225, 29, 72, 255}, Freq: 523.3},
	{Title: "直到世界尽头", Anime: "灌篮高手", Tags: "ED,经典", Hint: "WANDS", Color: color.RGBA{239, 68, 68, 255}, Freq: 349.2},
	{Title: "微笑的爆弹", Anime: "幽游白书", Tags: "OP,经典", Hint: "马渡松子", Color: color.RGBA{16, 185, 129, 255}, Freq: 392.0},
	{Title: "Catch You", Anime: "魔卡少女樱", Tags: "OP,童年", Hint: "GUMI · Catch You Catch Me", Color: color.RGBA{244, 63, 94, 255}, Freq: 523.3},
	{Title: "团子大家族", Anime: "CLANNAD", Tags: "ED,治愈", Hint: "茶太", Color: color.RGBA{245, 158, 11, 255}, Freq: 392.0},
	{Title: "My Soul", Anime: "Angel Beats!", Tags: "OP,Key社", Hint: "Lia · My Soul, Your Beats!", Color: color.RGBA{6, 182, 212, 255}, Freq: 440.0},
	{Title: "コネクト", Anime: "魔法少女小圆", Tags: "OP,神曲", Hint: "ClariS · Connect", Color: color.RGBA{244, 114, 182, 255}, Freq: 493.9},
	{Title: "Hacking Gate", Anime: "命运石之门", Tags: "OP,科幻", Hint: "伊藤香奈子", Color: color.RGBA{71, 85, 105, 255}, Freq: 311.1},
	{Title: "COLORS", Anime: "反叛的鲁路修", Tags: "OP,燃曲", Hint: "FLOW · R1 OP1", Color: color.RGBA{147, 51, 234, 255}, Freq: 440.0},
	{Title: "again", Anime: "钢之炼金术师", Tags: "OP,神曲", Hint: "YUI · FA OP1", Color: color.RGBA{180, 83, 9, 255}, Freq: 370.0},
	{Title: "シルエット", Anime: "火影忍者", Tags: "OP,燃曲", Hint: "KANA-BOON · Silhouette", Color: color.RGBA{249, 115, 22, 255}, Freq: 392.0},
	{Title: "インフェルノ", Anime: "炎炎消防队", Tags: "OP,摇滚", Hint: "Mrs. GREEN APPLE · Inferno", Color: color.RGBA{220, 38, 38, 255}, Freq: 466.2},
	{Title: "Cry Baby", Anime: "东京复仇者", Tags: "OP,高能", Hint: "Official髭男dism", Color: color.RGBA{100, 116, 139, 255}, Freq: 329.6},
	{Title: "ミックスナッツ", Anime: "间谍过家家", Tags: "OP,流行", Hint: "Mixed Nuts · 髭男", Color: color.RGBA{16, 185, 129, 255}, Freq: 440.0},
	{Title: "青之栖息处", Anime: "咒术回战", Tags: "OP,青春", Hint: "キタニタツヤ · 怀玉玉折 OP", Color: color.RGBA{2, 132, 199, 255}, Freq: 392.0},
	{Title: "Bling-Bang", Anime: "物理魔法使", Tags: "OP,洗脑", Hint: "Creepy Nuts", Color: color.RGBA{234, 179, 8, 255}, Freq: 329.6},
	{Title: "晴る", Anime: "葬送的芙莉莲", Tags: "OP,抒情", Hint: "ヨルシカ · OP2", Color: color.RGBA{56, 189, 248, 255}, Freq: 440.0},
	{Title: "Sugar Song", Anime: "血界战线", Tags: "ED,神曲", Hint: "UNISON SQUARE GARDEN", Color: color.RGBA{245, 158, 11, 255}, Freq: 523.3},
	{Title: "君の知らない", Anime: "化物语", Tags: "ED,夏夜", Hint: "supercell · 君不知物语", Color: color.RGBA{99, 102, 241, 255}, Freq: 493.9},
	{Title: "Tank!", Anime: "星际牛仔", Tags: "OP,爵士", Hint: "菅野洋子 · Seatbelts", Color: color.RGBA{13, 148, 136, 255}, Freq: 349.2},
	{Title: "空色デイズ", Anime: "天元突破", Tags: "OP,燃曲", Hint: "中川翔子", Color: color.RGBA{239, 68, 68, 255}, Freq: 440.0},
	{Title: "花に亡霊", Anime: "想哭的我", Tags: "剧场版", Hint: "ヨルシカ", Color: color.RGBA{20, 184, 166, 255}, Freq: 392.0},
	{Title: "炎", Anime: "鬼灭之刃", Tags: "剧场版,催泪", Hint: "LiSA · 无限列车篇", Color: color.RGBA{234, 88, 12, 255}, Freq: 329.6},
	{Title: "残响散歌", Anime: "鬼灭之刃", Tags: "OP,燃曲", Hint: "Aimer · 游郭篇 OP", Color: color.RGBA{190, 18, 60, 255}, Freq: 440.0},
	{Title: "星座になれたら", Anime: "孤独摇滚", Tags: "ED,摇滚", Hint: "纽带乐队 · 若能化作星座", Color: color.RGBA{244, 63, 94, 255}, Freq: 392.0},
	{Title: "祝福", Anime: "水星的魔女", Tags: "OP,YOASOBI", Hint: "YOASOBI", Color: color.RGBA{37, 99, 235, 255}, Freq: 523.3},
	{Title: "悪魔の子", Anime: "进击的巨人", Tags: "ED,催泪", Hint: "ヒグチアイ", Color: color.RGBA{71, 85, 105, 255}, Freq: 293.7},
	{Title: "SPECIALZ", Anime: "咒术回战", Tags: "OP,燃曲", Hint: "King Gnu · 涩谷事变", Color: color.RGBA{126, 34, 206, 255}, Freq: 311.1},
	{Title: "オトノケ", Anime: "胆大党", Tags: "OP,洗脑", Hint: "Creepy Nuts", Color: color.RGBA{5, 150, 105, 255}, Freq: 392.0},
	{Title: "夜に駆ける", Anime: "YOASOBI", Tags: "流行,神曲", Hint: "YOASOBI · 向夜晚奔去", Color: color.RGBA{225, 29, 72, 255}, Freq: 466.2},
	{Title: "Sparkle", Anime: "你的名字", Tags: "插曲,抒情", Hint: "RADWIMPS · 火花", Color: color.RGBA{2, 132, 199, 255}, Freq: 440.0},
	{Title: "爱にできること", Anime: "天气之子", Tags: "主题曲", Hint: "RADWIMPS · 爱能做到的事", Color: color.RGBA{56, 189, 248, 255}, Freq: 392.0},
	{Title: "すずめ", Anime: "铃芽之旅", Tags: "主题曲", Hint: "十明 · Suzume", Color: color.RGBA{99, 102, 241, 255}, Freq: 329.6},
	{Title: "Mela!", Anime: "绿黄色社会", Tags: "流行,燃曲", Hint: "绿黄色社会", Color: color.RGBA{245, 158, 11, 255}, Freq: 493.9},
	{Title: "花になって", Anime: "药屋少女的呢喃", Tags: "OP,流行", Hint: "绿黄色社会 · 化为花朵", Color: color.RGBA{22, 163, 74, 255}, Freq: 440.0},
	{Title: "メフィスト", Anime: "我推的孩子", Tags: "ED,摇滚", Hint: "女王蜂 · Mephisto", Color: color.RGBA{147, 51, 234, 255}, Freq: 349.2},
	{Title: "絆ノ奇跡", Anime: "鬼灭之刃", Tags: "OP,燃曲", Hint: "MAN WITH A MISSION×milet", Color: color.RGBA{220, 38, 38, 255}, Freq: 392.0},
	{Title: "廻廻奇譚", Anime: "Eve", Tags: "经典,摇滚", Hint: "Eve", Color: color.RGBA{15, 118, 110, 255}, Freq: 329.6},
	{Title: "ちはやふる", Anime: "花牌情缘", Tags: "歌牌,OP", Hint: "99RadioService · YOUTHFUL", Color: color.RGBA{219, 39, 119, 255}, Freq: 440.0},
	{Title: "STAR", Anime: "花牌情缘", Tags: "歌牌,OP", Hint: "99RadioService · S2 OP", Color: color.RGBA{168, 85, 247, 255}, Freq: 493.9},
	{Title: "COLORFUL", Anime: "花牌情缘", Tags: "歌牌,OP", Hint: "99RadioService · S3 OP", Color: color.RGBA{14, 165, 233, 255}, Freq: 523.3},
	{Title: "only one", Anime: "四谎插曲", Tags: "古典,钢琴", Hint: "挚友与旋律", Color: color.RGBA{244, 114, 182, 255}, Freq: 587.3},
	{Title: "オレンジ", Anime: "四月是你的谎言", Tags: "ED,催泪", Hint: "7!! · Orange", Color: color.RGBA{249, 115, 22, 255}, Freq: 392.0},
	{Title: "irony", Anime: "我的妹妹", Tags: "OP,萌系", Hint: "ClariS", Color: color.RGBA{236, 72, 153, 255}, Freq: 440.0},
	{Title: "magia", Anime: "魔法少女小圆", Tags: "ED,暗黑", Hint: "Kalafina", Color: color.RGBA{88, 28, 135, 255}, Freq: 311.1},
	{Title: "Brave Shine", Anime: "Fate UBW", Tags: "OP,神曲", Hint: "Aimer", Color: color.RGBA{185, 28, 28, 255}, Freq: 349.2},
	{Title: "oath sign", Anime: "Fate/Zero", Tags: "OP,燃曲", Hint: "LiSA", Color: color.RGBA{153, 27, 27, 255}, Freq: 440.0},
	{Title: "IGNITE", Anime: "刀剑神域", Tags: "OP,GGO", Hint: "蓝井艾露", Color: color.RGBA{37, 99, 235, 255}, Freq: 493.9},
	{Title: "INNOCENCE", Anime: "刀剑神域", Tags: "OP,ALO", Hint: "蓝井艾露", Color: color.RGBA{16, 185, 129, 255}, Freq: 523.3},
	{Title: "シリウス", Anime: "斩服少女", Tags: "OP,燃曲", Hint: "蓝井艾露", Color: color.RGBA{225, 29, 72, 255}, Freq: 392.0},
	{Title: "sister's noise", Anime: "超电磁炮S", Tags: "OP,电音", Hint: "fripSide", Color: color.RGBA{234, 88, 12, 255}, Freq: 554.4},
	{Title: "level5", Anime: "超电磁炮", Tags: "OP,电音", Hint: "fripSide · judgelight", Color: color.RGBA{245, 158, 11, 255}, Freq: 587.3},
	{Title: "君の神話", Anime: "创圣的大天使", Tags: "OP,经典", Hint: "AKINO", Color: color.RGBA{6, 182, 212, 255}, Freq: 440.0},
	{Title: "ライオン", Anime: "超时空要塞F", Tags: "OP,双歌姬", Hint: "May'n×中岛爱", Color: color.RGBA{217, 70, 239, 255}, Freq: 493.9},
	{Title: "星間飛行", Anime: "超时空要塞F", Tags: "插曲,萌系", Hint: "兰花·李 · キラッ☆", Color: color.RGBA{16, 185, 129, 255}, Freq: 523.3},
	{Title: "名前のない怪物", Anime: "心理测量者", Tags: "ED,神曲", Hint: "EGOIST", Color: color.RGBA{51, 65, 85, 255}, Freq: 349.2},
	{Title: "The Everlasting", Anime: "罪恶王冠", Tags: "OP,神曲", Hint: "EGOIST", Color: color.RGBA{124, 58, 237, 255}, Freq: 440.0},
	{Title: "My Dearest", Anime: "罪恶王冠", Tags: "OP,催泪", Hint: "supercell", Color: color.RGBA{59, 130, 246, 255}, Freq: 493.9},
	{Title: "ヒカリヘ", Anime: "富豪刑事", Tags: "ED", Hint: "OKAMOTO'S", Color: color.RGBA{234, 179, 8, 255}, Freq: 329.6},
	{Title: "紅蓮の座標", Anime: "进击的巨人", Tags: "剧场版", Hint: "Linked Horizon", Color: color.RGBA{127, 29, 29, 255}, Freq: 293.7},
	{Title: "心臓を捧げよ", Anime: "进击的巨人", Tags: "OP,燃曲", Hint: "献出心脏吧！", Color: color.RGBA{153, 27, 27, 255}, Freq: 330.0},
	{Title: "FLY HIGH!!", Anime: "排球少年", Tags: "OP,运动", Hint: "BURNOUT SYNDROMES", Color: color.RGBA{249, 115, 22, 255}, Freq: 440.0},
	{Title: "イマジネーション", Anime: "排球少年", Tags: "OP,青春", Hint: "SPYAIR · Imagination", Color: color.RGBA{245, 158, 11, 255}, Freq: 392.0},
	{Title: "サムライハート", Anime: "银魂", Tags: "ED,摇滚", Hint: "SPYAIR · Some Like It Hot!!", Color: color.RGBA{37, 99, 235, 255}, Freq: 466.2},
	{Title: "昙天", Anime: "银魂", Tags: "OP,摇滚", Hint: "DOES", Color: color.RGBA{71, 85, 105, 255}, Freq: 277.2},
	{Title: "Butter-Fly Tri", Anime: "数码宝贝tri", Tags: "剧场版", Hint: "和田光司纪念版", Color: color.RGBA{217, 119, 6, 255}, Freq: 440.0},
	{Title: "めざせポケモン", Anime: "宝可梦", Tags: "OP,童年", Hint: "松本梨香", Color: color.RGBA{220, 38, 38, 255}, Freq: 523.3},
	{Title: "好想大声说爱你", Anime: "灌篮高手", Tags: "OP,经典", Hint: "BAAD", Color: color.RGBA{239, 68, 68, 255}, Freq: 392.0},
	{Title: "好风", Anime: "强风吹拂", Tags: "OP,运动", Hint: "向風", Color: color.RGBA{14, 165, 233, 255}, Freq: 440.0},
	{Title: "daze", Anime: "目隐都市", Tags: "OP,Vocaloid", Hint: "じん ft. GARNiDELiA", Color: color.RGBA{225, 29, 72, 255}, Freq: 493.9},
	{Title: "极乐净土", Anime: "GARNiDELiA", Tags: "宅舞,经典", Hint: "MARiA · Toku", Color: color.RGBA{168, 85, 247, 255}, Freq: 440.0},
	{Title: "打败时光机", Anime: "日常", Tags: "OP,欢乐", Hint: "ヒャダインのじょーじょーゆーじょー", Color: color.RGBA{250, 204, 21, 255}, Freq: 587.3},
	{Title: "鸟笼", Anime: "DARLING", Tags: "ED,经典", Hint: "XX:me · トリカゴ", Color: color.RGBA{236, 72, 153, 255}, Freq: 370.0},
	{Title: "KISS OF DEATH", Anime: "DARLING", Tags: "OP,神曲", Hint: "中岛美嘉", Color: color.RGBA{220, 38, 38, 255}, Freq: 440.0},
}

// EnsureBotUser 确保内置 1v1 AI 陪练账号存在。
func EnsureBotUser(s *store.Store) (*model.User, error) {
	if s == nil {
		return nil, nil
	}
	u, err := s.Users.GetByUsername(BotUsername)
	if err == nil {
		return u, nil
	}
	return s.Users.CreateUser(BotUsername, "bot@karuta.local", "!disabled-bot-account!")
}

// EnsureStarterDeck 启动时确保内置 AI 账号与「传统百首（50 牌 + 50 空札）示范牌组」就位，
// 保证零外网下即可开箱打完标准 1v1 8-9-8 传统歌牌。
func EnsureStarterDeck(ctx context.Context, s *store.Store, mediaSvc *Service) {
	if s == nil || mediaSvc == nil {
		return
	}
	_, _ = EnsureBotUser(s)

	existing, err := s.Decks.ListPublicByShareLevel(0, "")
	hasTraditionalDeck := false
	if err == nil {
		for _, d := range existing {
			if d.CardCount >= 50 {
				hasTraditionalDeck = true
				break
			}
		}
	}
	if hasTraditionalDeck {
		return
	}

	sysUser, err := s.Users.GetByUsername("karuta_system")
	if err != nil {
		sysUser, err = s.Users.CreateUser("karuta_system", "system@karuta.local", "!disabled-system-account!")
		if err != nil {
			log.Printf("[seed] skip starter deck (create system user): %v", err)
			return
		}
	}

	deck, err := s.Decks.CreateDeck(sysUser.ID, "云顶歌留多 · 传统百首示例牌组", "内置传统歌牌 100 首（每局抽取 50 牌铺满双方 8-9-8 阵地，余 50 首作空札）")
	if err != nil {
		log.Printf("[seed] skip starter deck (create deck): %v", err)
		return
	}
	_ = s.Decks.UpdateShareLevel(deck.ID, "playable", "add_only")

	cardIDs := make([]int64, 0, len(traditionalStarterTracks))
	for i, t := range traditionalStarterTracks {
		coverBytes := makeCoverPNG(t.Color)
		coverKey, err := mediaSvc.Put(ctx, "cover", "covers", "png", "image/png", coverBytes, sysUser.ID)
		if err != nil {
			continue
		}
		wavBytes := makeChimeWAV(t.Freq, 1.5, i)
		audioKey, err := mediaSvc.Put(ctx, "audio", "audio", "wav", "audio/wav", wavBytes, sysUser.ID)
		if err != nil {
			continue
		}
		card, err := s.Cards.CreateCard(sysUser.ID, coverKey, t.Title, t.Anime, t.Tags, true)
		if err != nil {
			continue
		}
		if _, err := s.CardAudios.Create(card.ID, audioKey, t.Hint, 0, 1.5); err != nil {
			continue
		}
		cardIDs = append(cardIDs, card.ID)
	}

	if len(cardIDs) > 0 {
		_ = s.DeckCards.AddBatch(deck.ID, cardIDs, sysUser.ID)
		log.Printf("[seed] created traditional starter public deck %q with %d cards", deck.Name, len(cardIDs))
	}
}

func makeCoverPNG(base color.RGBA) []byte {
	const w, h = 160, 220
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		ratio := float64(y) / float64(h)
		r := uint8(float64(base.R)*(1-ratio*0.55) + 18*ratio)
		g := uint8(float64(base.G)*(1-ratio*0.55) + 12*ratio)
		b := uint8(float64(base.B)*(1-ratio*0.55) + 32*ratio)
		for x := 0; x < w; x++ {
			img.SetRGBA(x, y, color.RGBA{R: r, G: g, B: b, A: 255})
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func makeChimeWAV(freq float64, sec float64, seed int) []byte {
	const sampleRate = 16000
	numSamples := int(float64(sampleRate) * sec)
	dataSize := numSamples * 2

	var buf bytes.Buffer
	buf.WriteString("RIFF")
	_ = binary.Write(&buf, binary.LittleEndian, uint32(36+dataSize))
	buf.WriteString("WAVEfmt ")
	_ = binary.Write(&buf, binary.LittleEndian, uint32(16))
	_ = binary.Write(&buf, binary.LittleEndian, uint16(1))
	_ = binary.Write(&buf, binary.LittleEndian, uint16(1))
	_ = binary.Write(&buf, binary.LittleEndian, uint32(sampleRate))
	_ = binary.Write(&buf, binary.LittleEndian, uint32(sampleRate*2))
	_ = binary.Write(&buf, binary.LittleEndian, uint16(2))
	_ = binary.Write(&buf, binary.LittleEndian, uint16(16))
	buf.WriteString("data")
	_ = binary.Write(&buf, binary.LittleEndian, uint32(dataSize))

	stepRatio := 1.122 + float64(seed%5)*0.03
	for i := 0; i < numSamples; i++ {
		t := float64(i) / float64(sampleRate)
		f := freq
		if t > 0.35 && t <= 0.7 {
			f = freq * stepRatio
		} else if t > 0.7 {
			f = freq * 1.25
		}
		env := math.Exp(-math.Mod(t, 0.35) * 3.0)
		val := 0.42*math.Sin(2*math.Pi*f*t) + 0.20*math.Sin(2*math.Pi*(f*1.5)*t)
		sample := int16(val * env * 22000)
		_ = binary.Write(&buf, binary.LittleEndian, sample)
	}
	return buf.Bytes()
}
