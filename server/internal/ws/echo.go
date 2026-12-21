// Package ws handles WebSocket connections.
//
// In Phase 0 it only echoes messages back, to prove a browser on our website
// can reach the live server. Pairing messages replace the echo in Phase 2.
package ws

import (
	"context"
	"crypto/rand"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"github.com/coder/websocket"
)

const (
	// MaxMessageBytes is the largest message a browser may send (16 KB).
	MaxMessageBytes = 16 * 1024
	// SilenceTimeout closes a connection that sends nothing for this long.
	SilenceTimeout = 60 * time.Second
	// writeTimeout limits how long one reply may take to send.
	writeTimeout = 10 * time.Second
)

// EchoHandler accepts WebSocket connections from allowed origins and sends
// every message straight back.
type EchoHandler struct {
	allowedOrigins []string
	logger         *slog.Logger
}

// NewEchoHandler returns a handler that only accepts the given origins.
// Each origin must already be checked and normalized by the config package.
func NewEchoHandler(allowedOrigins []string, logger *slog.Logger) *EchoHandler {
	return &EchoHandler{allowedOrigins: allowedOrigins, logger: logger}
}

// ServeHTTP makes EchoHandler an http.Handler, so it can be registered on a
// route like any other handler.
func (h *EchoHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Check the Origin ourselves first: it must be present and match one of
	// our exact origins. Only browsers send a trustworthy Origin, so this
	// stops other websites, not scripts; later limits must still hold.
	origin := r.Header.Get("Origin")
	if !slices.Contains(h.allowedOrigins, origin) {
		h.logger.Warn("ws refused", "reason", "origin_not_allowed")
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}

	// Accept takes over the network connection ("hijacks" it). Go clears
	// the http.Server's read and write timeouts at that moment, so from here
	// on echoLoop sets its own limit on every read and write.
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		// The library checks the origin again; giving it the same list
		// keeps both checks in agreement.
		OriginPatterns: h.allowedOrigins,
	})
	if err != nil {
		// Accept has already written an error response to the client.
		h.logger.Warn("ws refused", "reason", "handshake_failed")
		return
	}
	// CloseNow runs when this function returns, whatever path it takes.
	defer conn.CloseNow()

	conn.SetReadLimit(MaxMessageBytes)

	connID := rand.Text()
	logger := h.logger.With("conn", connID)
	logger.Info("ws opened")

	reason := echoLoop(r.Context(), conn)
	logger.Info("ws closed", "reason", reason)
}

// echoLoop reads messages and writes each one back until the connection ends.
// It returns a short reason for the log.
func echoLoop(ctx context.Context, conn *websocket.Conn) string {
	for {
		readCtx, cancelRead := context.WithTimeout(ctx, SilenceTimeout)
		msgType, data, err := conn.Read(readCtx)
		cancelRead()
		if err != nil {
			return closeReason(err)
		}

		writeCtx, cancelWrite := context.WithTimeout(ctx, writeTimeout)
		err = conn.Write(writeCtx, msgType, data)
		cancelWrite()
		if err != nil {
			return "write_failed"
		}
	}
}

// closeReason turns a read error into a fixed word, so logs never contain
// error text that could include data from the client.
func closeReason(err error) string {
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "silent_too_long"
	case websocket.CloseStatus(err) == websocket.StatusNormalClosure,
		websocket.CloseStatus(err) == websocket.StatusGoingAway,
		// A browser calling close() without a code sends "no status".
		websocket.CloseStatus(err) == websocket.StatusNoStatusRcvd:
		return "client_closed"
	case websocket.CloseStatus(err) == websocket.StatusMessageTooBig:
		return "message_too_big"
	default:
		return "read_failed"
	}
}
