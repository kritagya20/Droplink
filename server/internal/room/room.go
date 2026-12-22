package room

import (
	"crypto/subtle"
	"time"
)

// DeviceID names one connected device.
type DeviceID string

// sameDevice compares IDs in constant time; an empty ID never matches.
func sameDevice(a, b DeviceID) bool {
	return sameSecret(string(a), string(b))
}

// sameSecret compares two secrets in constant time; an empty one never matches.
func sameSecret(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

// member is a device in the room and the token that lets it come back.
type member struct {
	device    DeviceID
	token     string
	nextToken string
}

// hasToken reports whether token is this member's current or not yet confirmed one.
func (m *member) hasToken(token string) bool {
	return sameSecret(token, m.token) || sameSecret(token, m.nextToken)
}

// joinRequest is a joiner waiting for the creator's answer.
type joinRequest struct {
	id        string
	check     string
	device    DeviceID
	expiresAt time.Time
}

// room is one pairing room; only touch it while Store.mu is locked.
type room struct {
	code  string
	logID string

	createdAt     time.Time
	expiresAt     time.Time
	codeExpiresAt time.Time

	creator member
	joiner  member
	waiting *joinRequest

	refusals int
}

// paired reports whether a joiner has been approved.
func (r *room) paired() bool {
	return r.joiner.device != ""
}

// expired reports whether the room has ended; an unpaired room ends with its code.
func (r *room) expired(now time.Time) bool {
	if !now.Before(r.expiresAt) {
		return true
	}
	return !r.paired() && !now.Before(r.codeExpiresAt)
}

// isMember reports whether device is the creator or the approved joiner.
func (r *room) isMember(device DeviceID) bool {
	return sameDevice(device, r.creator.device) || sameDevice(device, r.joiner.device)
}

// dropLapsedRequest forgets a join request that has waited too long.
func (r *room) dropLapsedRequest(now time.Time) {
	if r.waiting != nil && !now.Before(r.waiting.expiresAt) {
		r.waiting = nil
	}
}

// info returns a copy that is safe to read after the lock is released.
func (r *room) info() Info {
	in := Info{
		Code:          r.code,
		LogID:         r.logID,
		Creator:       r.creator.device,
		Joiner:        r.joiner.device,
		Paired:        r.paired(),
		CreatedAt:     r.createdAt,
		ExpiresAt:     r.expiresAt,
		CodeExpiresAt: r.codeExpiresAt,
	}
	if r.waiting != nil {
		in.Waiting = r.waiting.device
		in.RequestID = r.waiting.id
		in.Check = r.waiting.check
		in.WaitingExpiresAt = r.waiting.expiresAt
	}
	return in
}

// Info is a snapshot of a room; changing it does not change the room.
type Info struct {
	Code  string
	LogID string

	Creator DeviceID
	Joiner  DeviceID
	Waiting DeviceID
	Paired  bool

	RequestID string
	Check     string

	CreatedAt        time.Time
	ExpiresAt        time.Time
	CodeExpiresAt    time.Time
	WaitingExpiresAt time.Time
}
