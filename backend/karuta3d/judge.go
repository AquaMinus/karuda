package karuta3d

import "time"

// LockStatus 表示单首曲目内单名玩家的裁判锁定态。
type LockStatus string

const (
	LockNone LockStatus = "none"
	LockHit  LockStatus = "hit"
	LockFoul LockStatus = "foul"
)

// CardPresence 表示当前放歌曲目在双边阵地上的归属状态。
type CardPresence string

const (
	PresenceKarafuda CardPresence = "karafuda" // 空札：场上无此牌
	PresenceP1Only   CardPresence = "p1_only"  // 单边有效牌：仅在 P1 阵地
	PresenceP2Only   CardPresence = "p2_only"  // 单边有效牌：仅在 P2 阵地
	PresenceMirror   CardPresence = "mirror"   // 镜像牌（预留）：双边各有同名牌
)

// BranchCode 枚举 ResolveTrack 的全部 14 个权威裁判分支。
type BranchCode string

const (
	// 空札 3 分支
	BranchKarafudaNone       BranchCode = "karafuda_none"
	BranchKarafudaSingleFoul BranchCode = "karafuda_single_foul"
	BranchKarafudaDoubleFoul BranchCode = "karafuda_double_foul"

	// 单边有效牌 9 分支
	BranchValidTimeoutPass       BranchCode = "valid_timeout_pass"
	BranchValidSingleFoul        BranchCode = "valid_single_foul"
	BranchValidDoubleFoul        BranchCode = "valid_double_foul"
	BranchValidSoloHitOwn        BranchCode = "valid_solo_hit_own"
	BranchValidSoloHitEnemy      BranchCode = "valid_solo_hit_enemy"
	BranchValidDualHitOwn        BranchCode = "valid_dual_hit_own"
	BranchValidDualHitEnemy      BranchCode = "valid_dual_hit_enemy"
	BranchValidHitOwnPlusFoul    BranchCode = "valid_hit_own_plus_foul"
	BranchValidHitEnemyPlusFoul  BranchCode = "valid_hit_enemy_plus_foul"

	// 镜像牌预留 2 分支
	BranchMirrorHit         BranchCode = "mirror_hit"
	BranchMirrorTimeoutPass BranchCode = "mirror_timeout_pass"
)

// ActorID 标识逻辑对阵双方的座位（1=Player1，2=Player2，0=无）。
type ActorID int

const (
	ActorNone ActorID = 0
	ActorP1   ActorID = 1
	ActorP2   ActorID = 2
)

// ActorLock 记录玩家在本首曲目中的最终锁定态与首触时间。
type ActorLock struct {
	Status  LockStatus
	HitAtMs int64
}

// JudgeInput 是纯函数 ResolveTrack 的输入快照。
type JudgeInput struct {
	Presence CardPresence
	P1       ActorLock
	P2       ActorLock
}

// JudgeResult 描述单首曲目的唯一裁判结算结论（纯值对象，零副作用）。
type JudgeResult struct {
	Branch          BranchCode
	Winner          ActorID
	WinMarginMs     int64
	LoserReactionMs int64
	RemoveCard      bool
	RemoveOwner     ActorID // 明确从 P1 还是 P2 移除（或 Mirror 下胜方侧）
	IsMissedPass    bool
	SendFrom        ActorID
	SendTo          ActorID
	SendCount       int
	SendReason      string // "", "attack", "foul", "attack_plus_foul"
}

// ResolveTrack 是覆盖全部 14 个判定分支的无状态纯函数。
func ResolveTrack(in JudgeInput) JudgeResult {
	switch in.Presence {
	case PresenceKarafuda:
		return resolveKarafuda(in.P1, in.P2)
	case PresenceMirror:
		return resolveMirror(in.P1, in.P2)
	default:
		owner := ActorP1
		if in.Presence == PresenceP2Only {
			owner = ActorP2
		}
		return resolveSingleSideValid(owner, in.P1, in.P2)
	}
}

func resolveKarafuda(p1, p2 ActorLock) JudgeResult {
	f1 := p1.Status == LockFoul
	f2 := p2.Status == LockFoul
	switch {
	case f1 && f2:
		return JudgeResult{Branch: BranchKarafudaDoubleFoul}
	case f1:
		return JudgeResult{
			Branch:     BranchKarafudaSingleFoul,
			SendFrom:   ActorP2,
			SendTo:     ActorP1,
			SendCount:  1,
			SendReason: "foul",
		}
	case f2:
		return JudgeResult{
			Branch:     BranchKarafudaSingleFoul,
			SendFrom:   ActorP1,
			SendTo:     ActorP2,
			SendCount:  1,
			SendReason: "foul",
		}
	default:
		return JudgeResult{Branch: BranchKarafudaNone}
	}
}

func resolveMirror(p1, p2 ActorLock) JudgeResult {
	h1 := p1.Status == LockHit
	h2 := p2.Status == LockHit
	if !h1 && !h2 {
		return JudgeResult{Branch: BranchMirrorTimeoutPass, IsMissedPass: true}
	}
	winner, margin, loserMs := pickHitWinner(p1, p2)
	return JudgeResult{
		Branch:          BranchMirrorHit,
		Winner:          winner,
		WinMarginMs:     margin,
		LoserReactionMs: loserMs,
		RemoveCard:      true,
		RemoveOwner:     winner,
	}
}

func resolveSingleSideValid(cardOwner ActorID, p1, p2 ActorLock) JudgeResult {
	h1 := p1.Status == LockHit
	h2 := p2.Status == LockHit
	f1 := p1.Status == LockFoul
	f2 := p2.Status == LockFoul

	if !h1 && !h2 {
		switch {
		case f1 && f2:
			return JudgeResult{Branch: BranchValidDoubleFoul}
		case f1:
			return JudgeResult{
				Branch:     BranchValidSingleFoul,
				SendFrom:   ActorP2,
				SendTo:     ActorP1,
				SendCount:  1,
				SendReason: "foul",
			}
		case f2:
			return JudgeResult{
				Branch:     BranchValidSingleFoul,
				SendFrom:   ActorP1,
				SendTo:     ActorP2,
				SendCount:  1,
				SendReason: "foul",
			}
		default:
			return JudgeResult{Branch: BranchValidTimeoutPass, IsMissedPass: true}
		}
	}

	winner, margin, loserMs := pickHitWinner(p1, p2)
	loser := ActorP2
	loserFouled := f2
	if winner == ActorP2 {
		loser = ActorP1
		loserFouled = f1
	}

	isOwnDefense := winner == cardOwner
	bothHit := h1 && h2

	res := JudgeResult{
		Winner:          winner,
		WinMarginMs:     margin,
		LoserReactionMs: loserMs,
		RemoveCard:      true,
		RemoveOwner:     cardOwner,
	}

	switch {
	case !isOwnDefense && loserFouled:
		res.Branch = BranchValidHitEnemyPlusFoul
		res.SendFrom = winner
		res.SendTo = loser
		res.SendCount = 2
		res.SendReason = "attack_plus_foul"
	case isOwnDefense && loserFouled:
		res.Branch = BranchValidHitOwnPlusFoul
		res.SendFrom = winner
		res.SendTo = loser
		res.SendCount = 1
		res.SendReason = "foul"
	case bothHit && isOwnDefense:
		res.Branch = BranchValidDualHitOwn
	case bothHit && !isOwnDefense:
		res.Branch = BranchValidDualHitEnemy
		res.SendFrom = winner
		res.SendTo = loser
		res.SendCount = 1
		res.SendReason = "attack"
	case isOwnDefense:
		res.Branch = BranchValidSoloHitOwn
	default:
		res.Branch = BranchValidSoloHitEnemy
		res.SendFrom = winner
		res.SendTo = loser
		res.SendCount = 1
		res.SendReason = "attack"
	}
	return res
}

func pickHitWinner(p1, p2 ActorLock) (winner ActorID, marginMs, loserMs int64) {
	h1 := p1.Status == LockHit
	h2 := p2.Status == LockHit
	if h1 && h2 {
		if p1.HitAtMs <= p2.HitAtMs {
			return ActorP1, p2.HitAtMs - p1.HitAtMs, p2.HitAtMs
		}
		return ActorP2, p1.HitAtMs - p2.HitAtMs, p1.HitAtMs
	}
	if h1 {
		return ActorP1, 0, 0
	}
	return ActorP2, 0, 0
}

// ComputeObservationDeadline 计算静默裁判观察窗的下一截止时间：
// - 首次 hit：+0.9s；首次 foul：+2.2s（均不超曲终）；
// - 双方均进入锁定态后：剩余时间压缩至最多 0.35s。
func ComputeObservationDeadline(
	windowActive bool,
	currentDeadline time.Time,
	now time.Time,
	newLock LockStatus,
	bothLocked bool,
	songEnd time.Time,
	cfg TimingConfig,
) time.Time {
	deadline := currentDeadline
	if !windowActive {
		dur := cfg.FoulWindow
		if newLock == LockHit {
			dur = cfg.HitWindow
		}
		deadline = now.Add(dur)
	}
	if bothLocked {
		capped := now.Add(cfg.BothLockedCap)
		if capped.Before(deadline) {
			deadline = capped
		}
	}
	if songEnd.Before(deadline) {
		deadline = songEnd
	}
	return deadline
}

func (s *Session) actorToUserID(actor ActorID) int64 {
	switch actor {
	case ActorP1:
		return s.player1ID
	case ActorP2:
		return s.player2ID
	default:
		return 0
	}
}

// settleTrackLocked 在裁判吹哨时调用纯函数 ResolveTrack，落地牌阵与统计并构建揭晓事件。
func (s *Session) settleTrackLocked() (JudgeResult, TrackResolutionEvent) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.phase = PhaseVerdictReveal
	s.obsActive = false
	track := s.currentTrack
	pres := s.currentPresenceLocked()
	res := ResolveTrack(JudgeInput{Presence: pres, P1: s.p1Lock, P2: s.p2Lock})

	if res.Winner == ActorP1 {
		s.p1Stats.hits++
		if s.p1Stats.fastestMs == 0 || s.p1Lock.HitAtMs < s.p1Stats.fastestMs {
			s.p1Stats.fastestMs = s.p1Lock.HitAtMs
		}
		if s.p2Lock.Status == LockFoul {
			s.p2Stats.fouls++
		}
	} else if res.Winner == ActorP2 {
		s.p2Stats.hits++
		if s.p2Stats.fastestMs == 0 || s.p2Lock.HitAtMs < s.p2Stats.fastestMs {
			s.p2Stats.fastestMs = s.p2Lock.HitAtMs
		}
		if s.p1Lock.Status == LockFoul {
			s.p1Stats.fouls++
		}
	} else {
		if s.p1Lock.Status == LockFoul {
			s.p1Stats.fouls++
		}
		if s.p2Lock.Status == LockFoul {
			s.p2Stats.fouls++
		}
	}

	var removedIDs []int64
	if res.RemoveCard && track != nil {
		if res.RemoveOwner == ActorP1 {
			s.p1Cards = removeID(s.p1Cards, track.CardID)
			delete(s.p1Slots, track.CardID)
		} else if res.RemoveOwner == ActorP2 {
			s.p2Cards = removeID(s.p2Cards, track.CardID)
			delete(s.p2Slots, track.CardID)
		}
		removedIDs = []int64{track.CardID}
		if res.Winner == ActorP1 {
			s.p1Grabbed = append(s.p1Grabbed, track.CardID)
			s.firstBlood[s.player1ID] = true
		} else if res.Winner == ActorP2 {
			s.p2Grabbed = append(s.p2Grabbed, track.CardID)
			s.firstBlood[s.player2ID] = true
		}
	}

	targetZone := "karafuda"
	switch pres {
	case PresenceP1Only:
		targetZone = "p1"
	case PresenceP2Only:
		targetZone = "p2"
	case PresenceMirror:
		targetZone = "mirror"
	}

	hitDir := Vec2XZ{X: 0, Z: -1}
	if res.Winner == ActorP1 {
		hitDir = s.p1LastDir
	} else if res.Winner == ActorP2 {
		hitDir = s.p2LastDir
	}

	var title, work string
	var cardID int64
	if track != nil {
		cardID, title, work = track.CardID, track.Title, track.SourceWork
		if res.IsMissedPass {
			s.missedTracks = append(s.missedTracks, MissedTrack{TrackNum: s.trackNum, CardID: cardID, RevealTitle: title, RevealWork: work})
		}
	}

	ev := TrackResolutionEvent{
		Type: "karuta3d_track_resolution", TrackNum: s.trackNum, BranchCode: res.Branch,
		IsKarafuda: pres == PresenceKarafuda, IsMirror: pres == PresenceMirror,
		RevealTitle: title, RevealWork: work, TargetCardID: cardID, TargetZone: targetZone,
		WinnerUserID: s.actorToUserID(res.Winner), WinMarginMs: res.WinMarginMs, LoserReactionMs: res.LoserReactionMs,
		HitDir: hitDir, RemovedCardIDs: removedIDs,
		SendFromUserID: s.actorToUserID(res.SendFrom), SendToUserID: s.actorToUserID(res.SendTo),
		SendCount: res.SendCount, SendReason: res.SendReason,
		P1HitStatus: s.p1Lock.Status, P2HitStatus: s.p2Lock.Status,
		P1Count: len(s.p1Cards), P2Count: len(s.p2Cards),
		P1Cards: s.cardListLocked(s.p1Cards, s.p1Slots), P2Cards: s.cardListLocked(s.p2Cards, s.p2Slots),
	}
	return res, ev
}

