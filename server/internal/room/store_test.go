package room

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeClock is a clock that only moves when a test calls Advance.
type fakeClock struct {
	mu  sync.Mutex
	now time.Time
}

func newFakeClock() *fakeClock {
	return &fakeClock{now: time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)}
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

// newTestStore returns a store with the default limits and a fake clock.
func newTestStore(t *testing.T) (*Store, *fakeClock) {
	t.Helper()
	return newTestStoreWith(t, DefaultLimits())
}

func newTestStoreWith(t *testing.T, limits Limits) (*Store, *fakeClock) {
	t.Helper()
	clock := newFakeClock()
	s, err := NewStore(limits, clock.Now, nil)
	if err != nil {
		t.Fatalf("NewStore: %v", err)
	}
	return s, clock
}

// mustCreate creates a room or stops the test.
func mustCreate(t *testing.T, s *Store, creator DeviceID) Info {
	t.Helper()
	in, err := s.Create(creator)
	if err != nil {
		t.Fatalf("Create(%q): %v", creator, err)
	}
	return in
}

// pairedRoom creates a room for "alice" and lets "bob" join.
func pairedRoom(t *testing.T, s *Store) Info {
	t.Helper()
	in := mustCreate(t, s, "alice")
	if _, err := s.RequestJoin(in.Code, "bob"); err != nil {
		t.Fatalf("RequestJoin: %v", err)
	}
	in, err := s.Approve(in.Code, "alice")
	if err != nil {
		t.Fatalf("Approve: %v", err)
	}
	return in
}

// wantErr fails the test unless errors.Is(err, want).
func wantErr(t *testing.T, err, want error) {
	t.Helper()
	if !errors.Is(err, want) {
		t.Fatalf("error = %v, want %v", err, want)
	}
}

func TestDefaultLimitsMatchPlan(t *testing.T) {
	l := DefaultLimits()
	if l.RoomLife != 30*time.Minute || l.CodeLife != 10*time.Minute ||
		l.JoinRequestLife != 60*time.Second || l.MaxRefusals != 3 || l.MaxRooms != 1000 {
		t.Fatalf("DefaultLimits() = %+v, does not match docs/PLAN.md", l)
	}
}

func TestNewStoreRefusesBadLimits(t *testing.T) {
	tests := []struct {
		name   string
		change func(*Limits)
	}{
		{"zero room life", func(l *Limits) { l.RoomLife = 0 }},
		{"negative code life", func(l *Limits) { l.CodeLife = -time.Second }},
		{"code outlives room", func(l *Limits) { l.CodeLife = l.RoomLife + time.Second }},
		{"zero join request life", func(l *Limits) { l.JoinRequestLife = 0 }},
		{"zero refusals", func(l *Limits) { l.MaxRefusals = 0 }},
		{"zero rooms", func(l *Limits) { l.MaxRooms = 0 }},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			l := DefaultLimits()
			tc.change(&l)
			_, err := NewStore(l, nil, nil)
			wantErr(t, err, ErrInvalidLimits)
		})
	}
}

func TestCreateJoinApprove(t *testing.T) {
	s, clock := newTestStore(t)
	start := clock.Now()

	in := mustCreate(t, s, "alice")
	if in.Creator != "alice" || in.Paired || in.Joiner != "" || in.Waiting != "" {
		t.Fatalf("new room = %+v", in)
	}
	if !in.ExpiresAt.Equal(start.Add(30*time.Minute)) || !in.CodeExpiresAt.Equal(start.Add(10*time.Minute)) {
		t.Fatalf("wrong expiry times: %+v", in)
	}
	if in.LogID == "" || strings.Contains(in.LogID, in.Code) {
		t.Fatalf("LogID %q must be set and must not contain the code", in.LogID)
	}

	joined, err := s.RequestJoin(in.Code, "bob")
	if err != nil {
		t.Fatalf("RequestJoin: %v", err)
	}
	if joined.Waiting != "bob" || !joined.WaitingExpiresAt.Equal(start.Add(60*time.Second)) {
		t.Fatalf("after RequestJoin = %+v", joined)
	}

	paired, err := s.Approve(in.Code, "alice")
	if err != nil {
		t.Fatalf("Approve: %v", err)
	}
	if !paired.Paired || paired.Joiner != "bob" || paired.Waiting != "" {
		t.Fatalf("after Approve = %+v", paired)
	}
}

func TestTypedCodeIsForgiving(t *testing.T) {
	s, _ := newTestStore(t)
	in := mustCreate(t, s, "alice")

	typed := strings.ToLower(in.Code[:4]) + "-" + strings.ToLower(in.Code[4:])
	if _, err := s.RequestJoin(typed, "bob"); err != nil {
		t.Fatalf("RequestJoin(%q) for code %q: %v", typed, in.Code, err)
	}
}

func TestCreateGivesDifferentCodes(t *testing.T) {
	s, _ := newTestStore(t)
	a := mustCreate(t, s, "alice")
	b := mustCreate(t, s, "carol")
	if a.Code == b.Code {
		t.Fatalf("two rooms got the same code %q", a.Code)
	}
	if s.Len() != 2 {
		t.Fatalf("Len() = %d, want 2", s.Len())
	}
}

func TestCreateRetriesTakenCode(t *testing.T) {
	same := []byte{1, 1, 1, 1, 1, 1, 1, 1}
	other := []byte{2, 2, 2, 2, 2, 2, 2, 2}
	random := bytes.NewReader(bytes.Join([][]byte{same, same, other}, nil))

	s, err := NewStore(DefaultLimits(), nil, random)
	if err != nil {
		t.Fatal(err)
	}
	first := mustCreate(t, s, "alice")
	second := mustCreate(t, s, "carol")
	if first.Code != "11111111" || second.Code != "22222222" {
		t.Fatalf("codes = %q, %q; want 11111111 then 22222222", first.Code, second.Code)
	}
}

// zeroReader returns zero bytes forever, so every code is "00000000".
type zeroReader struct{}

func (zeroReader) Read(p []byte) (int, error) {
	clear(p)
	return len(p), nil
}

func TestCreateGivesUpAfterTooManyTakenCodes(t *testing.T) {
	s, err := NewStore(DefaultLimits(), nil, zeroReader{})
	if err != nil {
		t.Fatal(err)
	}
	mustCreate(t, s, "alice")
	_, err = s.Create("carol")
	wantErr(t, err, ErrNoFreeCode)
}

func TestCreateReportsRandomFailure(t *testing.T) {
	s, err := NewStore(DefaultLimits(), nil, bytes.NewReader(nil))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create("alice"); err == nil {
		t.Fatal("want an error when randomness runs out")
	}
	if s.Len() != 0 {
		t.Fatalf("a failed Create left %d rooms", s.Len())
	}
}

func TestMaxRooms(t *testing.T) {
	l := DefaultLimits()
	l.MaxRooms = 2
	s, clock := newTestStoreWith(t, l)

	mustCreate(t, s, "a")
	mustCreate(t, s, "b")
	_, err := s.Create("c")
	wantErr(t, err, ErrTooManyRooms)

	// Expired rooms must not count, even before the sweeper runs.
	clock.Advance(l.CodeLife)
	mustCreate(t, s, "c")
	if s.Len() != 1 {
		t.Fatalf("Len() = %d, want 1 (expired rooms cleared)", s.Len())
	}
}

func TestRequestJoinRefusals(t *testing.T) {
	tests := []struct {
		name  string
		setup func(t *testing.T, s *Store) string
		who   DeviceID
		want  error
	}{
		{
			name:  "empty device",
			setup: func(t *testing.T, s *Store) string { return mustCreate(t, s, "alice").Code },
			who:   "",
			want:  ErrEmptyDevice,
		},
		{
			name:  "malformed code",
			setup: func(*testing.T, *Store) string { return "nope" },
			who:   "bob",
			want:  ErrInvalidCode,
		},
		{
			name:  "unknown code",
			setup: func(*testing.T, *Store) string { return "ZZZZZZZZ" },
			who:   "bob",
			want:  ErrNotFound,
		},
		{
			name:  "creator joins own room",
			setup: func(t *testing.T, s *Store) string { return mustCreate(t, s, "alice").Code },
			who:   "alice",
			want:  ErrAlreadyInRoom,
		},
		{
			name: "second joiner while one waits",
			setup: func(t *testing.T, s *Store) string {
				in := mustCreate(t, s, "alice")
				if _, err := s.RequestJoin(in.Code, "bob"); err != nil {
					t.Fatal(err)
				}
				return in.Code
			},
			who:  "eve",
			want: ErrJoinPending,
		},
		{
			name:  "third device after pairing (code used up)",
			setup: func(t *testing.T, s *Store) string { return pairedRoom(t, s).Code },
			who:   "eve",
			want:  ErrRoomFull,
		},
		{
			name:  "joiner asks again after pairing",
			setup: func(t *testing.T, s *Store) string { return pairedRoom(t, s).Code },
			who:   "bob",
			want:  ErrAlreadyInRoom,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			s, _ := newTestStore(t)
			code := tc.setup(t, s)
			_, err := s.RequestJoin(code, tc.who)
			wantErr(t, err, tc.want)
		})
	}
}

func TestJoinRequestLapses(t *testing.T) {
	s, clock := newTestStore(t)
	in := mustCreate(t, s, "alice")
	if _, err := s.RequestJoin(in.Code, "bob"); err != nil {
		t.Fatal(err)
	}

	clock.Advance(60*time.Second - time.Nanosecond)
	if got, _ := s.Find(in.Code); got.Waiting != "bob" {
		t.Fatalf("request gone too early: %+v", got)
	}

	clock.Advance(time.Nanosecond)
	_, err := s.Approve(in.Code, "alice")
	wantErr(t, err, ErrNoJoinRequest)

	// A lapsed request is not a refusal, and someone new may ask.
	if _, err := s.RequestJoin(in.Code, "carol"); err != nil {
		t.Fatalf("new request after lapse: %v", err)
	}
}

func TestOnlyCreatorDecides(t *testing.T) {
	s, _ := newTestStore(t)
	in := mustCreate(t, s, "alice")
	if _, err := s.RequestJoin(in.Code, "bob"); err != nil {
		t.Fatal(err)
	}

	_, err := s.Approve(in.Code, "bob")
	wantErr(t, err, ErrNotCreator)
	_, err = s.Deny(in.Code, "eve")
	wantErr(t, err, ErrNotCreator)
	_, err = s.Approve(in.Code, "")
	wantErr(t, err, ErrEmptyDevice)
}

func TestApproveOrDenyWithNobodyWaiting(t *testing.T) {
	s, _ := newTestStore(t)
	in := mustCreate(t, s, "alice")

	_, err := s.Approve(in.Code, "alice")
	wantErr(t, err, ErrNoJoinRequest)
	_, err = s.Deny(in.Code, "alice")
	wantErr(t, err, ErrNoJoinRequest)
}

func TestRoomClosesAfterMaxRefusals(t *testing.T) {
	s, _ := newTestStore(t)
	in := mustCreate(t, s, "alice")

	for i, joiner := range []DeviceID{"j1", "j2", "j3"} {
		if _, err := s.RequestJoin(in.Code, joiner); err != nil {
			t.Fatalf("request %d: %v", i+1, err)
		}
		closed, err := s.Deny(in.Code, "alice")
		if err != nil {
			t.Fatalf("deny %d: %v", i+1, err)
		}
		wantClosed := i == 2
		if closed != wantClosed {
			t.Fatalf("deny %d: closed = %v, want %v", i+1, closed, wantClosed)
		}
	}

	_, err := s.RequestJoin(in.Code, "j4")
	wantErr(t, err, ErrNotFound)
}

func TestUnpairedRoomEndsWithItsCode(t *testing.T) {
	s, clock := newTestStore(t)
	in := mustCreate(t, s, "alice")

	clock.Advance(10*time.Minute - time.Nanosecond)
	if _, err := s.Find(in.Code); err != nil {
		t.Fatalf("room gone before its code expired: %v", err)
	}

	clock.Advance(time.Nanosecond)
	_, err := s.RequestJoin(in.Code, "bob")
	wantErr(t, err, ErrNotFound)
	if s.Len() != 0 {
		t.Fatalf("expired room still stored")
	}
}

func TestPairedRoomOutlivesCodeButNotRoomLife(t *testing.T) {
	s, clock := newTestStore(t)
	in := pairedRoom(t, s)

	clock.Advance(11 * time.Minute)
	if _, err := s.Find(in.Code); err != nil {
		t.Fatalf("paired room ended with its code: %v", err)
	}

	clock.Advance(19*time.Minute - time.Nanosecond)
	if _, err := s.Find(in.Code); err != nil {
		t.Fatalf("paired room ended early: %v", err)
	}

	clock.Advance(time.Nanosecond)
	_, err := s.Find(in.Code)
	wantErr(t, err, ErrNotFound)
}

func TestLeave(t *testing.T) {
	t.Run("creator closes the room", func(t *testing.T) {
		s, _ := newTestStore(t)
		in := pairedRoom(t, s)
		closed, err := s.Leave(in.Code, "alice")
		if err != nil || !closed {
			t.Fatalf("Leave = %v, %v; want closed", closed, err)
		}
		if s.Len() != 0 {
			t.Fatal("room still stored")
		}
	})
	t.Run("joiner closes the room", func(t *testing.T) {
		s, _ := newTestStore(t)
		in := pairedRoom(t, s)
		closed, err := s.Leave(in.Code, "bob")
		if err != nil || !closed {
			t.Fatalf("Leave = %v, %v; want closed", closed, err)
		}
	})
	t.Run("waiting joiner only drops its request", func(t *testing.T) {
		s, _ := newTestStore(t)
		in := mustCreate(t, s, "alice")
		if _, err := s.RequestJoin(in.Code, "bob"); err != nil {
			t.Fatal(err)
		}
		closed, err := s.Leave(in.Code, "bob")
		if err != nil || closed {
			t.Fatalf("Leave = %v, %v; want open room", closed, err)
		}
		if got, _ := s.Find(in.Code); got.Waiting != "" {
			t.Fatalf("request still waiting: %+v", got)
		}
	})
	t.Run("stranger is refused", func(t *testing.T) {
		s, _ := newTestStore(t)
		in := pairedRoom(t, s)
		_, err := s.Leave(in.Code, "eve")
		wantErr(t, err, ErrNotInRoom)
		if s.Len() != 1 {
			t.Fatal("a stranger closed the room")
		}
	})
}

func TestRemoveExpired(t *testing.T) {
	s, clock := newTestStore(t)
	mustCreate(t, s, "a")
	mustCreate(t, s, "b")
	keep := pairedRoom(t, s)
	mustCreate(t, s, "c")
	clock.Advance(5 * time.Minute)
	fresh := mustCreate(t, s, "d")
	if _, err := s.RequestJoin(fresh.Code, "e"); err != nil {
		t.Fatal(err)
	}

	clock.Advance(5 * time.Minute)
	if got := s.RemoveExpired(); got != 3 {
		t.Fatalf("RemoveExpired() = %d, want 3", got)
	}
	if s.Len() != 2 {
		t.Fatalf("Len() = %d, want 2", s.Len())
	}
	if _, err := s.Find(keep.Code); err != nil {
		t.Fatalf("paired room swept: %v", err)
	}
	got, err := s.Find(fresh.Code)
	if err != nil || got.Waiting != "" {
		t.Fatalf("fresh room = %+v, %v; want kept with its lapsed request dropped", got, err)
	}
}

func TestSweeperRemovesRoomsAndStops(t *testing.T) {
	s, clock := newTestStore(t)
	mustCreate(t, s, "alice")
	clock.Advance(10 * time.Minute)

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		s.RunSweeper(ctx, time.Millisecond)
		close(done)
	}()

	deadline := time.Now().Add(5 * time.Second)
	for s.Len() != 0 {
		if time.Now().After(deadline) {
			cancel()
			t.Fatal("sweeper did not remove the expired room")
		}
		time.Sleep(time.Millisecond)
	}

	cancel()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("sweeper did not stop after cancel")
	}
}

// Without the mutex, "go test -race" reports a data race here.
func TestConcurrentUse(t *testing.T) {
	s, _ := newTestStore(t)
	const workers = 100

	var wg sync.WaitGroup
	errs := make(chan error, workers)

	stopSweeping := make(chan struct{})
	sweeperDone := make(chan struct{})
	go func() {
		defer close(sweeperDone)
		for {
			select {
			case <-stopSweeping:
				return
			default:
				s.RemoveExpired()
				s.Len()
			}
		}
	}()

	for i := range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			creator := DeviceID(fmt.Sprintf("creator-%d", i))
			joiner := creator + "-joiner"

			in, err := s.Create(creator)
			if err == nil {
				_, err = s.RequestJoin(in.Code, joiner)
			}
			if err == nil {
				_, err = s.Approve(in.Code, creator)
			}
			if err == nil {
				_, err = s.Leave(in.Code, joiner)
			}
			if err != nil {
				errs <- err
			}
		}()
	}

	wg.Wait()
	close(stopSweeping)
	<-sweeperDone
	close(errs)
	for err := range errs {
		t.Errorf("worker failed: %v", err)
	}
	if s.Len() != 0 {
		t.Fatalf("Len() = %d after every room was left, want 0", s.Len())
	}
}

// The active-room limit must hold exactly, even when many creates race.
func TestMaxRoomsUnderConcurrentCreates(t *testing.T) {
	l := DefaultLimits()
	l.MaxRooms = 50
	s, _ := newTestStoreWith(t, l)

	const tries = 200
	var (
		wg       sync.WaitGroup
		mu       sync.Mutex
		ok, full int
	)
	for range tries {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := s.Create("someone")
			mu.Lock()
			defer mu.Unlock()
			switch {
			case err == nil:
				ok++
			case errors.Is(err, ErrTooManyRooms):
				full++
			default:
				t.Errorf("unexpected error: %v", err)
			}
		}()
	}
	wg.Wait()

	if ok != 50 || full != tries-50 {
		t.Fatalf("created %d, refused %d; want 50 and %d", ok, full, tries-50)
	}
}
