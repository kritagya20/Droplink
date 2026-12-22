package config

import (
	"testing"
	"time"
)

// loadWith loads a valid config plus the given extra settings.
func loadWith(extra map[string]string) (Config, error) {
	env := map[string]string{"ALLOWED_ORIGINS": "https://droplink.example"}
	for k, v := range extra {
		env[k] = v
	}
	return load(fakeEnv(env))
}

func TestDefaultLimitsMatchPlan(t *testing.T) {
	cfg, err := loadWith(nil)
	if err != nil {
		t.Fatal(err)
	}
	l := cfg.Limits
	if l != DefaultLimits() {
		t.Fatalf("unset limits = %+v, want the defaults", l)
	}
	if l.ConnsPerIP != 20 || l.ConnsTotal != 2000 ||
		l.NewRoomsPerIP != 10 || l.NewRoomsPeriod != 10*time.Minute ||
		l.JoinsPerIP != 10 || l.JoinsPeriod != time.Minute ||
		l.MessagesPerSecond != 20 || l.MessageBurst != 50 ||
		l.FirstMessage != 10*time.Second || l.Silence != 60*time.Second {
		t.Fatalf("defaults do not match docs/PLAN.md: %+v", l)
	}
}

func TestLimitsCanBeChanged(t *testing.T) {
	cfg, err := loadWith(map[string]string{"LIMIT_CONNS_PER_IP": "2000", "LIMIT_ROOM_LIFE": "45m"})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Limits.ConnsPerIP != 2000 || cfg.Limits.Room.RoomLife != 45*time.Minute {
		t.Fatalf("settings not applied: %+v", cfg.Limits)
	}
}

func TestLoadRefusesBadLimits(t *testing.T) {
	for name, raw := range map[string]string{
		"LIMIT_ROOMS":         "0",
		"LIMIT_CONNS_PER_IP":  "-5",
		"LIMIT_CONNS_TOTAL":   "many",
		"LIMIT_ROOM_LIFE":     "0s",
		"LIMIT_FIRST_MESSAGE": "10",
		"LIMIT_SILENCE":       "-1m",
	} {
		if _, err := loadWith(map[string]string{name: raw}); err == nil {
			t.Errorf("%s=%q: want error, got nil", name, raw)
		}
	}
}

func TestNewRoomsSwitch(t *testing.T) {
	for raw, want := range map[string]bool{"": true, "true": true, "false": false} {
		cfg, err := loadWith(map[string]string{"NEW_ROOMS_ENABLED": raw})
		if err != nil || cfg.NewRoomsEnabled != want {
			t.Errorf("NEW_ROOMS_ENABLED=%q: got %v, %v; want %v", raw, cfg.NewRoomsEnabled, err, want)
		}
	}
	if _, err := loadWith(map[string]string{"NEW_ROOMS_ENABLED": "off"}); err == nil {
		t.Error("a typo in the switch must refuse to start")
	}
}

func TestLocalDevOnlyWhenEveryOriginIsLocal(t *testing.T) {
	for origins, want := range map[string]bool{
		"http://localhost:5173":                          true,
		"http://localhost:5173,http://127.0.0.1:5173":    true,
		"https://droplink.example":                       false,
		"https://droplink.example,http://localhost:5173": false,
		"https://localhost.evil.example":                 false,
	} {
		cfg, err := load(fakeEnv(map[string]string{"ALLOWED_ORIGINS": origins}))
		if err != nil || cfg.LocalDev != want {
			t.Errorf("%s: LocalDev = %v, %v; want %v", origins, cfg.LocalDev, err, want)
		}
	}
}
