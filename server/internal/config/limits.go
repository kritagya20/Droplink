package config

import (
	"fmt"
	"strconv"
	"time"

	"github.com/kritagya20/droplink/server/internal/room"
)

// Limits holds every server limit from docs/PLAN.md that is not about the relay.
type Limits struct {
	Room room.Limits

	ConnsPerIP int
	ConnsTotal int

	NewRoomsPerIP  int
	NewRoomsPeriod time.Duration
	JoinsPerIP     int
	JoinsPeriod    time.Duration

	MessagesPerSecond int
	MessageBurst      int
	FirstMessage      time.Duration
	Silence           time.Duration
}

// DefaultLimits returns the starting values from the plan.
func DefaultLimits() Limits {
	return Limits{
		Room:              room.DefaultLimits(),
		ConnsPerIP:        20,
		ConnsTotal:        2000,
		NewRoomsPerIP:     10,
		NewRoomsPeriod:    10 * time.Minute,
		JoinsPerIP:        10,
		JoinsPeriod:       time.Minute,
		MessagesPerSecond: 20,
		MessageBurst:      50,
		FirstMessage:      10 * time.Second,
		Silence:           60 * time.Second,
	}
}

// loadLimits starts from the defaults and applies any LIMIT_* settings.
func loadLimits(getenv func(string) string) (Limits, error) {
	l := DefaultLimits()

	numbers := map[string]*int{
		"LIMIT_REFUSALS":            &l.Room.MaxRefusals,
		"LIMIT_ROOMS":               &l.Room.MaxRooms,
		"LIMIT_CONNS_PER_IP":        &l.ConnsPerIP,
		"LIMIT_CONNS_TOTAL":         &l.ConnsTotal,
		"LIMIT_NEW_ROOMS_PER_IP":    &l.NewRoomsPerIP,
		"LIMIT_JOINS_PER_IP":        &l.JoinsPerIP,
		"LIMIT_MESSAGES_PER_SECOND": &l.MessagesPerSecond,
		"LIMIT_MESSAGE_BURST":       &l.MessageBurst,
	}
	for name, field := range numbers {
		raw := getenv(name)
		if raw == "" {
			continue
		}
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			return Limits{}, fmt.Errorf("%s must be a whole number above 0, got %q", name, raw)
		}
		*field = n
	}

	durations := map[string]*time.Duration{
		"LIMIT_ROOM_LIFE":         &l.Room.RoomLife,
		"LIMIT_CODE_LIFE":         &l.Room.CodeLife,
		"LIMIT_JOIN_REQUEST_LIFE": &l.Room.JoinRequestLife,
		"LIMIT_NEW_ROOMS_PERIOD":  &l.NewRoomsPeriod,
		"LIMIT_JOINS_PERIOD":      &l.JoinsPeriod,
		"LIMIT_FIRST_MESSAGE":     &l.FirstMessage,
		"LIMIT_SILENCE":           &l.Silence,
	}
	for name, field := range durations {
		raw := getenv(name)
		if raw == "" {
			continue
		}
		d, err := time.ParseDuration(raw)
		if err != nil || d <= 0 {
			return Limits{}, fmt.Errorf("%s must be a time above 0 like 30s or 10m, got %q", name, raw)
		}
		*field = d
	}
	return l, nil
}
