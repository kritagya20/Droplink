package config

import (
	"errors"
	"slices"
	"testing"
)

// fakeEnv turns a map into the lookup function that load expects.
func fakeEnv(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func TestLoadValid(t *testing.T) {
	cfg, err := load(fakeEnv(map[string]string{
		"PORT":            "9000",
		"ALLOWED_ORIGINS": " https://Droplink.example/ , http://localhost:5173",
	}))
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if cfg.Port != 9000 {
		t.Errorf("Port = %d, want 9000", cfg.Port)
	}
	want := []string{"https://droplink.example", "http://localhost:5173"}
	if !slices.Equal(cfg.AllowedOrigins, want) {
		t.Errorf("AllowedOrigins = %v, want %v", cfg.AllowedOrigins, want)
	}
}

func TestLoadDefaultPort(t *testing.T) {
	cfg, err := load(fakeEnv(map[string]string{"ALLOWED_ORIGINS": "http://localhost:5173"}))
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if cfg.Port != defaultPort {
		t.Errorf("Port = %d, want %d", cfg.Port, defaultPort)
	}
}

func TestLoadRefusesMissingOrigins(t *testing.T) {
	for _, raw := range []string{"", " ", " , "} {
		_, err := load(fakeEnv(map[string]string{"ALLOWED_ORIGINS": raw}))
		if !errors.Is(err, ErrNoOrigins) {
			t.Errorf("ALLOWED_ORIGINS=%q: err = %v, want ErrNoOrigins", raw, err)
		}
	}
}

func TestLoadRefusesUnsafeOrigins(t *testing.T) {
	bad := []string{
		"*",
		"https://*.example.com",
		"example.com",
		"ftp://example.com",
		"https://",
		"https://example.com/app",
		"https://example.com?x=1",
		"https://user@example.com",
	}
	for _, raw := range bad {
		if _, err := load(fakeEnv(map[string]string{"ALLOWED_ORIGINS": raw})); err == nil {
			t.Errorf("ALLOWED_ORIGINS=%q: want error, got nil", raw)
		}
	}
}

func TestLoadRefusesBadPort(t *testing.T) {
	for _, raw := range []string{"abc", "0", "70000", "-1"} {
		_, err := load(fakeEnv(map[string]string{"PORT": raw, "ALLOWED_ORIGINS": "http://localhost:5173"}))
		if err == nil {
			t.Errorf("PORT=%q: want error, got nil", raw)
		}
	}
}
