package main

import (
	"fmt"
	"net/http"
	"strings"
)

// TEMPORARY (Phase 0 real-IP test). Remove after the result is recorded in
// docs/phases/phase-0/tasks.md.
//
// handleDebugIP shows the caller which address the server would see from
// each source. It only ever reports the caller's own request back to them,
// writes nothing to the logs, and stores nothing.
func handleDebugIP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")

	var b strings.Builder
	fmt.Fprintf(&b, "RemoteAddr:        %s\n", r.RemoteAddr)
	for _, name := range []string{
		"CF-Connecting-IP",
		"True-Client-IP",
		"X-Forwarded-For",
		"X-Real-IP",
	} {
		// Values() returns every copy of the header, in case it was sent twice.
		fmt.Fprintf(&b, "%-18s %q\n", name+":", r.Header.Values(name))
	}
	_, _ = w.Write([]byte(b.String())) // nothing useful to do if the client hung up
}
