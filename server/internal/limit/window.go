package limit

import (
	"net/netip"
	"sync"
	"time"
)

// maxTrackedIPs caps memory if an attack comes from a huge number of addresses.
const maxTrackedIPs = 50_000

// Window allows each IP a fixed number of attempts in any period of the given length.
type Window struct {
	mu     sync.Mutex
	hits   map[netip.Addr][]time.Time
	max    int
	period time.Duration
	maxIPs int
	now    func() time.Time
}

// NewWindow returns a window limit; a nil now means the real clock.
func NewWindow(max int, period time.Duration, now func() time.Time) (*Window, error) {
	if max <= 0 || period <= 0 {
		return nil, ErrInvalid
	}
	if now == nil {
		now = time.Now
	}
	return &Window{hits: make(map[netip.Addr][]time.Time), max: max, period: period, maxIPs: maxTrackedIPs, now: now}, nil
}

// Allow records an attempt and reports whether it is within the limit.
func (w *Window) Allow(ip netip.Addr) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	now := w.now()

	recent := w.recentLocked(ip, now)
	if len(recent) >= w.max {
		w.hits[ip] = recent
		return false
	}
	// When full of recent attackers, refuse new addresses rather than run out of memory.
	if _, known := w.hits[ip]; !known && len(w.hits) >= w.maxIPs {
		w.removeOldLocked(now)
		if len(w.hits) >= w.maxIPs {
			return false
		}
	}
	w.hits[ip] = append(recent, now)
	return true
}

// RemoveOld forgets IPs with no recent attempts, to free memory.
func (w *Window) RemoveOld() {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.removeOldLocked(w.now())
}

// removeOldLocked is RemoveOld for callers that already hold the lock.
func (w *Window) removeOldLocked(now time.Time) {
	for ip := range w.hits {
		if len(w.recentLocked(ip, now)) == 0 {
			delete(w.hits, ip)
		}
	}
}

// recentLocked returns the attempts from ip that still count.
func (w *Window) recentLocked(ip netip.Addr, now time.Time) []time.Time {
	hits := w.hits[ip]
	for i, t := range hits {
		if now.Sub(t) < w.period {
			return hits[i:]
		}
	}
	return nil
}
