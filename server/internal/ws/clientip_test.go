package ws

import (
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"
)

func TestClientIP(t *testing.T) {
	tests := []struct {
		name     string
		headers  []string
		localDev bool
		want     string
	}{
		{"ipv4", []string{"203.0.113.7"}, false, "203.0.113.7"},
		{"ipv6 grouped by /64", []string{"2001:db8:1:2:aaaa:bbbb:cccc:dddd"}, false, "2001:db8:1:2::"},
		{"ipv4 inside ipv6", []string{"::ffff:203.0.113.7"}, false, "203.0.113.7"},
		{"missing", nil, false, ""},
		{"empty", []string{""}, false, ""},
		{"sent twice", []string{"203.0.113.7", "203.0.113.8"}, false, ""},
		{"list in one header", []string{"203.0.113.7, 203.0.113.8"}, false, ""},
		{"not an ip", []string{"evil"}, false, ""},
		{"with port", []string{"203.0.113.7:80"}, false, ""},
		{"local development without the header", nil, true, "127.0.0.1"},
		{"local development still checks a sent header", []string{"evil"}, true, ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/ws", nil)
			r.RemoteAddr = "127.0.0.1:5000"
			r.Header.Set("X-Forwarded-For", "1.2.3.4")
			for _, h := range tc.headers {
				r.Header.Add(clientIPHeader, h)
			}
			got, err := clientIP(r, tc.localDev)
			if tc.want == "" {
				if err == nil {
					t.Fatalf("got %v, want an error", got)
				}
				return
			}
			if err != nil || got.String() != tc.want {
				t.Fatalf("got %v, %v; want %s", got, err, tc.want)
			}
		})
	}
}

func TestIPHasher(t *testing.T) {
	now := time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)
	h := newIPHasher(func() time.Time { return now })
	a, b := netip.MustParseAddr("203.0.113.7"), netip.MustParseAddr("203.0.113.8")

	first := h.hash(a)
	if first != h.hash(a) {
		t.Fatal("the same ip must hash the same within a day")
	}
	if first == h.hash(b) {
		t.Fatal("different ips must hash differently")
	}
	if strings.Contains(first, a.String()) {
		t.Fatalf("hash %q shows the address", first)
	}
	if first == newIPHasher(nil).hash(a) {
		t.Fatal("every server start must use a new key")
	}

	now = now.Add(24*time.Hour - time.Nanosecond)
	if first != h.hash(a) {
		t.Fatal("key changed before 24 hours")
	}
	now = now.Add(time.Nanosecond)
	if first == h.hash(a) {
		t.Fatal("key did not change after 24 hours")
	}
}
