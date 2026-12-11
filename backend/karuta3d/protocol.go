package karuta3d

import (
	"karuta/backend/mask"
	"karuta/backend/model"
	"karuta/backend/storage"
)

type Phase string

const (
	PhaseArranging     Phase = "arranging"
	PhaseCountdown     Phase = "countdown"
	PhaseDuel          Phase = "duel"
	PhaseVerdictReveal Phase = "verdict_reveal"
	PhaseSendPick      Phase = "send_pick"
	PhaseSendFlight    Phase = "send_flight"
	PhasePostAdjust    Phase = "post_adjust"
	PhaseNextPrep      Phase = "next_prep"
	PhaseEnded         Phase = "ended"
)

type AudioItem struct {
	CardID, CardAudioID         int64
	AudioURL, Title, SourceWork string
	DurationSec, StartRatio     float64
}

type Vec2XZ struct {
	X float64 `json:"x"`
	Z float64 `json:"z"`
}

type TrailPoint struct {
	X   float64 `json:"x"`
	Z   float64 `json:"z"`
	TMs int64   `json:"t_ms"`
}

type CardSnapshot struct {
	ID          int64          `json:"id"`
	DisplayText string         `json:"display_text"`
	Series      string         `json:"series"`
	CoverURL    string         `json:"cover_url"`
	SlotIndex   int            `json:"slot_index"`
	Mask        *mask.CardMask `json:"mask,omitempty"`
}

type TrackPreload struct {
	TrackIndex int     `json:"track_index"`
	AudioURL   string  `json:"audio_url"`
	StartRatio float64 `json:"start_ratio"`
}

type MissedTrack struct {
	TrackNum    int    `json:"track_num"`
	CardID      int64  `json:"card_id"`
	RevealTitle string `json:"reveal_title"`
	RevealWork  string `json:"reveal_work"`
}

type PlayerSnapshot struct {
	UserID    int64          `json:"user_id"`
	Username  string         `json:"username"`
	Cards     []CardSnapshot `json:"cards"`
	CardCount int            `json:"card_count"`
	Ready     bool           `json:"ready"`
	Hits      int            `json:"hits"`
	Fouls     int            `json:"fouls"`
	FastestMs int64          `json:"fastest_ms"`
}

type MatchSnapshot struct {
	RoomID             int64          `json:"room_id"`
	Phase              Phase          `json:"phase"`
	DeckSize           int            `json:"deck_size"`
	CardDisplayMode    string         `json:"card_display_mode"`
	CountdownSec       int            `json:"countdown_sec"`
	TrackNum           int            `json:"track_num"`
	RoundTime          float64        `json:"round_time"`
	ArenaW             float64        `json:"arena_w"`
	ArenaH             float64        `json:"arena_h"`
	CardW              float64        `json:"card_w"`
	CardH              float64        `json:"card_h"`
	GridRows           int            `json:"grid_rows"`
	GridCols           int            `json:"grid_cols"`
	MaxSwipeDistanceCm float64        `json:"max_swipe_distance_cm"`
	SwipeCooldownMs    int            `json:"swipe_cooldown_ms"`
	BotUserID          int64          `json:"bot_user_id"`
	BotDifficulty      string         `json:"bot_difficulty"`
	Player1            PlayerSnapshot `json:"player1"`
	Player2            PlayerSnapshot `json:"player2"`
	PendingSendFromID  int64          `json:"pending_send_from_id"`
	PendingSendCount   int            `json:"pending_send_count"`
	AdjustPendingIDs   []int64        `json:"adjust_pending_ids"`
	AdjustEndsAtMs     int64          `json:"adjust_ends_at_ms"`
}

type StateEvent struct {
	Type string        `json:"type"`
	Data MatchSnapshot `json:"data"`
}

type ArrangeUpdateEvent struct {
	Type            string         `json:"type"`
	DeckSize        int            `json:"deck_size"`
	CardDisplayMode string         `json:"card_display_mode"`
	P1Cards         []CardSnapshot `json:"p1_cards"`
	P2Cards         []CardSnapshot `json:"p2_cards"`
	P1Ready         bool           `json:"p1_ready"`
	P2Ready         bool           `json:"p2_ready"`
}

type CountdownEvent struct {
	Type          string         `json:"type"`
	SecondsLeft   int            `json:"seconds_left"`
	PreloadTracks []TrackPreload `json:"preload_tracks"`
}

// TrackStartEvent 放歌开始广播（严格无剧透，禁带 title / source_work / target_card_id）。
type TrackStartEvent struct {
	Type        string  `json:"type"`
	TrackNum    int     `json:"track_num"`
	AudioURL    string  `json:"audio_url"`
	RoundTime   float64 `json:"round_time"`
	ServerNowMs int64   `json:"server_now_ms"`
	EndsAtMs    int64   `json:"ends_at_ms"`
	StartRatio  float64 `json:"start_ratio"`
}

type TrackResolutionEvent struct {
	Type            string         `json:"type"`
	TrackNum        int            `json:"track_num"`
	BranchCode      BranchCode     `json:"branch_code"`
	IsKarafuda      bool           `json:"is_karafuda"`
	IsMirror        bool           `json:"is_mirror"`
	RevealTitle     string         `json:"reveal_title"`
	RevealWork      string         `json:"reveal_work"`
	TargetCardID    int64          `json:"target_card_id"`
	TargetZone      string         `json:"target_zone"`
	WinnerUserID    int64          `json:"winner_user_id"`
	WinMarginMs     int64          `json:"win_margin_ms"`
	LoserReactionMs int64          `json:"loser_reaction_ms"`
	HitDir          Vec2XZ         `json:"hit_dir"`
	RemovedCardIDs  []int64        `json:"removed_card_ids"`
	SendFromUserID  int64          `json:"send_from_user_id"`
	SendToUserID    int64          `json:"send_to_user_id"`
	SendCount       int            `json:"send_count"`
	SendReason      string         `json:"send_reason"`
	P1HitStatus     LockStatus     `json:"p1_hit_status"`
	P2HitStatus     LockStatus     `json:"p2_hit_status"`
	P1Count         int            `json:"p1_count"`
	P2Count         int            `json:"p2_count"`
	P1Cards         []CardSnapshot `json:"p1_cards"`
	P2Cards         []CardSnapshot `json:"p2_cards"`
}

type SendPromptEvent struct {
	Type              string  `json:"type"`
	FromUserID        int64   `json:"from_user_id"`
	ToUserID          int64   `json:"to_user_id"`
	RemainingCount    int     `json:"remaining_count"`
	Reason            string  `json:"reason"`
	TimeoutMs         int64   `json:"timeout_ms"`
	SelectableCardIDs []int64 `json:"selectable_card_ids"`
	ReceiverFull      bool    `json:"receiver_full"`
}

type SendFlightEvent struct {
	Type              string        `json:"type"`
	FromUserID        int64         `json:"from_user_id"`
	ToUserID          int64         `json:"to_user_id"`
	CardID            int64         `json:"card_id"`
	ToSlot            int           `json:"to_slot"`
	Card              *CardSnapshot `json:"card,omitempty"`
	DiscardedOverflow bool          `json:"discarded_overflow"`
	RemainingCount    int           `json:"remaining_count"`
	P1Count           int           `json:"p1_count"`
	P2Count           int           `json:"p2_count"`
}

type PhaseChangeEvent struct {
	Type     string `json:"type"`
	Phase    Phase  `json:"phase"`
	TrackNum int    `json:"track_num"`
}

type AdjustStartEvent struct {
	Type           string  `json:"type"`
	TrackNum       int     `json:"track_num"`
	PendingUserIDs []int64 `json:"pending_user_ids"`
	TimeoutMs      int64   `json:"timeout_ms"`
	EndsAtMs       int64   `json:"ends_at_ms"`
}

type AdjustUpdateEvent struct {
	Type           string  `json:"type"`
	PendingUserIDs []int64 `json:"pending_user_ids"`
}

type GameOverEvent struct {
	Type           string         `json:"type"`
	Reason         string         `json:"reason"`
	WinnerID       int64          `json:"winner_id"`
	WinnerUsername string         `json:"winner_username"`
	TracksPlayed   int            `json:"tracks_played"`
	P1Stats        PlayerSnapshot `json:"p1_stats"`
	P2Stats        PlayerSnapshot `json:"p2_stats"`
	P1GrabbedCards []CardSnapshot `json:"p1_grabbed_cards"`
	P2GrabbedCards []CardSnapshot `json:"p2_grabbed_cards"`
	P1Remaining    []CardSnapshot `json:"p1_remaining"`
	P2Remaining    []CardSnapshot `json:"p2_remaining"`
	MissedTracks   []MissedTrack  `json:"missed_tracks"`
}

type OpponentHoverEvent struct {
	Type      string  `json:"type"`
	UserID    int64   `json:"user_id"`
	X         float64 `json:"x"`
	Z         float64 `json:"z"`
	Active    bool    `json:"active"`
	InputType string  `json:"input_type,omitempty"`
}

type OpponentSwipeEvent struct {
	Type          string       `json:"type"`
	UserID        int64        `json:"user_id"`
	CommittedZone string       `json:"committed_zone"`
	Points        []TrailPoint `json:"points"`
	SpeedCmS      float64      `json:"speed_cm_s"`
	IsEnd         bool         `json:"is_end"`
	InputType     string       `json:"input_type,omitempty"`
}

type ArrangeMovePayload struct {
	FromSlot int `json:"from_slot"`
	ToSlot   int `json:"to_slot"`
}
type ToggleReadyPayload struct {
	Ready bool `json:"ready"`
}
type SetDeckSizePayload struct {
	DeckSize int `json:"deck_size"`
}
type SetCardDisplayPayload struct {
	CardDisplayMode string `json:"card_display_mode"`
}
type SwipeContactPayload struct {
	CardID          int64   `json:"card_id"`
	TouchZone       string  `json:"touch_zone"`
	DirX            float64 `json:"dir_x"`
	DirZ            float64 `json:"dir_z"`
	ClientElapsedMs int64   `json:"client_elapsed_ms"`
}
type GiveCardPayload struct {
	CardID int64 `json:"card_id"`
}
type PointerHoverPayload struct {
	X         float64 `json:"x"`
	Z         float64 `json:"z"`
	Active    bool    `json:"active"`
	InputType string  `json:"input_type,omitempty"`
}
type SwipeTrailPayload struct {
	CommittedZone string       `json:"committed_zone"`
	Points        []TrailPoint `json:"points"`
	SpeedCmS      float64      `json:"speed_cm_s"`
	IsEnd         bool         `json:"is_end"`
	InputType     string       `json:"input_type,omitempty"`
}

func BuildCardSnapshot(c *model.Card, slot int, m *mask.CardMask) CardSnapshot {
	return CardSnapshot{ID: c.ID, DisplayText: c.DisplayText, Series: c.Series, CoverURL: storage.FileURL(c.CoverPath, "covers"), SlotIndex: slot, Mask: m}
}
