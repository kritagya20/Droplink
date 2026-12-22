// Package ws pairs browsers over WebSocket, following docs/protocol.md.
package ws

import (
	"context"
	"crypto/rand"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/kritagya20/droplink/server/internal/config"
	"github.com/kritagya20/droplink/server/internal/limit"
	"github.com/kritagya20/droplink/server/internal/room"
)

// MaxMessageBytes is the largest message a browser may send (16 KB).
const MaxMessageBytes = 16 * 1024

// Hub holds every open connection and passes messages between paired devices.
type Hub struct {
	cfg      config.Config
	log      *slog.Logger
	rooms    *room.Store
	conns    *limit.Conns
	newRooms *limit.Window
	joins    *limit.Window
	ips      *ipHasher

	// mu makes each event finish before the next, so both devices see the same order.
	mu       sync.Mutex
	clients  map[room.DeviceID]*client
	stopping bool
	open     sync.WaitGroup
}

// NewHub builds a hub from checked settings.
func NewHub(cfg config.Config, logger *slog.Logger) (*Hub, error) {
	rooms, err := room.NewStore(cfg.Limits.Room, nil, nil)
	if err != nil {
		return nil, err
	}
	conns, err := limit.NewConns(cfg.Limits.ConnsPerIP, cfg.Limits.ConnsTotal)
	if err != nil {
		return nil, err
	}
	newRooms, err := limit.NewWindow(cfg.Limits.NewRoomsPerIP, cfg.Limits.NewRoomsPeriod, nil)
	if err != nil {
		return nil, err
	}
	joins, err := limit.NewWindow(cfg.Limits.JoinsPerIP, cfg.Limits.JoinsPeriod, nil)
	if err != nil {
		return nil, err
	}
	return &Hub{
		cfg: cfg, log: logger, rooms: rooms, conns: conns, newRooms: newRooms, joins: joins,
		ips: newIPHasher(nil), clients: make(map[room.DeviceID]*client),
	}, nil
}

// ServeHTTP refuses bad callers cheaply, then runs one connection until it closes.
func (h *Hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// This stops other websites, not scripts, so the limits below must still hold.
	if !slices.Contains(h.cfg.AllowedOrigins, r.Header.Get("Origin")) {
		h.refuse(w, http.StatusForbidden, "origin_not_allowed")
		return
	}
	ip, err := clientIP(r, h.cfg.LocalDev)
	if err != nil {
		h.refuse(w, http.StatusBadRequest, "no_client_ip")
		return
	}
	if err := h.conns.Acquire(ip); err != nil {
		if errors.Is(err, limit.ErrIPFull) {
			h.refuse(w, http.StatusTooManyRequests, "conns_per_ip", "ip", h.ips.hash(ip))
		} else {
			h.refuse(w, http.StatusServiceUnavailable, "conns_total")
		}
		return
	}
	defer h.conns.Release(ip)

	messages, err1 := limit.NewBucket(h.cfg.Limits.MessagesPerSecond, h.cfg.Limits.MessageBurst, nil)
	frames, err2 := limit.NewBucket(h.cfg.Limits.MessagesPerSecond, h.cfg.Limits.MessageBurst, nil)
	if err := errors.Join(err1, err2); err != nil {
		h.log.Error("message limits", "err", err)
		h.refuse(w, http.StatusInternalServerError, "server_error")
		return
	}

	id := room.DeviceID(rand.Text())
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	c := &client{
		id: id, ip: ip, cancel: cancel, log: h.log.With("conn", string(id)),
		// Room for a full burst of answers before a browser counts as not reading.
		out: make(chan outgoing, h.cfg.Limits.MessageBurst+16),
	}

	if !h.reserve() {
		h.refuse(w, http.StatusServiceUnavailable, "stopping")
		return
	}
	defer h.open.Done()

	conn, err := websocket.Accept(w, r, h.accept(c, frames))
	if err != nil {
		// Accept has already written an error response to the client.
		h.log.Warn("ws refused", "reason", "handshake_failed")
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(MaxMessageBytes)
	c.conn = conn

	h.run(ctx, c, messages)
}

// refuse answers before the WebSocket opens and logs why.
func (h *Hub) refuse(w http.ResponseWriter, status int, reason string, args ...any) {
	h.log.Warn("ws refused", append([]any{"reason", reason}, args...)...)
	http.Error(w, http.StatusText(status), status)
}

// reserve counts a connection in, unless the server is stopping.
func (h *Hub) reserve() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.stopping {
		return false
	}
	h.open.Add(1)
	return true
}

// run reads messages until the connection ends, then tells the other device.
func (h *Hub) run(ctx context.Context, c *client, messages *limit.Bucket) {
	started := time.Now()
	c.log.Info("ws opened", "ip", h.ips.hash(c.ip))

	h.mu.Lock()
	h.clients[c.id] = c
	c.quiet = time.AfterFunc(h.cfg.Limits.FirstMessage, func() { h.onQuiet(c) })
	defer c.quiet.Stop()
	if h.stopping {
		c.fail("server_stopping", websocket.StatusGoingAway)
	}
	h.mu.Unlock()

	var loops sync.WaitGroup
	loops.Go(func() { c.writeLoop(ctx) })
	// Pinging at 25/60 of the silence limit gives a browser two chances to answer.
	loops.Go(func() { c.pingLoop(ctx, h.cfg.Limits.Silence*25/60) })

	readErr := h.readLoop(ctx, c, messages)

	h.mu.Lock()
	if !c.ended {
		c.ended, c.reason = true, closeReason(readErr)
		c.cancel()
	}
	reason := c.reason
	h.dropped(c)
	h.mu.Unlock()

	// If we ended it, writeLoop still has the last message to send.
	loops.Wait()
	c.log.Info("ws closed", "reason", reason, "duration_ms", time.Since(started).Milliseconds())
}

// readLoop handles messages until the connection fails or is finished.
func (h *Hub) readLoop(ctx context.Context, c *client, messages *limit.Bucket) error {
	for {
		kind, data, err := c.conn.Read(ctx)
		if err != nil {
			return err
		}
		if !h.handle(c, kind, data, messages.Allow()) {
			return nil
		}
	}
}

// handle checks and runs one message, and reports whether to keep reading.
func (h *Hub) handle(c *client, kind websocket.MessageType, data []byte, allowed bool) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.ended {
		return false
	}
	// A bug in one message must close one connection, not stop the server.
	defer func() {
		if p := recover(); p != nil {
			c.log.Error("panic while handling a message", "panic", p)
			c.fail("server_error", websocket.StatusInternalError)
		}
	}()

	if !allowed {
		c.fail("too_many_messages", websocket.StatusPolicyViolation)
		return false
	}
	if kind != websocket.MessageText {
		c.fail("bad_message", websocket.StatusPolicyViolation)
		return false
	}
	msg, err := parseMessage(data)
	switch {
	case errors.Is(err, errWrongVersion):
		c.fail("wrong_version", websocket.StatusPolicyViolation)
	case err != nil:
		c.fail("bad_message", websocket.StatusPolicyViolation)
	default:
		h.dispatch(c, msg)
	}
	if !c.ended {
		c.active.Store(true)
		c.quiet.Reset(h.cfg.Limits.Silence)
	}
	return !c.ended
}

// onQuiet closes a connection that has said nothing for too long.
func (h *Hub) onQuiet(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.active.Load() {
		c.fail("silent", websocket.StatusPolicyViolation)
	} else {
		c.fail("too_slow", websocket.StatusPolicyViolation)
	}
}

// RunSweeper frees memory from expired rooms and old attempts until ctx is cancelled.
func (h *Hub) RunSweeper(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			removed := h.rooms.RemoveExpired()
			h.newRooms.RemoveOld()
			h.joins.RemoveOld()
			if conns, rooms := h.conns.Total(), h.rooms.Len(); conns+rooms+removed > 0 {
				h.log.Info("status", "conns", conns, "rooms", rooms, "rooms_removed", removed)
			}
		}
	}
}

// Shutdown tells every browser the server is stopping and waits for them to close.
func (h *Hub) Shutdown(ctx context.Context) error {
	h.mu.Lock()
	h.stopping = true
	for _, c := range h.clients {
		c.fail("server_stopping", websocket.StatusGoingAway)
	}
	h.mu.Unlock()

	done := make(chan struct{})
	go func() {
		h.open.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	for _, c := range h.clients {
		c.cancel()
	}
	return ctx.Err()
}

// closeReason maps an error to a fixed word, so logs never contain client data.
func closeReason(err error) string {
	switch {
	case websocket.CloseStatus(err) == websocket.StatusNormalClosure,
		websocket.CloseStatus(err) == websocket.StatusGoingAway,
		// A browser calling close() without a code sends "no status".
		websocket.CloseStatus(err) == websocket.StatusNoStatusRcvd:
		return "client_closed"
	case errors.Is(err, websocket.ErrMessageTooBig):
		return "message_too_big"
	default:
		return "connection_lost"
	}
}
