package ws

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

const testSecret = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"

func TestParseMessage(t *testing.T) {
	good := map[string]clientMessage{
		`{"v":1,"type":"create"}`:                                                {Type: "create"},
		` { "type" : "ping" , "v" : 1 } `:                                        {Type: "ping"},
		`{"v":1,"type":"leave"}`:                                                 {Type: "leave"},
		`{"v":1,"type":"join","code":"ab12-cd34"}`:                               {Type: "join", Code: "ab12-cd34"},
		`{"v":1,"type":"approve","request_id":"` + testSecret + `"}`:             {Type: "approve", RequestID: testSecret},
		`{"v":1,"type":"deny","request_id":"` + testSecret + `"}`:                {Type: "deny", RequestID: testSecret},
		`{"v":1,"type":"rejoin","code":"AB12CD34","token":"` + testSecret + `"}`: {Type: "rejoin", Code: "AB12CD34", Token: testSecret},
	}
	atLimit := strings.Repeat("a", maxSignalBytes)
	good[`{"v":1,"type":"signal","kind":"offer","data":"`+atLimit+`"}`] = clientMessage{Type: "signal", Kind: "offer", Data: atLimit}
	for text, want := range good {
		if got, err := parseMessage([]byte(text)); err != nil || got != want {
			t.Errorf("%s = %+v, %v; want %+v", text, got, err, want)
		}
	}
}

func TestParseMessageRefuses(t *testing.T) {
	bad := map[string]string{
		"empty":                 ``,
		"not json":              `hello`,
		"array":                 `[1]`,
		"null":                  `null`,
		"unknown type":          `{"v":1,"type":"hack"}`,
		"later phase type":      `{"v":1,"type":"relay_request"}`,
		"unknown field":         `{"v":1,"type":"create","admin":"yes"}`,
		"repeated field":        `{"v":1,"type":"join","type":"create"}`,
		"repeated code":         `{"v":1,"type":"join","code":"AB12CD34","code":"ZZZZZZZZ"}`,
		"wrong case":            `{"v":1,"Type":"create"}`,
		"wrong case field":      `{"v":1,"type":"join","Code":"AB12CD34"}`,
		"missing version":       `{"type":"create"}`,
		"version as text":       `{"v":"1","type":"create"}`,
		"version with fraction": `{"v":1.0,"type":"create"}`,
		"missing field":         `{"v":1,"type":"join"}`,
		"number for text":       `{"v":1,"type":"join","code":12345678}`,
		"null for text":         `{"v":1,"type":"join","code":null}`,
		"object inside":         `{"v":1,"type":"join","code":{"a":"b"}}`,
		"two objects":           `{"v":1,"type":"create"}{"v":1,"type":"create"}`,
		"trailing text":         `{"v":1,"type":"create"} x`,
		"trailing comma":        `{"v":1,"type":"create",}`,
		"long code":             `{"v":1,"type":"join","code":"` + strings.Repeat("-", 33) + `"}`,
		"short token":           `{"v":1,"type":"rejoin","code":"AB12CD34","token":"abc"}`,
		"long request id":       `{"v":1,"type":"approve","request_id":"` + testSecret + `A"}`,
		"broken utf-8":          "{\"v\":1,\"type\":\"join\",\"code\":\"\xff\"}",
		"signal without data":   `{"v":1,"type":"signal","kind":"offer","data":""}`,
		"unknown signal kind":   `{"v":1,"type":"signal","kind":"video","data":"x"}`,
		"signal over limit":     `{"v":1,"type":"signal","kind":"offer","data":"` + strings.Repeat("a", maxSignalBytes+1) + `"}`,
		"deep nesting":          strings.Repeat("[", 8000) + strings.Repeat("]", 8000),
	}
	for name, text := range bad {
		if got, err := parseMessage([]byte(text)); !errors.Is(err, errBadMessage) {
			t.Errorf("%s: got %+v, %v; want errBadMessage", name, got, err)
		}
	}
	for _, text := range []string{`{"v":2,"type":"create"}`, `{"v":0,"type":"new_type","x":"y"}`} {
		if _, err := parseMessage([]byte(text)); !errors.Is(err, errWrongVersion) {
			t.Errorf("%s: err = %v, want errWrongVersion", text, err)
		}
	}
}

// Whatever arrives, the parser must not crash, and anything it accepts must follow every rule.
func FuzzParseMessage(f *testing.F) {
	for _, seed := range []string{
		`{"v":1,"type":"create"}`,
		`{"v":1,"type":"join","code":"AB12CD34"}`,
		`{"v":1,"type":"rejoin","code":"AB12CD34","token":"` + testSecret + `"}`,
		`{"v":1,"type":"approve","request_id":"` + testSecret + `"}`,
		`{"v":1,"type":"join","code":"A","code":"B"}`,
		`{"v":1,"type":"signal","kind":"answer","data":"v=0"}`,
		`{"v":2,"type":"ping"}`, `[[[`, `{"v":1e0}`, "\xff",
	} {
		f.Add([]byte(seed))
	}
	f.Fuzz(func(t *testing.T, data []byte) {
		msg, err := parseMessage(data)
		if err != nil {
			if msg != (clientMessage{}) {
				t.Fatalf("refused message still returned %+v", msg)
			}
			return
		}
		wanted, known := messageFields[msg.Type]
		if !known {
			t.Fatalf("accepted unknown type %q", msg.Type)
		}
		// Compare with Go's own reader: the same fields, and nothing extra.
		var plain map[string]any
		if err := json.Unmarshal(data, &plain); err != nil {
			t.Fatalf("accepted invalid JSON %q: %v", data, err)
		}
		if len(plain) != len(wanted)+2 || plain["v"] != float64(1) || plain["type"] != msg.Type {
			t.Fatalf("accepted %q as %+v", data, msg)
		}
		if len(msg.Code) > maxCodeBytes {
			t.Fatalf("accepted a %d byte code", len(msg.Code))
		}
		for name, got := range map[string]string{"code": msg.Code, "token": msg.Token, "request_id": msg.RequestID, "kind": msg.Kind, "data": msg.Data} {
			if want, _ := plain[name].(string); want != got {
				t.Fatalf("%s = %q, want %q", name, got, want)
			}
		}
	})
}
