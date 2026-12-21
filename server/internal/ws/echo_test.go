package ws

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

const allowedOrigin = "https://droplink.example"

// startServer runs the echo handler on a local test server and returns its
// ws:// address. The server stops when the test ends.
func startServer(t *testing.T) string {
	t.Helper()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := httptest.NewServer(NewEchoHandler([]string{allowedOrigin}, logger))
	t.Cleanup(srv.Close)
	return "ws" + strings.TrimPrefix(srv.URL, "http")
}

// dial opens a WebSocket with the given Origin header ("" sends none).
func dial(t *testing.T, url, origin string) (*websocket.Conn, *http.Response, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	t.Cleanup(cancel)
	header := http.Header{}
	if origin != "" {
		header.Set("Origin", origin)
	}
	return websocket.Dial(ctx, url, &websocket.DialOptions{HTTPHeader: header})
}

func TestEchoFromAllowedOrigin(t *testing.T) {
	conn, _, err := dial(t, startServer(t), allowedOrigin)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.CloseNow()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := conn.Write(ctx, websocket.MessageText, []byte("hello")); err != nil {
		t.Fatalf("write: %v", err)
	}
	msgType, got, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if msgType != websocket.MessageText || string(got) != "hello" {
		t.Errorf("got %v %q, want text \"hello\"", msgType, got)
	}
	conn.Close(websocket.StatusNormalClosure, "")
}

func TestRefusesOtherOrigins(t *testing.T) {
	url := startServer(t)
	for _, origin := range []string{
		"",                              // no Origin header (not a browser)
		"https://evil.example",          // another website
		"http://droplink.example",       // right host, wrong scheme
		"https://droplink.example.evil", // look-alike host
	} {
		conn, resp, err := dial(t, url, origin)
		if err == nil {
			conn.CloseNow()
			t.Errorf("Origin %q: connected, want refusal", origin)
			continue
		}
		if resp == nil || resp.StatusCode != http.StatusForbidden {
			t.Errorf("Origin %q: want 403, got %v", origin, resp)
		}
	}
}

// The real server has short HTTP read and write timeouts. A WebSocket must
// outlive them, otherwise every idle connection drops after a few seconds.
func TestOutlivesHTTPServerTimeouts(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := httptest.NewUnstartedServer(NewEchoHandler([]string{allowedOrigin}, logger))
	srv.Config.ReadTimeout = 200 * time.Millisecond
	srv.Config.WriteTimeout = 200 * time.Millisecond
	srv.Start()
	t.Cleanup(srv.Close)

	conn, _, err := dial(t, "ws"+strings.TrimPrefix(srv.URL, "http"), allowedOrigin)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.CloseNow()

	time.Sleep(500 * time.Millisecond) // longer than both server timeouts

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := conn.Write(ctx, websocket.MessageText, []byte("still here")); err != nil {
		t.Fatalf("write: %v", err)
	}
	if _, got, err := conn.Read(ctx); err != nil || string(got) != "still here" {
		t.Fatalf("read = %q, %v; want \"still here\"", got, err)
	}
}

func TestCloseReason(t *testing.T) {
	closeErr := func(code websocket.StatusCode) error {
		return fmt.Errorf("read: %w", websocket.CloseError{Code: code})
	}
	cases := []struct {
		err  error
		want string
	}{
		{context.DeadlineExceeded, "silent_too_long"},
		{closeErr(websocket.StatusNormalClosure), "client_closed"},
		{closeErr(websocket.StatusGoingAway), "client_closed"},
		{closeErr(websocket.StatusNoStatusRcvd), "client_closed"},
		{closeErr(websocket.StatusMessageTooBig), "message_too_big"},
		{errors.New("anything else"), "read_failed"},
	}
	for _, c := range cases {
		if got := closeReason(c.err); got != c.want {
			t.Errorf("closeReason(%v) = %q, want %q", c.err, got, c.want)
		}
	}
}

func TestClosesOnMessageOverLimit(t *testing.T) {
	conn, _, err := dial(t, startServer(t), allowedOrigin)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.CloseNow()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	// One byte over the limit must close the connection.
	tooBig := bytes.Repeat([]byte("a"), MaxMessageBytes+1)
	_ = conn.Write(ctx, websocket.MessageBinary, tooBig) // the server may close before the write finishes

	_, _, err = conn.Read(ctx)
	if got := websocket.CloseStatus(err); got != websocket.StatusMessageTooBig {
		t.Errorf("close status = %v (err %v), want StatusMessageTooBig", got, err)
	}
}

func TestAcceptsMessageAtLimit(t *testing.T) {
	conn, _, err := dial(t, startServer(t), allowedOrigin)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.CloseNow()
	conn.SetReadLimit(MaxMessageBytes) // the client must also accept the echoed reply

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	atLimit := bytes.Repeat([]byte("a"), MaxMessageBytes)
	if err := conn.Write(ctx, websocket.MessageBinary, atLimit); err != nil {
		t.Fatalf("write: %v", err)
	}
	_, got, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if len(got) != MaxMessageBytes {
		t.Errorf("echoed %d bytes, want %d", len(got), MaxMessageBytes)
	}
}
