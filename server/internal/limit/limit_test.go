package limit

import (
	"errors"
	"net/netip"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

var (
	ipA = netip.MustParseAddr("203.0.113.1")
	ipB = netip.MustParseAddr("203.0.113.2")
)

// clock is a fake clock for single-goroutine tests.
type clock struct{ t time.Time }

func (c *clock) now() time.Time          { return c.t }
func (c *clock) advance(d time.Duration) { c.t = c.t.Add(d) }

func newClock() *clock {
	return &clock{t: time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)}
}

func TestConstructorsRefuseBadLimits(t *testing.T) {
	_, e1 := NewConns(0, 1)
	_, e2 := NewConns(1, -1)
	_, e3 := NewWindow(0, time.Second, nil)
	_, e4 := NewWindow(1, 0, nil)
	_, e5 := NewBucket(0, 1, nil)
	_, e6 := NewBucket(1, 0, nil)
	for i, err := range []error{e1, e2, e3, e4, e5, e6} {
		if !errors.Is(err, ErrInvalid) {
			t.Errorf("case %d: err = %v, want ErrInvalid", i+1, err)
		}
	}
}

func TestConnsPerIP(t *testing.T) {
	c, err := NewConns(20, 2000)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 20 {
		if err := c.Acquire(ipA); err != nil {
			t.Fatalf("connection %d: %v", i+1, err)
		}
	}
	if err := c.Acquire(ipA); !errors.Is(err, ErrIPFull) {
		t.Fatalf("21st connection: err = %v, want ErrIPFull", err)
	}
	if err := c.Acquire(ipB); err != nil {
		t.Fatalf("another ip must not be affected: %v", err)
	}
	c.Release(ipA)
	if err := c.Acquire(ipA); err != nil {
		t.Fatalf("after a release: %v", err)
	}
}

func TestConnsTotal(t *testing.T) {
	c, err := NewConns(1, 2000)
	if err != nil {
		t.Fatal(err)
	}
	ip := netip.MustParseAddr("10.0.0.0")
	for i := range 2000 {
		ip = ip.Next()
		if err := c.Acquire(ip); err != nil {
			t.Fatalf("connection %d: %v", i+1, err)
		}
	}
	if err := c.Acquire(ip.Next()); !errors.Is(err, ErrServerFull) {
		t.Fatalf("connection 2001: err = %v, want ErrServerFull", err)
	}
}

func TestConnsReleaseLeavesNothingBehind(t *testing.T) {
	c, err := NewConns(5, 5)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Acquire(ipA); err != nil {
		t.Fatal(err)
	}
	c.Release(ipA)
	c.Release(ipA)
	if c.Total() != 0 || len(c.perIP) != 0 {
		t.Fatalf("total = %d, tracked ips = %d; want 0 and 0", c.Total(), len(c.perIP))
	}
}

func TestConnsUnderConcurrentUse(t *testing.T) {
	c, err := NewConns(20, 2000)
	if err != nil {
		t.Fatal(err)
	}
	var ok atomic.Int64
	var wg sync.WaitGroup
	for range 200 {
		wg.Go(func() {
			if c.Acquire(ipA) == nil {
				ok.Add(1)
			}
		})
	}
	wg.Wait()
	if ok.Load() != 20 {
		t.Fatalf("%d connections allowed, want exactly 20", ok.Load())
	}
}

func TestWindowIsExact(t *testing.T) {
	c := newClock()
	w, err := NewWindow(10, time.Minute, c.now)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 10 {
		if !w.Allow(ipA) {
			t.Fatalf("attempt %d refused", i+1)
		}
		c.advance(time.Second)
	}
	if w.Allow(ipA) {
		t.Fatal("11th attempt in a minute was allowed")
	}
	if !w.Allow(ipB) {
		t.Fatal("another ip must not be affected")
	}

	c.advance(50*time.Second - time.Nanosecond)
	if w.Allow(ipA) {
		t.Fatal("allowed before the first attempt was a minute old")
	}
	c.advance(time.Nanosecond)
	if !w.Allow(ipA) {
		t.Fatal("refused although the first attempt no longer counts")
	}
	if w.Allow(ipA) {
		t.Fatal("only one place should have opened up")
	}
}

func TestWindowMemoryStaysBounded(t *testing.T) {
	c := newClock()
	w, err := NewWindow(10, time.Minute, c.now)
	if err != nil {
		t.Fatal(err)
	}
	w.maxIPs = 100
	ip := netip.MustParseAddr("10.0.0.0")
	for range 1000 {
		ip = ip.Next()
		w.Allow(ip)
	}
	if len(w.hits) != 100 {
		t.Fatalf("tracking %d ips, want 100", len(w.hits))
	}
	if w.Allow(ipA) {
		t.Fatal("a new ip was allowed while tracking is full")
	}
	c.advance(time.Minute)
	if !w.Allow(ipA) || len(w.hits) != 1 {
		t.Fatalf("old ips not cleared: tracking %d", len(w.hits))
	}
	c.advance(time.Minute)
	w.RemoveOld()
	if len(w.hits) != 0 {
		t.Fatalf("RemoveOld left %d ips", len(w.hits))
	}
}

func TestWindowUnderConcurrentUse(t *testing.T) {
	w, err := NewWindow(10, time.Hour, nil)
	if err != nil {
		t.Fatal(err)
	}
	var ok atomic.Int64
	var wg sync.WaitGroup
	for range 200 {
		wg.Go(func() {
			if w.Allow(ipA) {
				ok.Add(1)
			}
		})
	}
	wg.Wait()
	if ok.Load() != 10 {
		t.Fatalf("%d attempts allowed, want exactly 10", ok.Load())
	}
}

func TestBucketBurstThenRate(t *testing.T) {
	c := newClock()
	b, err := NewBucket(20, 50, c.now)
	if err != nil {
		t.Fatal(err)
	}
	count := func() int {
		n := 0
		for b.Allow() {
			n++
		}
		return n
	}
	if got := count(); got != 50 {
		t.Fatalf("burst allowed %d messages, want 50", got)
	}
	c.advance(time.Second)
	if got := count(); got != 20 {
		t.Fatalf("one second refilled %d messages, want 20", got)
	}
	c.advance(time.Hour)
	if got := count(); got != 50 {
		t.Fatalf("a long wait refilled %d messages, want at most 50", got)
	}
}
