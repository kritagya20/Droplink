package ws

import (
	"bytes"
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"unicode/utf8"
)

// protocolVersion is the "v" every message must carry.
const protocolVersion = 1

const (
	maxCodeBytes = 32
	secretLength = 26
	// maxSignalBytes leaves room for JSON escaping inside MaxMessageBytes.
	maxSignalBytes = 15_000
)

var (
	errBadMessage   = errors.New("bad message")
	errWrongVersion = errors.New("wrong protocol version")
)

// messageFields lists the fields each message must have, besides v and type.
var messageFields = map[string][]string{
	"create":  {},
	"join":    {"code"},
	"rejoin":  {"code", "token"},
	"approve": {"request_id"},
	"deny":    {"request_id"},
	"leave":   {},
	"ping":    {},
	"signal":  {"kind", "data"},
}

// signalKinds lists the WebRTC details a paired browser may pass on.
var signalKinds = []string{"offer", "answer", "candidate"}

// clientMessage is one checked message from a browser.
type clientMessage struct {
	Type      string
	Code      string
	Token     string
	RequestID string
	Kind      string
	Data      string
}

// parseMessage accepts only exact, known messages, as docs/protocol.md requires.
func parseMessage(data []byte) (clientMessage, error) {
	fields, err := readFlatObject(data)
	if err != nil {
		return clientMessage{}, err
	}

	// Check the version first, so an old page is told to reload rather than "bad message".
	version, ok := fields["v"].(json.Number)
	if !ok {
		return clientMessage{}, errBadMessage
	}
	n, err := strconv.Atoi(version.String())
	if err != nil {
		return clientMessage{}, errBadMessage
	}
	if n != protocolVersion {
		return clientMessage{}, errWrongVersion
	}

	kind, ok := fields["type"].(string)
	if !ok {
		return clientMessage{}, errBadMessage
	}
	wanted, known := messageFields[kind]
	if !known || len(fields) != len(wanted)+2 {
		return clientMessage{}, errBadMessage
	}

	text := make(map[string]string, len(wanted))
	for _, name := range wanted {
		value, ok := fields[name].(string)
		if !ok {
			return clientMessage{}, errBadMessage
		}
		text[name] = value
	}
	if len(text["code"]) > maxCodeBytes {
		return clientMessage{}, errBadMessage
	}
	for _, name := range []string{"token", "request_id"} {
		if slices.Contains(wanted, name) && len(text[name]) != secretLength {
			return clientMessage{}, errBadMessage
		}
	}
	if kind == "signal" {
		size := len(text["data"])
		if !slices.Contains(signalKinds, text["kind"]) || size == 0 || size > maxSignalBytes {
			return clientMessage{}, errBadMessage
		}
	}
	return clientMessage{
		Type: kind, Code: text["code"], Token: text["token"], RequestID: text["request_id"],
		Kind: text["kind"], Data: text["data"],
	}, nil
}

// readFlatObject reads one JSON object of texts and numbers, refusing repeated names.
func readFlatObject(data []byte) (map[string]any, error) {
	// json.Unmarshal would accept repeated names and ignore case, so read the parts ourselves.
	if !utf8.Valid(data) || !json.Valid(data) {
		return nil, errBadMessage
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	if first, err := dec.Token(); err != nil || first != json.Delim('{') {
		return nil, errBadMessage
	}

	fields := make(map[string]any)
	for dec.More() {
		nameToken, err := dec.Token()
		if err != nil {
			return nil, errBadMessage
		}
		name, ok := nameToken.(string)
		if !ok {
			return nil, errBadMessage
		}
		if _, repeated := fields[name]; repeated {
			return nil, errBadMessage
		}
		value, err := dec.Token()
		if err != nil {
			return nil, errBadMessage
		}
		switch value.(type) {
		case string, json.Number:
			fields[name] = value
		default:
			return nil, errBadMessage
		}
	}
	return fields, nil
}

// header starts every message to a browser.
type header struct {
	V    int    `json:"v"`
	Type string `json:"type"`
}

// head returns the header for a message type.
func head(kind string) header {
	return header{V: protocolVersion, Type: kind}
}

// createdMsg gives the creator the code to share.
type createdMsg struct {
	header
	Code          string `json:"code"`
	Token         string `json:"token"`
	CodeExpiresIn int    `json:"code_expires_in"`
	RoomExpiresIn int    `json:"room_expires_in"`
}

// joinWaitingMsg tells the joiner to wait for the creator.
type joinWaitingMsg struct {
	header
	Check      string `json:"check"`
	ExpiresIn  int    `json:"expires_in"`
	PeerOnline bool   `json:"peer_online"`
}

// joinRequestMsg asks the creator to approve or deny.
type joinRequestMsg struct {
	header
	RequestID string `json:"request_id"`
	Check     string `json:"check"`
	ExpiresIn int    `json:"expires_in"`
}

// requestEndedMsg tells the creator a request is no longer waiting.
type requestEndedMsg struct {
	header
	RequestID string `json:"request_id"`
}

// joinedMsg tells both devices they are paired.
type joinedMsg struct {
	header
	Role          string `json:"role"`
	Token         string `json:"token"`
	RoomExpiresIn int    `json:"room_expires_in"`
}

// rejoinedMsg gives a returning device its place back.
type rejoinedMsg struct {
	header
	Role          string `json:"role"`
	Token         string `json:"token"`
	Paired        bool   `json:"paired"`
	PeerOnline    bool   `json:"peer_online"`
	CodeExpiresIn int    `json:"code_expires_in"`
	RoomExpiresIn int    `json:"room_expires_in"`
}

// peerStatusMsg says whether the other device is connected.
type peerStatusMsg struct {
	header
	Online bool `json:"online"`
}

// signalMsg passes on the other device's WebRTC details.
type signalMsg struct {
	header
	Kind string `json:"kind"`
	Data string `json:"data"`
}

// errorMsg explains why something was refused.
type errorMsg struct {
	header
	Code   string `json:"code"`
	ConnID string `json:"conn_id"`
}
