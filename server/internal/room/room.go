package room

import (
	"crypto/subtle"
	"time"
)

// DeviceID names one connected device.
type DeviceID string

// sameDevice compares IDs in constant time; an empty ID never matches.
func sameDevice(a, b DeviceID) bool {
	if a == "" || b == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

// joinRequest is a joiner waiting for the creator's answer.
type joinRequest struct {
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

	creator DeviceID
	joiner  DeviceID
	waiting *joinRequest

	refusals int
}

// paired reports whether a joiner has been approved.
func (r *room) paired() bool {
	return r.joiner != ""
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
	return sameDevice(device, r.creator) || sameDevice(device, r.joiner)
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
		Creator:       r.creator,
		Joiner:        r.joiner,
		Paired:        r.paired(),
		CreatedAt:     r.createdAt,
		ExpiresAt:     r.expiresAt,
		CodeExpiresAt: r.codeExpiresAt,
	}
	if r.waiting != nil {
		in.Waiting = r.waiting.device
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

	CreatedAt        time.Time
	ExpiresAt        time.Time
	CodeExpiresAt    time.Time
	WaitingExpiresAt time.Time
}
