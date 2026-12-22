// Package config reads and checks the server's settings from environment variables.
package config

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
)

// Config holds every setting the server needs.
type Config struct {
	Port            int
	AllowedOrigins  []string
	LocalDev        bool
	NewRoomsEnabled bool
	Limits          Limits
}

// ErrNoOrigins means ALLOWED_ORIGINS was missing or empty.
var ErrNoOrigins = errors.New("ALLOWED_ORIGINS must list at least one origin")

const defaultPort = 8080

// Load reads the environment and refuses unsafe values.
func Load() (Config, error) {
	return load(os.Getenv)
}

// load does the work of Load, with a lookup function that tests can fake.
func load(getenv func(string) string) (Config, error) {
	port, err := parsePort(getenv("PORT"))
	if err != nil {
		return Config{}, err
	}

	origins, err := parseOrigins(getenv("ALLOWED_ORIGINS"))
	if err != nil {
		return Config{}, err
	}

	newRooms, err := parseSwitch("NEW_ROOMS_ENABLED", getenv("NEW_ROOMS_ENABLED"))
	if err != nil {
		return Config{}, err
	}

	limits, err := loadLimits(getenv)
	if err != nil {
		return Config{}, err
	}

	return Config{
		Port:            port,
		AllowedOrigins:  origins,
		LocalDev:        allLocal(origins),
		NewRoomsEnabled: newRooms,
		Limits:          limits,
	}, nil
}

// parseSwitch reads an emergency switch; unset means on, and a typo refuses to start.
func parseSwitch(name, raw string) (bool, error) {
	switch raw {
	case "", "true":
		return true, nil
	case "false":
		return false, nil
	}
	return false, fmt.Errorf("%s must be true or false, got %q", name, raw)
}

// allLocal reports whether every origin is this computer, which only happens in development.
func allLocal(origins []string) bool {
	for _, origin := range origins {
		u, err := url.Parse(origin)
		if err != nil {
			return false
		}
		if host := u.Hostname(); host != "localhost" && host != "127.0.0.1" && host != "::1" {
			return false
		}
	}
	return true
}

// parsePort returns the port, or the default when unset.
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

// parseOrigins splits a comma-separated list into checked origins.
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

// normalizeOrigin accepts only scheme and host; a wildcard would let any website in.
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
