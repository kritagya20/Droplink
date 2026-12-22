package room

import (
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"sync"
	"time"
)

// maxCodeAttempts is how many codes Create tries before giving up.
const maxCodeAttempts = 5

// Store holds every live room behind one lock; create it with NewStore.
type Store struct {
	mu    sync.Mutex
	rooms map[string]*room

	limits Limits
	now    func() time.Time
	random io.Reader
}

// NewStore returns an empty store; a nil now or random means the real clock or crypto/rand.
func NewStore(limits Limits, now func() time.Time, random io.Reader) (*Store, error) {
	if err := limits.validate(); err != nil {
		return nil, err
	}
	if now == nil {
		now = time.Now
	}
	if random == nil {
		random = rand.Reader
	}
	return &Store{
		rooms:  make(map[string]*room),
		limits: limits,
		now:    now,
		random: random,
	}, nil
}

// Create makes a new room owned by creator.
func (s *Store) Create(creator DeviceID) (Info, error) {
	if creator == "" {
		return Info{}, ErrEmptyDevice
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()

	// Clear expired rooms before refusing, so dead rooms never block a real one.
	if len(s.rooms) >= s.limits.MaxRooms {
		s.removeExpiredLocked(now)
		if len(s.rooms) >= s.limits.MaxRooms {
			return Info{}, ErrTooManyRooms
		}
	}

	for range maxCodeAttempts {
		code, err := NewCode(s.random)
		if err != nil {
			return Info{}, fmt.Errorf("create room: %w", err)
		}
		if _, taken := s.rooms[code]; taken {
			continue
		}

		r := &room{
			code:          code,
			logID:         rand.Text(),
			createdAt:     now,
			expiresAt:     now.Add(s.limits.RoomLife),
			codeExpiresAt: now.Add(s.limits.CodeLife),
			creator:       creator,
		}
		s.rooms[code] = r
		return r.info(), nil
	}
	return Info{}, ErrNoFreeCode
}

// Find returns the details of a live room.
func (s *Store) Find(typedCode string) (Info, error) {
	code, err := NormalizeCode(typedCode)
	if err != nil {
		return Info{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()

	r, err := s.liveRoomLocked(code, now)
	if err != nil {
		return Info{}, err
	}
	r.dropLapsedRequest(now)
	return r.info(), nil
}

// RequestJoin puts joiner in line for the creator's approval.
func (s *Store) RequestJoin(typedCode string, joiner DeviceID) (Info, error) {
	code, err := checkInput(typedCode, joiner)
	if err != nil {
		return Info{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()

	r, err := s.liveRoomLocked(code, now)
	if err != nil {
		return Info{}, err
	}
	r.dropLapsedRequest(now)

	// The order decides which error wins when several apply.
	switch {
	case r.isMember(joiner):
		return Info{}, ErrAlreadyInRoom
	case r.paired():
		return Info{}, ErrRoomFull
	case r.waiting != nil:
		return Info{}, ErrJoinPending
	}

	r.waiting = &joinRequest{
		device:    joiner,
		expiresAt: now.Add(s.limits.JoinRequestLife),
	}
	return r.info(), nil
}

// Approve lets the waiting joiner in and uses up the code.
func (s *Store) Approve(code string, creator DeviceID) (Info, error) {
	c, err := checkInput(code, creator)
	if err != nil {
		return Info{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	r, err := s.creatorRoomLocked(c, creator, s.now())
	if err != nil {
		return Info{}, err
	}
	if r.waiting == nil {
		return Info{}, ErrNoJoinRequest
	}
	r.joiner = r.waiting.device
	r.waiting = nil
	return r.info(), nil
}

// Deny refuses the waiting joiner and closes the room after too many refusals.
func (s *Store) Deny(code string, creator DeviceID) (closed bool, err error) {
	c, err := checkInput(code, creator)
	if err != nil {
		return false, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	r, err := s.creatorRoomLocked(c, creator, s.now())
	if err != nil {
		return false, err
	}
	if r.waiting == nil {
		return false, ErrNoJoinRequest
	}
	r.waiting = nil
	r.refusals++
	if r.refusals >= s.limits.MaxRefusals {
		delete(s.rooms, r.code)
		return true, nil
	}
	return false, nil
}

// Leave closes the room if a member leaves, or drops the request if the waiting joiner does.
func (s *Store) Leave(code string, device DeviceID) (closed bool, err error) {
	c, err := checkInput(code, device)
	if err != nil {
		return false, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()

	r, err := s.liveRoomLocked(c, now)
	if err != nil {
		return false, err
	}
	r.dropLapsedRequest(now)

	switch {
	case r.isMember(device):
		delete(s.rooms, r.code)
		return true, nil
	case r.waiting != nil && sameDevice(device, r.waiting.device):
		r.waiting = nil
		return false, nil
	}
	return false, ErrNotInRoom
}

// Len counts stored rooms, including expired ones not swept yet.
func (s *Store) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.rooms)
}

// RemoveExpired deletes expired rooms and returns how many it removed.
func (s *Store) RemoveExpired() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.removeExpiredLocked(s.now())
}

// RunSweeper removes expired rooms every interval until ctx is cancelled.
func (s *Store) RunSweeper(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.RemoveExpired()
		}
	}
}

// liveRoomLocked finds a room and deletes it if expired, so an old code never works between sweeps.
func (s *Store) liveRoomLocked(code string, now time.Time) (*room, error) {
	r, ok := s.rooms[code]
	if !ok {
		return nil, ErrNotFound
	}
	if r.expired(now) {
		delete(s.rooms, code)
		return nil, ErrNotFound
	}
	return r, nil
}

// removeExpiredLocked deletes expired rooms and drops lapsed join requests.
func (s *Store) removeExpiredLocked(now time.Time) int {
	removed := 0
	for code, r := range s.rooms {
		if r.expired(now) {
			delete(s.rooms, code)
			removed++
			continue
		}
		r.dropLapsedRequest(now)
	}
	return removed
}

// creatorRoomLocked finds a live room and checks that device is its creator.
func (s *Store) creatorRoomLocked(code string, device DeviceID, now time.Time) (*room, error) {
	r, err := s.liveRoomLocked(code, now)
	if err != nil {
		return nil, err
	}
	if !sameDevice(device, r.creator) {
		return nil, ErrNotCreator
	}
	r.dropLapsedRequest(now)
	return r, nil
}

// checkInput checks the device ID and returns the normalized code.
func checkInput(typedCode string, device DeviceID) (string, error) {
	if device == "" {
		return "", ErrEmptyDevice
	}
	return NormalizeCode(typedCode)
}
