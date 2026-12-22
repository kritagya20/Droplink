package ws

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"net/netip"
	"sync"
	"time"
)

// ipKeyLife is how long one hashing key is used before it is thrown away.
const ipKeyLife = 24 * time.Hour

// ipHasher turns IPs into short hashes for logs, with a key that changes daily.
type ipHasher struct {
	mu      sync.Mutex
	key     [32]byte
	madeAt  time.Time
	hasKey  bool
	nowFunc func() time.Time
}

// newIPHasher returns a hasher; a nil now means the real clock.
func newIPHasher(now func() time.Time) *ipHasher {
	if now == nil {
		now = time.Now
	}
	return &ipHasher{nowFunc: now}
}

// hash returns the same text for the same IP until the key changes.
func (h *ipHasher) hash(ip netip.Addr) string {
	h.mu.Lock()
	now := h.nowFunc()
	if !h.hasKey || now.Sub(h.madeAt) >= ipKeyLife {
		rand.Read(h.key[:])
		h.madeAt, h.hasKey = now, true
	}
	key := h.key
	h.mu.Unlock()

	// A plain hash could be reversed by trying every IPv4 address; a secret key prevents that.
	mac := hmac.New(sha256.New, key[:])
	mac.Write(ip.AsSlice())
	return hex.EncodeToString(mac.Sum(nil)[:8])
}
