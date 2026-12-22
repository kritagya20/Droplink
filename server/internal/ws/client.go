package ws

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/netip"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"github.com/kritagya20/droplink/server/internal/limit"
	"github.com/kritagya20/droplink/server/internal/room"
)

// writeTimeout limits how long one message may take to send.
const writeTimeout = 10 * time.Second

// maxQueuedBytes caps memory per browser: a queue full of large signals would otherwise hold 1 MB.
const maxQueuedBytes = 64 * 1024

// outgoing is a message to send; a closeCode above zero closes the connection after it.
type outgoing struct {
	data      []byte
	closeCode websocket.StatusCode
}

// client is one open connection; fields below hub.mu are only touched while it is locked.
type client struct {
	id     room.DeviceID
	ip     netip.Addr
	conn   *websocket.Conn
	log    *slog.Logger
	cancel context.CancelFunc
	out    chan outgoing
	quiet  *time.Timer
	active atomic.Bool
	queued atomic.Int64

	// hub.mu
	code         string
	requestID    string
	rejoined     bool
	ended        bool
	reason       string
	roomTimer    *time.Timer
	requestTimer *time.Timer
}

// send queues a message without waiting; the caller holds hub.mu.
func (c *client) send(msg any) {
	c.queue(msg, 0)
}

// finish queues a last message and closes the connection after it; the caller holds hub.mu.
func (c *client) finish(msg any, code websocket.StatusCode, reason string) {
	if c.ended {
		return
	}
	c.reason = reason
	c.queue(msg, code)
	c.ended = true
}

// fail finishes the connection with a protocol error code; the caller holds hub.mu.
func (c *client) fail(code string, status websocket.StatusCode) {
	c.finish(errorMsg{header: head("error"), Code: code, ConnID: string(c.id)}, status, code)
}

// queue hands a message to writeLoop, or cuts off a browser that does not read.
func (c *client) queue(msg any, code websocket.StatusCode) {
	if c.ended {
		return
	}
	var data []byte
	if msg != nil {
		var err error
		if data, err = json.Marshal(msg); err != nil {
			c.log.Error("encode message", "err", err)
			c.ended, c.reason = true, "server_error"
			c.cancel()
			return
		}
	}
	// Never wait here: one slow browser must not hold up everyone else.
	size := int64(len(data))
	if c.queued.Add(size) <= maxQueuedBytes {
		select {
		case c.out <- outgoing{data: data, closeCode: code}:
			return
		default:
		}
	}
	c.ended, c.reason = true, "not_reading"
	c.cancel()
}

// writeLoop is the only place that writes messages, so they keep their order.
func (c *client) writeLoop(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case m := <-c.out:
			if m.data != nil {
				writeCtx, cancel := context.WithTimeout(ctx, writeTimeout)
				err := c.conn.Write(writeCtx, websocket.MessageText, m.data)
				cancel()
				c.queued.Add(-int64(len(m.data)))
				if err != nil {
					c.cancel()
					return
				}
			}
			if m.closeCode != 0 {
				_ = c.conn.Close(m.closeCode, "") // the browser may already be gone
				c.cancel()
				return
			}
		}
	}
}

// pingLoop sends ping frames, which browsers answer even when the page's own timers are slowed.
func (c *client) pingLoop(ctx context.Context, every time.Duration) {
	ticker := time.NewTicker(every)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if c.active.Load() {
				pingCtx, cancel := context.WithTimeout(ctx, every)
				_ = c.conn.Ping(pingCtx) // the quiet timer handles a missing answer
				cancel()
			}
		}
	}
}

// accept upgrades the request, giving ping and pong frames their own rate limit.
func (h *Hub) accept(c *client, frames *limit.Bucket) *websocket.AcceptOptions {
	tooMany := func() bool {
		if frames.Allow() {
			return false
		}
		h.mu.Lock()
		defer h.mu.Unlock()
		c.fail("too_many_messages", websocket.StatusPolicyViolation)
		return true
	}
	return &websocket.AcceptOptions{
		OriginPatterns: h.cfg.AllowedOrigins,
		OnPingReceived: func(context.Context, []byte) bool { return !tooMany() },
		OnPongReceived: func(context.Context, []byte) {
			if !tooMany() && c.active.Load() {
				c.quiet.Reset(h.cfg.Limits.Silence)
			}
		},
	}
}
