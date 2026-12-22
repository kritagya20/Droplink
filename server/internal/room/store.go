package room

import (
	"crypto/rand"
	"fmt"
	"io"
	"math/big"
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

// Create makes a new room owned by creator, and returns the creator's rejoin token.
func (s *Store) Create(creator DeviceID) (in Info, token string, err error) {
	if creator == "" {
		return Info{}, "", ErrEmptyDevice
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()

	// Clear expired rooms before refusing, so dead rooms never block a real one.
	if len(s.rooms) >= s.limits.MaxRooms {
		s.removeExpiredLocked(now)
		if len(s.rooms) >= s.limits.MaxRooms {
			return Info{}, "", ErrTooManyRooms
		}
	}

	for range maxCodeAttempts {
		code, err := NewCode(s.random)
		if err != nil {
			return Info{}, "", fmt.Errorf("create room: %w", err)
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
			creator:       member{device: creator, token: rand.Text()},
		}
		s.rooms[code] = r
		return r.info(), r.creator.token, nil
	}
	return Info{}, "", ErrNoFreeCode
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

	check, err := newCheck()
	if err != nil {
		return Info{}, err
	}
	r.waiting = &joinRequest{
		id:        rand.Text(),
		check:     check,
		device:    joiner,
		expiresAt: now.Add(s.limits.JoinRequestLife),
	}
	return r.info(), nil
}

// Approve lets the waiting joiner in, uses up the code, and returns the joiner's rejoin token.
func (s *Store) Approve(code string, creator DeviceID, requestID string) (in Info, token string, err error) {
	c, err := checkInput(code, creator)
	if err != nil {
		return Info{}, "", err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	r, err := s.requestRoomLocked(c, creator, requestID)
	if err != nil {
		return Info{}, "", err
	}
	r.joiner = member{device: r.waiting.device, token: rand.Text()}
	r.waiting = nil
	return r.info(), r.joiner.token, nil
}

// Deny refuses the waiting joiner and closes the room after too many refusals.
func (s *Store) Deny(code string, creator DeviceID, requestID string) (closed bool, err error) {
	c, err := checkInput(code, creator)
	if err != nil {
		return false, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	r, err := s.requestRoomLocked(c, creator, requestID)
	if err != nil {
		return false, err
	}
	r.waiting = nil
	r.refusals++
	if r.refusals >= s.limits.MaxRefusals {
		delete(s.rooms, r.code)
		return true, nil
	}
	return false, nil
}

// Rejoined is what a returning device gets back.
type Rejoined struct {
	Info      Info
	Token     string
	OldDevice DeviceID
}

// Rejoin gives a member's place to its new connection and issues the next token.
func (s *Store) Rejoin(code, token string, device DeviceID) (Rejoined, error) {
	c, err := checkInput(code, device)
	if err != nil {
		return Rejoined{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()

	r, err := s.liveRoomLocked(c, now)
	if err != nil {
		return Rejoined{}, err
	}
	r.dropLapsedRequest(now)

	var m *member
	switch {
	case r.creator.hasToken(token):
		m = &r.creator
	case r.joiner.hasToken(token):
		m = &r.joiner
	default:
		return Rejoined{}, ErrBadToken
	}

	// The used token stays valid until ConfirmRejoin, in case our reply is lost.
	old := m.device
	m.device, m.token, m.nextToken = device, token, rand.Text()
	return Rejoined{Info: r.info(), Token: m.nextToken, OldDevice: old}, nil
}

// ConfirmRejoin ends the old token once the device is known to have the new one.
func (s *Store) ConfirmRejoin(code string, device DeviceID) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, err := s.liveRoomLocked(code, s.now())
	if err != nil {
		return
	}
	for _, m := range []*member{&r.creator, &r.joiner} {
		if sameDevice(device, m.device) && m.nextToken != "" {
			m.token, m.nextToken = m.nextToken, ""
		}
	}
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

// requestRoomLocked finds a live room where device is the creator and requestID is waiting.
func (s *Store) requestRoomLocked(code string, device DeviceID, requestID string) (*room, error) {
	now := s.now()
	r, err := s.liveRoomLocked(code, now)
	if err != nil {
		return nil, err
	}
	if !sameDevice(device, r.creator.device) {
		return nil, ErrNotCreator
	}
	r.dropLapsedRequest(now)
	// Matching the ID stops the creator from answering a request they have not seen.
	if r.waiting == nil || !sameSecret(requestID, r.waiting.id) {
		return nil, ErrNoJoinRequest
	}
	return r, nil
}

// newCheck returns the 3 digits both screens show, so people can see they match.
func newCheck() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000))
	if err != nil {
		return "", fmt.Errorf("make check number: %w", err)
	}
	return fmt.Sprintf("%03d", n), nil
}

// checkInput checks the device ID and returns the normalized code.
func checkInput(typedCode string, device DeviceID) (string, error) {
	if device == "" {
		return "", ErrEmptyDevice
	}
	return NormalizeCode(typedCode)
}
