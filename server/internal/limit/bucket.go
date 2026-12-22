package limit

import "time"

// Bucket limits one connection's message rate; it is not safe to share between goroutines.
type Bucket struct {
	tokens    float64
	perSecond float64
	burst     float64
	last      time.Time
	now       func() time.Time
}

// NewBucket returns a full bucket; a nil now means the real clock.
func NewBucket(perSecond, burst int, now func() time.Time) (*Bucket, error) {
	if perSecond <= 0 || burst <= 0 {
		return nil, ErrInvalid
	}
	if now == nil {
		now = time.Now
	}
	return &Bucket{tokens: float64(burst), perSecond: float64(perSecond), burst: float64(burst), last: now(), now: now}, nil
}

// Allow spends one token and reports whether there was one to spend.
func (b *Bucket) Allow() bool {
	now := b.now()
	// Tokens refill with time but never above the burst size.
	b.tokens = min(b.burst, b.tokens+now.Sub(b.last).Seconds()*b.perSecond)
	b.last = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}
