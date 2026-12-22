// Package ws handles WebSocket connections; for now it only echoes messages back.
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

// EchoHandler echoes messages for connections from allowed origins.
type EchoHandler struct {
	allowedOrigins []string
	logger         *slog.Logger
}

// NewEchoHandler returns a handler for origins already checked by the config package.
func NewEchoHandler(allowedOrigins []string, logger *slog.Logger) *EchoHandler {
	return &EchoHandler{allowedOrigins: allowedOrigins, logger: logger}
}

// ServeHTTP checks the origin, upgrades to a WebSocket and echoes until it closes.
func (h *EchoHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// This stops other websites, not scripts, so later limits must still hold.
	origin := r.Header.Get("Origin")
	if !slices.Contains(h.allowedOrigins, origin) {
		h.logger.Warn("ws refused", "reason", "origin_not_allowed")
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}

	// Accept clears the server's HTTP timeouts, so echoLoop sets its own on every read and write.
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		OriginPatterns: h.allowedOrigins,
	})
	if err != nil {
		// Accept has already written an error response to the client.
		h.logger.Warn("ws refused", "reason", "handshake_failed")
		return
	}
	defer conn.CloseNow()

	conn.SetReadLimit(MaxMessageBytes)

	connID := rand.Text()
	logger := h.logger.With("conn", connID)
	logger.Info("ws opened")

	reason := echoLoop(r.Context(), conn)
	logger.Info("ws closed", "reason", reason)
}

// echoLoop sends each message back until the connection ends, and returns the reason.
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

// closeReason maps an error to a fixed word, so logs never contain client data.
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
