package ws

import (
	"errors"
	"slices"
	"time"

	"github.com/coder/websocket"

	"github.com/kritagya20/droplink/server/internal/room"
)

// step is where a connection is in the pairing conversation.
type step string

const (
	stepStart   step = "start"
	stepHosting step = "hosting"
	stepAsking  step = "asking"
	stepPaired  step = "paired"
)

// allowedAt lists which messages each step accepts.
var allowedAt = map[step][]string{
	stepStart:   {"create", "join", "rejoin"},
	stepHosting: {"approve", "deny", "ping", "leave"},
	stepAsking:  {"ping", "leave"},
	stepPaired:  {"signal", "ping", "leave"},
}

// dispatch runs a message if the connection's step allows it; the caller holds h.mu.
func (h *Hub) dispatch(c *client, msg clientMessage) {
	at := stepStart
	if c.code != "" {
		// The store is the only truth about a room, so work the step out from it each time.
		in, err := h.rooms.Find(c.code)
		switch {
		case err != nil:
			h.roomExpired(c)
			return
		case in.Paired:
			at = stepPaired
		case in.Creator == c.id:
			at = stepHosting
		case in.Waiting == c.id:
			at = stepAsking
		default:
			h.requestExpired(c)
			return
		}
	}
	if !slices.Contains(allowedAt[at], msg.Type) {
		c.fail("wrong_step", websocket.StatusPolicyViolation)
		return
	}
	// Any message on a rejoined connection proves the new token arrived.
	if c.rejoined {
		h.rooms.ConfirmRejoin(c.code, c.id)
		c.rejoined = false
	}

	switch msg.Type {
	case "create":
		h.create(c)
	case "join":
		h.join(c, msg.Code)
	case "rejoin":
		h.rejoin(c, msg.Code, msg.Token)
	case "approve":
		h.approve(c, msg.RequestID)
	case "deny":
		h.deny(c, msg.RequestID)
	case "leave":
		h.leave(c)
	case "signal":
		h.signal(c, msg)
	case "ping":
		c.send(head("pong"))
	}
}

// create opens a room and gives the creator its code.
func (h *Hub) create(c *client) {
	if !h.cfg.NewRoomsEnabled {
		c.fail("new_rooms_off", websocket.StatusTryAgainLater)
		return
	}
	if !h.newRooms.Allow(c.ip) {
		c.fail("too_many_new_rooms", websocket.StatusPolicyViolation)
		return
	}
	in, token, err := h.rooms.Create(c.id)
	if err != nil {
		h.failRoom(c, err)
		return
	}
	h.enter(c, in)
	c.log.Info("room created", "room", in.LogID)
	c.send(createdMsg{
		header: head("created"), Code: in.Code, Token: token,
		CodeExpiresIn: secondsUntil(in.CodeExpiresAt), RoomExpiresIn: secondsUntil(in.ExpiresAt),
	})
}

// join asks the creator to let this device in.
func (h *Hub) join(c *client, code string) {
	if !h.joins.Allow(c.ip) {
		c.fail("too_many_joins", websocket.StatusPolicyViolation)
		return
	}
	in, err := h.rooms.RequestJoin(code, c.id)
	if err != nil {
		h.failRoom(c, err)
		return
	}
	h.enter(c, in)
	c.requestID = in.RequestID
	c.requestTimer = time.AfterFunc(time.Until(in.WaitingExpiresAt), func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		if c.requestID != "" {
			h.requestExpired(c)
		}
	})
	creator, online := h.clients[in.Creator]
	c.log.Info("join requested", "room", in.LogID, "creator_online", online)
	c.send(joinWaitingMsg{
		header: head("join_waiting"), Check: in.Check,
		ExpiresIn: secondsUntil(in.WaitingExpiresAt), PeerOnline: online,
	})
	if online {
		creator.send(joinRequest(in))
	}
}

// rejoin gives a returning device its place back on this connection.
func (h *Hub) rejoin(c *client, code, token string) {
	if !h.joins.Allow(c.ip) {
		c.fail("too_many_joins", websocket.StatusPolicyViolation)
		return
	}
	back, err := h.rooms.Rejoin(code, token, c.id)
	if err != nil {
		h.failRoom(c, err)
		return
	}
	if old, ok := h.clients[back.OldDevice]; ok {
		// Clear its room first, so its closing does not look like the device dropping.
		h.exit(old)
		old.fail("replaced", websocket.StatusNormalClosure)
	}
	in := back.Info
	h.enter(c, in)
	c.rejoined = true
	peer := h.peer(c.id, in)
	c.log.Info("rejoined", "room", in.LogID, "role", role(c.id, in))
	c.send(rejoinedMsg{
		header: head("rejoined"), Role: role(c.id, in), Token: back.Token,
		Paired: in.Paired, PeerOnline: peer != nil,
		CodeExpiresIn: secondsUntil(in.CodeExpiresAt), RoomExpiresIn: secondsUntil(in.ExpiresAt),
	})
	if in.Waiting != "" {
		c.send(joinRequest(in))
	}
	if peer != nil {
		peer.send(peerStatusMsg{header: head("peer_status"), Online: true})
	}
}

// approve pairs the creator with the joiner it has seen.
func (h *Hub) approve(c *client, requestID string) {
	in, token, err := h.rooms.Approve(c.code, c.id, requestID)
	if err != nil {
		h.failRoom(c, err)
		return
	}
	h.enter(c, in)
	c.log.Info("paired", "room", in.LogID)
	left := secondsUntil(in.ExpiresAt)
	c.send(joinedMsg{header: head("joined"), Role: "creator", RoomExpiresIn: left})
	if joiner, ok := h.clients[in.Joiner]; ok {
		h.exit(joiner)
		h.enter(joiner, in)
		joiner.send(joinedMsg{header: head("joined"), Role: "joiner", Token: token, RoomExpiresIn: left})
	}
}

// deny refuses the joiner, and closes the room after too many refusals.
func (h *Hub) deny(c *client, requestID string) {
	in, err := h.rooms.Find(c.code)
	if err != nil {
		h.failRoom(c, err)
		return
	}
	closed, err := h.rooms.Deny(c.code, c.id, requestID)
	if err != nil {
		h.failRoom(c, err)
		return
	}
	c.log.Info("join denied", "room", in.LogID, "room_closed", closed)
	if joiner, ok := h.clients[in.Waiting]; ok {
		h.exit(joiner)
		joiner.finish(head("denied"), websocket.StatusNormalClosure, "denied")
	}
	if closed {
		h.exit(c)
		c.fail("room_closed", websocket.StatusNormalClosure)
	}
}

// signal passes WebRTC details to the other device without reading or logging them.
func (h *Hub) signal(c *client, msg clientMessage) {
	in, err := h.rooms.Find(c.code)
	if err != nil {
		h.failRoom(c, err)
		return
	}
	// If the other device is away, the creator starts again when it returns.
	if peer := h.peer(c.id, in); peer != nil {
		peer.send(signalMsg{header: head("signal"), Kind: msg.Kind, Data: msg.Data})
	}
}

// leave ends the room, or only the request if this device was still waiting.
func (h *Hub) leave(c *client) {
	in, err := h.rooms.Find(c.code)
	if err != nil {
		h.failRoom(c, err)
		return
	}
	if in.Waiting == c.id {
		h.endRequest(c)
	} else {
		peer := h.peer(c.id, in)
		if _, err := h.rooms.Leave(c.code, c.id); err != nil {
			h.failRoom(c, err)
			return
		}
		if peer != nil {
			h.exit(peer)
			peer.finish(head("peer_left"), websocket.StatusNormalClosure, "peer_left")
		}
	}
	h.exit(c)
	c.finish(nil, websocket.StatusNormalClosure, "left")
}

// dropped handles a connection that is gone; the room itself stays, so the device can rejoin.
func (h *Hub) dropped(c *client) {
	delete(h.clients, c.id)
	if c.requestID != "" {
		h.endRequest(c)
	} else if c.code != "" {
		if in, err := h.rooms.Find(c.code); err == nil {
			if peer := h.peer(c.id, in); peer != nil {
				peer.send(peerStatusMsg{header: head("peer_status"), Online: false})
			}
		}
	}
	h.exit(c)
}

// endRequest withdraws this device's join request and tells the creator.
func (h *Hub) endRequest(c *client) {
	in, err := h.rooms.Find(c.code)
	if err != nil {
		return
	}
	// The request may have lapsed a moment ago; either way the creator must hear about it.
	if _, err := h.rooms.Leave(c.code, c.id); err != nil && !errors.Is(err, room.ErrNotInRoom) {
		c.log.Error("withdraw request", "err", err)
	}
	if creator, ok := h.clients[in.Creator]; ok {
		creator.send(requestEndedMsg{header: head("request_ended"), RequestID: c.requestID})
	}
}

// requestExpired closes a joiner the creator did not answer in time.
func (h *Hub) requestExpired(c *client) {
	h.endRequest(c)
	h.exit(c)
	c.fail("request_expired", websocket.StatusNormalClosure)
}

// roomExpired closes a device whose room has run out of time.
func (h *Hub) roomExpired(c *client) {
	h.exit(c)
	c.fail("room_expired", websocket.StatusNormalClosure)
}

// enter ties a connection to its room and closes it when the room's time runs out.
func (h *Hub) enter(c *client, in room.Info) {
	h.exit(c)
	c.code = in.Code
	ends := in.CodeExpiresAt
	if in.Paired {
		ends = in.ExpiresAt
	}
	c.roomTimer = time.AfterFunc(time.Until(ends), func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		if _, err := h.rooms.Find(in.Code); err != nil && c.code == in.Code {
			h.roomExpired(c)
		}
	})
}

// exit unties a connection from its room and stops its timers.
func (h *Hub) exit(c *client) {
	c.code, c.requestID = "", ""
	if c.roomTimer != nil {
		c.roomTimer.Stop()
	}
	if c.requestTimer != nil {
		c.requestTimer.Stop()
	}
}

// peer returns the other connected device in the room, or nil.
func (h *Hub) peer(id room.DeviceID, in room.Info) *client {
	switch {
	case id != in.Creator:
		return h.clients[in.Creator]
	case in.Paired:
		return h.clients[in.Joiner]
	}
	return h.clients[in.Waiting]
}

// role says which side of the room a device is on.
func role(id room.DeviceID, in room.Info) string {
	if id == in.Creator {
		return "creator"
	}
	return "joiner"
}

// joinRequest builds the prompt the creator answers.
func joinRequest(in room.Info) joinRequestMsg {
	return joinRequestMsg{
		header: head("join_request"), RequestID: in.RequestID, Check: in.Check,
		ExpiresIn: secondsUntil(in.WaitingExpiresAt),
	}
}

// secondsUntil returns whole seconds left, never below zero.
func secondsUntil(t time.Time) int {
	return max(0, int(time.Until(t).Seconds()))
}

// failRoom turns a room error into the protocol's error code.
func (h *Hub) failRoom(c *client, err error) {
	switch {
	case errors.Is(err, room.ErrNoJoinRequest):
		c.send(errorMsg{header: head("error"), Code: "request_gone", ConnID: string(c.id)})
	case errors.Is(err, room.ErrInvalidCode):
		c.fail("invalid_code", websocket.StatusPolicyViolation)
	// A used-up code looks unknown, so someone guessing learns nothing.
	case errors.Is(err, room.ErrNotFound), errors.Is(err, room.ErrRoomFull), errors.Is(err, room.ErrBadToken):
		c.fail("room_not_found", websocket.StatusPolicyViolation)
	case errors.Is(err, room.ErrJoinPending):
		c.fail("room_busy", websocket.StatusPolicyViolation)
	case errors.Is(err, room.ErrTooManyRooms):
		c.fail("server_full", websocket.StatusTryAgainLater)
	default:
		c.log.Error("room operation", "err", err)
		c.fail("server_error", websocket.StatusInternalError)
	}
}
