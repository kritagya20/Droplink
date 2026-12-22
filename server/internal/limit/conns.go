package limit

import (
	"errors"
	"net/netip"
	"sync"
)

var (
	// ErrServerFull means the server is at its total connection limit.
	ErrServerFull = errors.New("too many open connections")
	// ErrIPFull means this IP is at its own connection limit.
	ErrIPFull = errors.New("too many open connections from this ip")
)

// Conns counts open connections in total and per IP.
type Conns struct {
	mu       sync.Mutex
	perIP    map[netip.Addr]int
	total    int
	maxPerIP int
	maxTotal int
}

// NewConns returns a counter with the given limits.
func NewConns(maxPerIP, maxTotal int) (*Conns, error) {
	if maxPerIP <= 0 || maxTotal <= 0 {
		return nil, ErrInvalid
	}
	return &Conns{perIP: make(map[netip.Addr]int), maxPerIP: maxPerIP, maxTotal: maxTotal}, nil
}

// Acquire takes a place for ip; call Release once when the connection ends.
func (c *Conns) Acquire(ip netip.Addr) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.total >= c.maxTotal {
		return ErrServerFull
	}
	if c.perIP[ip] >= c.maxPerIP {
		return ErrIPFull
	}
	c.total++
	c.perIP[ip]++
	return nil
}

// Release gives back a place taken by Acquire.
func (c *Conns) Release(ip netip.Addr) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.perIP[ip] == 0 {
		return
	}
	c.total--
	c.perIP[ip]--
	// Delete empty entries, or the map would grow with every new visitor.
	if c.perIP[ip] == 0 {
		delete(c.perIP, ip)
	}
}

// Total returns how many connections are open.
func (c *Conns) Total() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.total
}
