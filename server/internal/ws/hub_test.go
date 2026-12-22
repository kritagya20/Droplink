package ws

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/kritagya20/droplink/server/internal/config"
)

const allowedOrigin = "https://droplink.example"

// safeBuffer collects log lines from many goroutines.
type safeBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *safeBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *safeBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

// clear forgets the lines so far.
func (s *safeBuffer) clear() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.b = bytes.Buffer{}
}

// testServer is a running hub with its address and logs.
type testServer struct {
	hub  *Hub
	url  string
	logs *safeBuffer
}

// startHub runs a hub; change adjusts its settings first.
func startHub(t *testing.T, change func(*config.Config)) testServer {
	t.Helper()
	cfg := config.Config{AllowedOrigins: []string{allowedOrigin}, NewRoomsEnabled: true, Limits: config.DefaultLimits()}
	if change != nil {
		change(&cfg)
	}
	logs := &safeBuffer{}
	hub, err := NewHub(cfg, slog.New(slog.NewJSONHandler(logs, nil)))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewUnstartedServer(hub)
	// Short HTTP timeouts prove that a WebSocket outlives them.
	srv.Config.ReadTimeout = 300 * time.Millisecond
	srv.Config.WriteTimeout = 300 * time.Millisecond
	srv.Start()
	t.Cleanup(srv.Close)
	return testServer{hub: hub, url: "ws" + strings.TrimPrefix(srv.URL, "http"), logs: logs}
}

// device is a test browser.
type device struct {
	t    *testing.T
	conn *websocket.Conn
}

// dial opens a connection with the given origin and client IP.
func (s testServer) dial(t *testing.T, origin, ip string) (*websocket.Conn, *http.Response, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	header := http.Header{}
	if origin != "" {
		header.Set("Origin", origin)
	}
	if ip != "" {
		header.Set(clientIPHeader, ip)
	}
	return websocket.Dial(ctx, s.url, &websocket.DialOptions{HTTPHeader: header})
}

// connect opens a device or stops the test.
func (s testServer) connect(t *testing.T, ip string) *device {
	t.Helper()
	conn, _, err := s.dial(t, allowedOrigin, ip)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(func() { conn.CloseNow() })
	return &device{t: t, conn: conn}
}

// send writes one message, given as type and field pairs.
func (d *device) send(kind string, pairs ...string) {
	d.t.Helper()
	msg := map[string]any{"v": 1, "type": kind}
	for i := 0; i < len(pairs); i += 2 {
		msg[pairs[i]] = pairs[i+1]
	}
	data, err := json.Marshal(msg)
	if err != nil {
		d.t.Fatal(err)
	}
	d.sendRaw(string(data))
}

// sendRaw writes text exactly as given.
func (d *device) sendRaw(text string) {
	d.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := d.conn.Write(ctx, websocket.MessageText, []byte(text)); err != nil {
		d.t.Fatalf("send: %v", err)
	}
}

// want reads the next message and checks its type.
func (d *device) want(kind string) map[string]any {
	d.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, data, err := d.conn.Read(ctx)
	if err != nil {
		d.t.Fatalf("waiting for %q: %v", kind, err)
	}
	var msg map[string]any
	if err := json.Unmarshal(data, &msg); err != nil {
		d.t.Fatal(err)
	}
	if msg["type"] != kind || msg["v"] != float64(1) {
		d.t.Fatalf("got %s, want type %q", data, kind)
	}
	return msg
}

// wantError reads an error message with the given code.
func (d *device) wantError(code string) {
	d.t.Helper()
	msg := d.want("error")
	if msg["code"] != code || msg["conn_id"] == "" {
		d.t.Fatalf("error = %v, want code %q", msg, code)
	}
}

// wantClosed checks that the connection ends with the given code.
func (d *device) wantClosed(code websocket.StatusCode) {
	d.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, data, err := d.conn.Read(ctx)
	if got := websocket.CloseStatus(err); got != code {
		d.t.Fatalf("got message %q, close %v (%v); want close %v", data, got, err, code)
	}
}

// wantRefused checks for an error followed by a policy close.
func (d *device) wantRefused(code string) {
	d.t.Helper()
	d.wantError(code)
	d.wantClosed(websocket.StatusPolicyViolation)
}

// pair creates a room with two devices and returns them with their tokens.
func (s testServer) pair(t *testing.T) (alice, bob *device, code, aliceToken, bobToken string) {
	t.Helper()
	alice, bob = s.connect(t, "203.0.113.1"), s.connect(t, "203.0.113.2")
	alice.send("create")
	created := alice.want("created")
	code = created["code"].(string)
	bob.send("join", "code", code)
	bob.want("join_waiting")
	alice.send("approve", "request_id", alice.want("join_request")["request_id"].(string))
	alice.want("joined")
	return alice, bob, code, created["token"].(string), bob.want("joined")["token"].(string)
}

func TestPairing(t *testing.T) {
	s := startHub(t, nil)
	alice, bob := s.connect(t, "203.0.113.1"), s.connect(t, "203.0.113.2")

	alice.send("create")
	created := alice.want("created")
	if created["code_expires_in"].(float64) < 598 || created["room_expires_in"].(float64) < 1798 {
		t.Fatalf("created = %v", created)
	}
	code := created["code"].(string)

	time.Sleep(400 * time.Millisecond) // longer than the HTTP server's timeouts

	bob.send("join", "code", strings.ToLower(code[:4])+"-"+code[4:])
	waiting, request := bob.want("join_waiting"), alice.want("join_request")
	if waiting["check"] != request["check"] || len(waiting["check"].(string)) != 3 {
		t.Fatalf("check numbers differ: %v and %v", waiting["check"], request["check"])
	}
	if waiting["peer_online"] != true {
		t.Fatal("the creator is online")
	}

	alice.send("approve", "request_id", request["request_id"].(string))
	if a, b := alice.want("joined"), bob.want("joined"); a["role"] != "creator" || a["token"] != "" ||
		b["role"] != "joiner" || len(b["token"].(string)) != secretLength {
		t.Fatalf("joined = %v and %v", a, b)
	}

	alice.send("ping")
	alice.want("pong")

	third := s.connect(t, "203.0.113.3")
	third.send("join", "code", code)
	third.wantRefused("room_not_found")

	bob.send("leave")
	bob.wantClosed(websocket.StatusNormalClosure)
	alice.want("peer_left")
	alice.wantClosed(websocket.StatusNormalClosure)
	if s.hub.rooms.Len() != 0 {
		t.Fatal("the room is still stored")
	}
}

func TestDenyThreeTimesClosesTheRoom(t *testing.T) {
	s := startHub(t, nil)
	alice := s.connect(t, "203.0.113.1")
	alice.send("create")
	code := alice.want("created")["code"].(string)
	for range 3 {
		joiner := s.connect(t, "203.0.113.2")
		joiner.send("join", "code", code)
		joiner.want("join_waiting")
		alice.send("deny", "request_id", alice.want("join_request")["request_id"].(string))
		joiner.want("denied")
		joiner.wantClosed(websocket.StatusNormalClosure)
	}
	alice.wantError("room_closed")
	alice.wantClosed(websocket.StatusNormalClosure)
}

func TestSecondJoinerIsTurnedAway(t *testing.T) {
	s := startHub(t, nil)
	alice, bob, eve := s.connect(t, "203.0.113.1"), s.connect(t, "203.0.113.2"), s.connect(t, "203.0.113.3")
	alice.send("create")
	code := alice.want("created")["code"].(string)
	bob.send("join", "code", code)
	bob.want("join_waiting")
	eve.send("join", "code", code)
	eve.wantRefused("room_busy")
}

func TestWaitingJoinerLeaves(t *testing.T) {
	for _, how := range []string{"leave", "drop"} {
		t.Run(how, func(t *testing.T) {
			s := startHub(t, nil)
			alice, bob := s.connect(t, "203.0.113.1"), s.connect(t, "203.0.113.2")
			alice.send("create")
			code := alice.want("created")["code"].(string)
			bob.send("join", "code", code)
			bob.want("join_waiting")
			id := alice.want("join_request")["request_id"].(string)
			if how == "leave" {
				bob.send("leave")
			} else {
				bob.conn.CloseNow()
			}
			if got := alice.want("request_ended")["request_id"]; got != id {
				t.Fatalf("ended request %v, want %v", got, id)
			}
			// Pressing Approve at this moment must not cost the creator the room.
			alice.send("approve", "request_id", id)
			alice.wantError("request_gone")
			again := s.connect(t, "203.0.113.2")
			again.send("join", "code", code)
			again.want("join_waiting")
			alice.want("join_request")
		})
	}
}

func TestCreatorLeavingEndsTheRequest(t *testing.T) {
	s := startHub(t, nil)
	alice, bob := s.connect(t, "203.0.113.1"), s.connect(t, "203.0.113.2")
	alice.send("create")
	bob.send("join", "code", alice.want("created")["code"].(string))
	bob.want("join_waiting")
	alice.want("join_request")
	alice.send("leave")
	bob.want("peer_left")
	bob.wantClosed(websocket.StatusNormalClosure)
}

// The most common phone case: the creator switches to a chat app to send the code.
func TestCreatorDropsAndComesBack(t *testing.T) {
	s := startHub(t, nil)
	alice := s.connect(t, "203.0.113.1")
	alice.send("create")
	created := alice.want("created")
	code, token := created["code"].(string), created["token"].(string)
	alice.conn.CloseNow()
	waitFor(t, func() bool { return s.hub.conns.Total() == 0 })

	bob := s.connect(t, "203.0.113.2")
	bob.send("join", "code", code)
	if bob.want("join_waiting")["peer_online"] != false {
		t.Fatal("the creator is away")
	}

	back := s.connect(t, "198.51.100.9")
	back.send("rejoin", "code", code, "token", token)
	if got := back.want("rejoined"); got["role"] != "creator" || got["paired"] != false || got["peer_online"] != true {
		t.Fatalf("rejoined = %v", got)
	}
	request := back.want("join_request")
	if bob.want("peer_status")["online"] != true {
		t.Fatal("bob was not told the creator is back")
	}
	back.send("approve", "request_id", request["request_id"].(string))
	back.want("joined")
	bob.want("joined")
}

func TestRejoinWhilePaired(t *testing.T) {
	s := startHub(t, nil)
	alice, bob, code, _, bobToken := s.pair(t)
	bob.conn.CloseNow()
	if alice.want("peer_status")["online"] != false {
		t.Fatal("alice was not told bob dropped")
	}

	back := s.connect(t, "203.0.113.2")
	back.send("rejoin", "code", code, "token", bobToken)
	next := back.want("rejoined")["token"].(string)
	alice.want("peer_status")
	back.send("ping")
	back.want("pong")

	thief := s.connect(t, "203.0.113.66")
	thief.send("rejoin", "code", code, "token", bobToken)
	thief.wantRefused("room_not_found")

	// The old connection may still look open; the newest one wins, without a false "offline".
	newest := s.connect(t, "203.0.113.2")
	newest.send("rejoin", "code", code, "token", next)
	newest.want("rejoined")
	back.wantError("replaced")
	back.wantClosed(websocket.StatusNormalClosure)
	if alice.want("peer_status")["online"] != true {
		t.Fatal("bob should be online")
	}
	// Wait for the replaced and refused connections to finish closing before checking for a false alarm.
	waitFor(t, func() bool { return s.hub.conns.Total() == 2 })
	alice.send("ping")
	alice.want("pong")
}

func TestWrongStep(t *testing.T) {
	s := startHub(t, nil)
	for _, kind := range []string{"approve", "deny", "ping", "leave"} {
		d := s.connect(t, "203.0.113.1")
		if kind == "approve" || kind == "deny" {
			d.send(kind, "request_id", testSecret)
		} else {
			d.send(kind)
		}
		d.wantRefused("wrong_step")
	}

	creator := s.connect(t, "203.0.113.1")
	creator.send("create")
	code := creator.want("created")["code"].(string)
	joiner := s.connect(t, "203.0.113.2")
	joiner.send("join", "code", code)
	joiner.want("join_waiting")
	id := creator.want("join_request")["request_id"].(string)
	joiner.send("approve", "request_id", id) // the joiner tries to let itself in
	joiner.wantRefused("wrong_step")

	creator.want("request_ended")
	creator.send("create")
	creator.wantRefused("wrong_step")

	alice, _, _, _, _ := s.pair(t)
	alice.send("approve", "request_id", testSecret)
	alice.wantRefused("wrong_step")
}

func TestBadMessagesCloseTheConnection(t *testing.T) {
	s := startHub(t, nil)
	for text, code := range map[string]string{
		`hello`:                                "bad_message",
		`{"v":1,"type":"create","x":"y"}`:      "bad_message",
		`{"v":2,"type":"create"}`:              "wrong_version",
		`{"v":1,"type":"join","code":"short"}`: "invalid_code",
	} {
		d := s.connect(t, "203.0.113.1")
		d.sendRaw(text)
		d.wantRefused(code)
	}
	d := s.connect(t, "203.0.113.1")
	if err := d.conn.Write(context.Background(), websocket.MessageBinary, []byte(`{"v":1,"type":"create"}`)); err != nil {
		t.Fatal(err)
	}
	d.wantRefused("bad_message")
}

func TestMessageSize(t *testing.T) {
	s := startHub(t, nil)
	base := `{"v":1,"type":"create"}`
	atLimit := s.connect(t, "203.0.113.1")
	atLimit.sendRaw(base + strings.Repeat(" ", MaxMessageBytes-len(base)))
	atLimit.want("created")

	over := s.connect(t, "203.0.113.1")
	over.sendRaw(base + strings.Repeat(" ", MaxMessageBytes-len(base)+1))
	over.wantClosed(websocket.StatusMessageTooBig)
}

func TestRefusedBeforeOpening(t *testing.T) {
	s := startHub(t, nil)
	for _, tc := range []struct {
		origin, ip string
		want       int
	}{
		{"", "203.0.113.1", http.StatusForbidden},
		{"https://evil.example", "203.0.113.1", http.StatusForbidden},
		{"http://droplink.example", "203.0.113.1", http.StatusForbidden},
		{"https://droplink.example.evil", "203.0.113.1", http.StatusForbidden},
		{allowedOrigin, "", http.StatusBadRequest},
		{allowedOrigin, "not-an-ip", http.StatusBadRequest},
	} {
		conn, resp, err := s.dial(t, tc.origin, tc.ip)
		if err == nil {
			conn.CloseNow()
			t.Errorf("%q from %q: connected", tc.origin, tc.ip)
			continue
		}
		if resp == nil || resp.StatusCode != tc.want {
			t.Errorf("%q from %q: got %v, want %d", tc.origin, tc.ip, resp, tc.want)
		}
	}
}

func TestConnectionLimits(t *testing.T) {
	s := startHub(t, func(c *config.Config) { c.Limits.ConnsTotal = 21 })
	var first *device
	for range 20 {
		first = s.connect(t, "203.0.113.1")
	}
	if _, resp, err := s.dial(t, allowedOrigin, "203.0.113.1"); err == nil || resp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("21st connection from one IP: %v, %v", resp, err)
	}
	s.connect(t, "203.0.113.2")
	if _, resp, err := s.dial(t, allowedOrigin, "203.0.113.3"); err == nil || resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("22nd connection in total: %v, %v", resp, err)
	}
	first.conn.CloseNow()
	waitFor(t, func() bool { return s.hub.conns.Total() == 20 })
	s.connect(t, "203.0.113.1")
}

func TestJoinAttemptLimit(t *testing.T) {
	s := startHub(t, nil)
	for i := range 11 {
		d := s.connect(t, "203.0.113.1")
		if i%2 == 0 {
			d.send("join", "code", "ZZZZZZZZ")
		} else {
			d.send("rejoin", "code", "ZZZZZZZZ", "token", testSecret)
		}
		if i < 10 {
			d.wantRefused("room_not_found")
		} else {
			d.wantRefused("too_many_joins")
		}
	}
}

func TestNewRoomLimits(t *testing.T) {
	s := startHub(t, func(c *config.Config) { c.Limits.Room.MaxRooms = 11 })
	for range 10 {
		d := s.connect(t, "203.0.113.1")
		d.send("create")
		d.want("created")
	}
	d := s.connect(t, "203.0.113.1")
	d.send("create")
	d.wantRefused("too_many_new_rooms")

	d = s.connect(t, "203.0.113.2")
	d.send("create")
	d.want("created")
	d = s.connect(t, "203.0.113.3")
	d.send("create")
	d.wantError("server_full")
	d.wantClosed(websocket.StatusTryAgainLater)
}

func TestNewRoomsSwitchStopsOnlyNewRooms(t *testing.T) {
	s := startHub(t, func(c *config.Config) { c.NewRoomsEnabled = false })
	d := s.connect(t, "203.0.113.1")
	d.send("create")
	d.wantError("new_rooms_off")
	d.wantClosed(websocket.StatusTryAgainLater)
	d = s.connect(t, "203.0.113.1")
	d.send("join", "code", "ZZZZZZZZ")
	d.wantRefused("room_not_found")
}

func TestMessageRateLimit(t *testing.T) {
	s := startHub(t, func(c *config.Config) { c.Limits.MessagesPerSecond = 1 })
	d := s.connect(t, "203.0.113.1")
	d.send("create")
	d.want("created")
	for range 49 {
		d.send("ping")
	}
	for range 49 {
		d.want("pong")
	}
	d.send("ping")
	d.send("ping")
	msg := d.next()
	if msg["type"] == "pong" { // one token may have refilled during the burst
		msg = d.next()
	}
	if msg["code"] != "too_many_messages" {
		t.Fatalf("got %v, want too_many_messages", msg)
	}
	d.wantClosed(websocket.StatusPolicyViolation)
}

// next reads any message.
func (d *device) next() map[string]any {
	d.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, data, err := d.conn.Read(ctx)
	if err != nil {
		d.t.Fatal(err)
	}
	var msg map[string]any
	if err := json.Unmarshal(data, &msg); err != nil {
		d.t.Fatal(err)
	}
	return msg
}

func TestPingFrameFloodIsCutOff(t *testing.T) {
	s := startHub(t, nil)
	d := s.connect(t, "203.0.113.1")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for range 200 {
		go d.conn.Ping(ctx)
	}
	d.wantRefused("too_many_messages")
}

func TestQuietConnections(t *testing.T) {
	s := startHub(t, func(c *config.Config) {
		c.Limits.FirstMessage = 300 * time.Millisecond
		c.Limits.Silence = 600 * time.Millisecond
	})
	slow := s.connect(t, "203.0.113.1")
	slow.wantRefused("too_slow")

	// This client reads, so it answers ping frames like a hidden browser tab would.
	alive := s.connect(t, "203.0.113.1")
	alive.send("create")
	alive.want("created")
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	if _, data, err := alive.conn.Read(ctx); ctx.Err() == nil {
		t.Fatalf("a connection that answers pings was closed: %s %v", data, err)
	}

	// This one never reads, like a frozen phone, so it answers nothing.
	frozen := s.connect(t, "203.0.113.2")
	frozen.send("create")
	time.Sleep(time.Second)
	frozen.want("created")
	frozen.wantRefused("silent")
}

func TestTimeRunsOut(t *testing.T) {
	t.Run("request", func(t *testing.T) {
		s := startHub(t, func(c *config.Config) { c.Limits.Room.JoinRequestLife = 200 * time.Millisecond })
		alice, bob := s.connect(t, "203.0.113.1"), s.connect(t, "203.0.113.2")
		alice.send("create")
		bob.send("join", "code", alice.want("created")["code"].(string))
		bob.want("join_waiting")
		alice.want("join_request")
		bob.wantError("request_expired")
		bob.wantClosed(websocket.StatusNormalClosure)
		alice.want("request_ended")
	})
	t.Run("unused code, with someone waiting", func(t *testing.T) {
		s := startHub(t, func(c *config.Config) { c.Limits.Room.CodeLife = 300 * time.Millisecond })
		alice, bob := s.connect(t, "203.0.113.1"), s.connect(t, "203.0.113.2")
		alice.send("create")
		bob.send("join", "code", alice.want("created")["code"].(string))
		bob.want("join_waiting")
		alice.want("join_request")
		bob.wantError("room_expired")
		if msg := alice.next(); msg["type"] == "request_ended" {
			alice.wantError("room_expired")
		} else if msg["code"] != "room_expired" {
			t.Fatalf("alice got %v", msg)
		}
	})
	t.Run("paired room", func(t *testing.T) {
		s := startHub(t, func(c *config.Config) {
			c.Limits.Room.CodeLife = 300 * time.Millisecond
			c.Limits.Room.RoomLife = 700 * time.Millisecond
		})
		alice, bob, _, _, _ := s.pair(t)
		time.Sleep(350 * time.Millisecond)
		alice.send("ping")
		alice.want("pong") // still open after the code's time
		alice.next()
		bob.next()
		if s.hub.rooms.Len() != 0 {
			t.Fatal("the room outlived its time")
		}
	})
}

func TestShutdownTellsEveryone(t *testing.T) {
	s := startHub(t, nil)
	alice, bob, _, _, _ := s.pair(t)
	done := make(chan error, 1)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		done <- s.hub.Shutdown(ctx)
	}()
	for _, d := range []*device{alice, bob} {
		d.wantError("server_stopping")
		d.wantClosed(websocket.StatusGoingAway)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if _, resp, err := s.dial(t, allowedOrigin, "203.0.113.5"); err == nil || resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("connected while stopping: %v, %v", resp, err)
	}
}

func TestShutdownDoesNotWaitForeverForABrowser(t *testing.T) {
	s := startHub(t, nil)
	s.connect(t, "203.0.113.1") // never reads, so it never answers the close
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	if err := s.hub.Shutdown(ctx); err == nil {
		t.Fatal("want a timeout error")
	}
	waitFor(t, func() bool { return s.hub.conns.Total() == 0 })
}

func TestLogsHoldNothingPrivate(t *testing.T) {
	s := startHub(t, nil)
	alice, bob, code, aliceToken, bobToken := s.pair(t)
	bad := s.connect(t, "203.0.113.77")
	bad.sendRaw(`{"v":1,"type":"SECRET-TEXT"}`)
	bad.wantRefused("bad_message")
	bob.conn.CloseNow()
	alice.want("peer_status")
	back := s.connect(t, "203.0.113.2")
	back.send("rejoin", "code", code, "token", bobToken)
	next := back.want("rejoined")["token"].(string)
	back.send("leave")
	back.wantClosed(websocket.StatusNormalClosure)
	waitFor(t, func() bool { return s.hub.conns.Total() == 0 || strings.Contains(s.logs.String(), `"reason":"left"`) })

	logs := s.logs.String()
	for name, secret := range map[string]string{
		"code": code, "creator token": aliceToken, "joiner token": bobToken, "new token": next,
		"client text": "SECRET-TEXT", "ip": "203.0.113",
	} {
		if strings.Contains(logs, secret) {
			t.Errorf("logs contain the %s", name)
		}
	}
	for _, event := range []string{"ws opened", "room created", "join requested", "paired", "rejoined", "ws closed"} {
		if !strings.Contains(logs, event) {
			t.Errorf("logs miss %q", event)
		}
	}
}

func TestSignal(t *testing.T) {
	s := startHub(t, nil)
	alice, bob, _, _, _ := s.pair(t)
	const secretText = "a=fingerprint:SECRET <tag> & \u2028 \r\n"
	for _, kind := range []string{"offer", "answer", "candidate"} {
		alice.send("signal", "kind", kind, "data", secretText)
		if got := bob.want("signal"); got["kind"] != kind || got["data"] != secretText {
			t.Fatalf("forwarded %v", got)
		}
	}
	bob.send("signal", "kind", "answer", "data", "from bob")
	if got := alice.want("signal"); got["data"] != "from bob" {
		t.Fatalf("forwarded %v", got)
	}

	bob.conn.CloseNow()
	alice.want("peer_status")
	alice.send("signal", "kind", "offer", "data", "nobody is there")
	alice.send("ping")
	alice.want("pong")
	if strings.Contains(s.logs.String(), "SECRET") {
		t.Fatal("logs contain WebRTC details")
	}
}

func TestSignalOnlyWhenPaired(t *testing.T) {
	s := startHub(t, nil)
	alice, bob := s.connect(t, "203.0.113.1"), s.connect(t, "203.0.113.2")
	alice.send("create")
	bob.send("join", "code", alice.want("created")["code"].(string))
	bob.want("join_waiting")
	alice.want("join_request")
	bob.send("signal", "kind", "offer", "data", "too early")
	bob.wantRefused("wrong_step")
	alice.want("request_ended")
	alice.send("signal", "kind", "offer", "data", "too early")
	alice.wantRefused("wrong_step")
}

// A queue of large messages to a browser that never reads must not grow without end.
func TestQueueIsCappedByBytes(t *testing.T) {
	canceled := false
	c := &client{out: make(chan outgoing, 66), cancel: func() { canceled = true }}
	for range 66 {
		c.send(signalMsg{header: head("signal"), Kind: "offer", Data: strings.Repeat("a", maxSignalBytes)})
	}
	if !canceled || c.reason != "not_reading" || len(c.out) != 4 {
		t.Fatalf("canceled %v, reason %q, %d messages queued; want 4", canceled, c.reason, len(c.out))
	}
}

// Many pairs at once, some dropping at random moments, must leave nothing behind.
func TestManyPairsAtOnce(t *testing.T) {
	s := startHub(t, nil)
	var wg sync.WaitGroup
	for i := range 60 {
		wg.Go(func() {
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			open := func(side int) *websocket.Conn {
				conn, _, err := s.dial(t, allowedOrigin, fmt.Sprintf("10.0.%d.%d", side, i))
				if err != nil {
					t.Errorf("pair %d: %v", i, err)
					return nil
				}
				return conn
			}
			a, b := open(1), open(2)
			if a == nil || b == nil {
				return
			}
			defer a.CloseNow()
			defer b.CloseNow()
			ask := func(c *websocket.Conn, text string) map[string]any {
				if text != "" {
					if err := c.Write(ctx, websocket.MessageText, []byte(text)); err != nil {
						t.Errorf("pair %d write: %v", i, err)
					}
				}
				var m map[string]any
				_, data, err := c.Read(ctx)
				if err != nil {
					t.Errorf("pair %d read: %v", i, err)
				}
				_ = json.Unmarshal(data, &m) // an empty map fails the checks below
				return m
			}
			code, _ := ask(a, `{"v":1,"type":"create"}`)["code"].(string)
			ask(b, `{"v":1,"type":"join","code":"`+code+`"}`)
			id, _ := ask(a, "")["request_id"].(string)
			if i%3 == 0 {
				b.CloseNow()
			}
			_ = a.Write(ctx, websocket.MessageText, []byte(`{"v":1,"type":"approve","request_id":"`+id+`"}`)) // may race with the drop on purpose
			_ = a.Write(ctx, websocket.MessageText, []byte(`{"v":1,"type":"leave"}`))
			for {
				if _, _, err := a.Read(ctx); err != nil {
					break
				}
			}
		})
	}
	wg.Wait()
	waitFor(t, func() bool { return s.hub.conns.Total() == 0 })
	s.hub.mu.Lock()
	defer s.hub.mu.Unlock()
	if len(s.hub.clients) != 0 || s.hub.rooms.Len() != 0 {
		t.Fatalf("left behind: %d clients, %d rooms", len(s.hub.clients), s.hub.rooms.Len())
	}
}

// waitFor polls until ok is true or five seconds pass.
func waitFor(t *testing.T, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); !ok(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("condition not met in time")
		}
	}
}
