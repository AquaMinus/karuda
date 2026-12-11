package karuta3d

import (
	"testing"
	"time"
)

func TestResolveTrackAll14Branches(t *testing.T) {
	cases := []struct {
		name           string
		in             JudgeInput
		wantBranch     BranchCode
		wantWinner     ActorID
		wantMargin     int64
		wantRemove     bool
		wantRemoveSide ActorID
		wantMissed     bool
		wantSendFrom   ActorID
		wantSendTo     ActorID
		wantSendCount  int
		wantSendReason string
	}{
		// —— 空札 3 分支 ——
		{
			name:       "01_karafuda_none",
			in:         JudgeInput{Presence: PresenceKarafuda, P1: ActorLock{Status: LockNone}, P2: ActorLock{Status: LockNone}},
			wantBranch: BranchKarafudaNone,
		},
		{
			name:           "02_karafuda_single_foul_p1",
			in:             JudgeInput{Presence: PresenceKarafuda, P1: ActorLock{Status: LockFoul, HitAtMs: 900}, P2: ActorLock{Status: LockNone}},
			wantBranch:     BranchKarafudaSingleFoul,
			wantSendFrom:   ActorP2,
			wantSendTo:     ActorP1,
			wantSendCount:  1,
			wantSendReason: "foul",
		},
		{
			name:           "02b_karafuda_single_foul_p2",
			in:             JudgeInput{Presence: PresenceKarafuda, P1: ActorLock{Status: LockNone}, P2: ActorLock{Status: LockFoul, HitAtMs: 850}},
			wantBranch:     BranchKarafudaSingleFoul,
			wantSendFrom:   ActorP1,
			wantSendTo:     ActorP2,
			wantSendCount:  1,
			wantSendReason: "foul",
		},
		{
			name:       "03_karafuda_double_foul",
			in:         JudgeInput{Presence: PresenceKarafuda, P1: ActorLock{Status: LockFoul, HitAtMs: 700}, P2: ActorLock{Status: LockFoul, HitAtMs: 1100}},
			wantBranch: BranchKarafudaDoubleFoul,
		},

		// —— 单边有效牌 9 分支 ——
		{
			name:       "04_valid_timeout_pass",
			in:         JudgeInput{Presence: PresenceP1Only, P1: ActorLock{Status: LockNone}, P2: ActorLock{Status: LockNone}},
			wantBranch: BranchValidTimeoutPass,
			wantMissed: true,
		},
		{
			name:           "05_valid_single_foul",
			in:             JudgeInput{Presence: PresenceP2Only, P1: ActorLock{Status: LockFoul, HitAtMs: 600}, P2: ActorLock{Status: LockNone}},
			wantBranch:     BranchValidSingleFoul,
			wantSendFrom:   ActorP2,
			wantSendTo:     ActorP1,
			wantSendCount:  1,
			wantSendReason: "foul",
		},
		{
			name:       "06_valid_double_foul",
			in:         JudgeInput{Presence: PresenceP2Only, P1: ActorLock{Status: LockFoul, HitAtMs: 500}, P2: ActorLock{Status: LockFoul, HitAtMs: 900}},
			wantBranch: BranchValidDoubleFoul,
		},
		{
			name:           "07_valid_solo_hit_own",
			in:             JudgeInput{Presence: PresenceP1Only, P1: ActorLock{Status: LockHit, HitAtMs: 420}, P2: ActorLock{Status: LockNone}},
			wantBranch:     BranchValidSoloHitOwn,
			wantWinner:     ActorP1,
			wantRemove:     true,
			wantRemoveSide: ActorP1,
		},
		{
			name:           "08_valid_solo_hit_enemy",
			in:             JudgeInput{Presence: PresenceP2Only, P1: ActorLock{Status: LockHit, HitAtMs: 430}, P2: ActorLock{Status: LockNone}},
			wantBranch:     BranchValidSoloHitEnemy,
			wantWinner:     ActorP1,
			wantRemove:     true,
			wantRemoveSide: ActorP2,
			wantSendFrom:   ActorP1,
			wantSendTo:     ActorP2,
			wantSendCount:  1,
			wantSendReason: "attack",
		},
		{
			name:           "09_valid_dual_hit_own_p2_faster",
			in:             JudgeInput{Presence: PresenceP2Only, P1: ActorLock{Status: LockHit, HitAtMs: 580}, P2: ActorLock{Status: LockHit, HitAtMs: 510}},
			wantBranch:     BranchValidDualHitOwn,
			wantWinner:     ActorP2,
			wantMargin:     70,
			wantRemove:     true,
			wantRemoveSide: ActorP2,
		},
		{
			name:           "10_valid_dual_hit_enemy_p1_faster",
			in:             JudgeInput{Presence: PresenceP2Only, P1: ActorLock{Status: LockHit, HitAtMs: 490}, P2: ActorLock{Status: LockHit, HitAtMs: 540}},
			wantBranch:     BranchValidDualHitEnemy,
			wantWinner:     ActorP1,
			wantMargin:     50,
			wantRemove:     true,
			wantRemoveSide: ActorP2,
			wantSendFrom:   ActorP1,
			wantSendTo:     ActorP2,
			wantSendCount:  1,
			wantSendReason: "attack",
		},
		{
			name:           "11_valid_hit_own_plus_foul",
			in:             JudgeInput{Presence: PresenceP1Only, P1: ActorLock{Status: LockHit, HitAtMs: 500}, P2: ActorLock{Status: LockFoul, HitAtMs: 650}},
			wantBranch:     BranchValidHitOwnPlusFoul,
			wantWinner:     ActorP1,
			wantRemove:     true,
			wantRemoveSide: ActorP1,
			wantSendFrom:   ActorP1,
			wantSendTo:     ActorP2,
			wantSendCount:  1,
			wantSendReason: "foul",
		},
		{
			name:           "12_valid_hit_enemy_plus_foul_stacked_2",
			in:             JudgeInput{Presence: PresenceP1Only, P1: ActorLock{Status: LockFoul, HitAtMs: 700}, P2: ActorLock{Status: LockHit, HitAtMs: 620}},
			wantBranch:     BranchValidHitEnemyPlusFoul,
			wantWinner:     ActorP2,
			wantRemove:     true,
			wantRemoveSide: ActorP1,
			wantSendFrom:   ActorP2,
			wantSendTo:     ActorP1,
			wantSendCount:  2,
			wantSendReason: "attack_plus_foul",
		},

		// —— 镜像牌预留 2 分支 ——
		{
			name:           "13_mirror_hit",
			in:             JudgeInput{Presence: PresenceMirror, P1: ActorLock{Status: LockHit, HitAtMs: 480}, P2: ActorLock{Status: LockHit, HitAtMs: 530}},
			wantBranch:     BranchMirrorHit,
			wantWinner:     ActorP1,
			wantMargin:     50,
			wantRemove:     true,
			wantRemoveSide: ActorP1,
		},
		{
			name:       "14_mirror_timeout_pass",
			in:         JudgeInput{Presence: PresenceMirror, P1: ActorLock{Status: LockNone}, P2: ActorLock{Status: LockNone}},
			wantBranch: BranchMirrorTimeoutPass,
			wantMissed: true,
		},
	}

	seenBranches := make(map[BranchCode]bool)
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := ResolveTrack(tc.in)
			seenBranches[got.Branch] = true
			if got.Branch != tc.wantBranch {
				t.Fatalf("branch = %s, want %s", got.Branch, tc.wantBranch)
			}
			if got.Winner != tc.wantWinner || got.WinMarginMs != tc.wantMargin {
				t.Fatalf("winner=%d margin=%d, want winner=%d margin=%d", got.Winner, got.WinMarginMs, tc.wantWinner, tc.wantMargin)
			}
			if got.RemoveCard != tc.wantRemove || got.RemoveOwner != tc.wantRemoveSide || got.IsMissedPass != tc.wantMissed {
				t.Fatalf("remove=(%v,%d) missed=%v, want (%v,%d) missed=%v", got.RemoveCard, got.RemoveOwner, got.IsMissedPass, tc.wantRemove, tc.wantRemoveSide, tc.wantMissed)
			}
			if got.SendFrom != tc.wantSendFrom || got.SendTo != tc.wantSendTo || got.SendCount != tc.wantSendCount || got.SendReason != tc.wantSendReason {
				t.Fatalf("send=(%d->%d x%d %q), want (%d->%d x%d %q)", got.SendFrom, got.SendTo, got.SendCount, got.SendReason, tc.wantSendFrom, tc.wantSendTo, tc.wantSendCount, tc.wantSendReason)
			}
		})
	}
	if len(seenBranches) != 14 {
		t.Fatalf("expected all 14 distinct branches exercised, got %d", len(seenBranches))
	}
}

func TestComputeObservationDeadline(t *testing.T) {
	cfg := DefaultTimingConfig(12)
	t0 := time.Unix(1000, 0)
	songEnd := t0.Add(12 * time.Second)

	// 1. 首次 HIT -> 0.9s 窗口
	dlHit := ComputeObservationDeadline(false, time.Time{}, t0, LockHit, false, songEnd, cfg)
	if dlHit.Sub(t0) != 900*time.Millisecond {
		t.Fatalf("expected 900ms hit window, got %v", dlHit.Sub(t0))
	}

	// 2. 首次 FOUL -> 2.2s 窗口
	dlFoul := ComputeObservationDeadline(false, time.Time{}, t0, LockFoul, false, songEnd, cfg)
	if dlFoul.Sub(t0) != 2200*time.Millisecond {
		t.Fatalf("expected 2200ms foul window, got %v", dlFoul.Sub(t0))
	}

	// 3. 双方均进入锁定态 -> 截短为最多 0.35s
	t1 := t0.Add(200 * time.Millisecond)
	dlBoth := ComputeObservationDeadline(true, dlFoul, t1, LockHit, true, songEnd, cfg)
	if dlBoth.Sub(t1) != 350*time.Millisecond {
		t.Fatalf("expected capped 350ms on both locked, got %v", dlBoth.Sub(t1))
	}

	// 4. 距曲终仅剩 150ms -> 不得超过 songEnd
	nearEnd := songEnd.Add(-150 * time.Millisecond)
	dlCap := ComputeObservationDeadline(false, time.Time{}, nearEnd, LockFoul, false, songEnd, cfg)
	if !dlCap.Equal(songEnd) {
		t.Fatalf("expected deadline capped at songEnd, got %v", dlCap.Sub(songEnd))
	}
}
