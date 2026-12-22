package room

import (
	"fmt"
	"time"
)

// Limits holds every number the room rules use.
type Limits struct {
	RoomLife        time.Duration
	CodeLife        time.Duration
	JoinRequestLife time.Duration
	MaxRefusals     int
	MaxRooms        int
}

// DefaultLimits returns the starting values from the plan.
func DefaultLimits() Limits {
	return Limits{
		RoomLife:        30 * time.Minute,
		CodeLife:        10 * time.Minute,
		JoinRequestLife: 60 * time.Second,
		MaxRefusals:     3,
		MaxRooms:        1000,
	}
}

// validate refuses limits that would break the room rules.
func (l Limits) validate() error {
	switch {
	case l.RoomLife <= 0:
		return fmt.Errorf("%w: RoomLife must be positive", ErrInvalidLimits)
	case l.CodeLife <= 0:
		return fmt.Errorf("%w: CodeLife must be positive", ErrInvalidLimits)
	case l.CodeLife > l.RoomLife:
		return fmt.Errorf("%w: CodeLife cannot be longer than RoomLife", ErrInvalidLimits)
	case l.JoinRequestLife <= 0:
		return fmt.Errorf("%w: JoinRequestLife must be positive", ErrInvalidLimits)
	case l.MaxRefusals <= 0:
		return fmt.Errorf("%w: MaxRefusals must be positive", ErrInvalidLimits)
	case l.MaxRooms <= 0:
		return fmt.Errorf("%w: MaxRooms must be positive", ErrInvalidLimits)
	}
	return nil
}
