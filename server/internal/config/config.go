// Package config reads the server's settings from environment variables.
//
// Settings never come from files in the repository, so no key can be
// committed by mistake. Load refuses unsafe values instead of guessing.
package config

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
)

// Config holds every setting the server needs. It is built once at start-up
// and never changed afterwards.
type Config struct {
	// Port is the TCP port to listen on. Render sets PORT for us.
	Port int
	// AllowedOrigins lists the exact website addresses (scheme and host)
	// that may open a WebSocket, for example "https://droplink.example".
	AllowedOrigins []string
}

// ErrNoOrigins means ALLOWED_ORIGINS was missing or empty.
var ErrNoOrigins = errors.New("ALLOWED_ORIGINS must list at least one origin")

const defaultPort = 8080

// Load reads the environment and returns a checked Config.
// It returns an error, and the server must not start, if a value is unsafe.
func Load() (Config, error) {
	return load(os.Getenv)
}

// load does the work of Load. It takes the lookup function as an argument so
// tests can pass fake environments without touching the real one.
func load(getenv func(string) string) (Config, error) {
	port, err := parsePort(getenv("PORT"))
	if err != nil {
		return Config{}, err
	}

	origins, err := parseOrigins(getenv("ALLOWED_ORIGINS"))
	if err != nil {
		return Config{}, err
	}

	return Config{Port: port, AllowedOrigins: origins}, nil
}

func parsePort(raw string) (int, error) {
	if raw == "" {
		return defaultPort, nil
	}
	port, err := strconv.Atoi(raw)
	if err != nil || port < 1 || port > 65535 {
		return 0, fmt.Errorf("PORT must be a number from 1 to 65535, got %q", raw)
	}
	return port, nil
}

// parseOrigins splits a comma-separated list and checks each entry is a bare
// origin: http or https, a host, and nothing else. "*" is refused because it
// would let any website use our server.
func parseOrigins(raw string) ([]string, error) {
	var origins []string
	for _, part := range strings.Split(raw, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		origin, err := normalizeOrigin(part)
		if err != nil {
			return nil, err
		}
		origins = append(origins, origin)
	}
	if len(origins) == 0 {
		return nil, ErrNoOrigins
	}
	return origins, nil
}

func normalizeOrigin(raw string) (string, error) {
	if strings.ContainsAny(raw, "*?[") {
		return "", fmt.Errorf("ALLOWED_ORIGINS entry %q: wildcards are not allowed", raw)
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", fmt.Errorf("ALLOWED_ORIGINS entry %q: %w", raw, err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return "", fmt.Errorf("ALLOWED_ORIGINS entry %q: must start with http:// or https://", raw)
	}
	if u.Host == "" {
		return "", fmt.Errorf("ALLOWED_ORIGINS entry %q: missing host", raw)
	}
	if (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		return "", fmt.Errorf("ALLOWED_ORIGINS entry %q: must be only scheme and host, like https://example.com", raw)
	}
	return strings.ToLower(u.Scheme + "://" + u.Host), nil
}
