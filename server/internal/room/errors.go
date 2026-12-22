package room

import "errors"

// Named errors, checked with errors.Is; expired and unknown codes look the same, so guessers learn nothing.
var (
	// ErrInvalidCode means the input cannot be a join code.
	ErrInvalidCode = errors.New("invalid code")

	// ErrNotFound means no live room has this code.
	ErrNotFound = errors.New("room not found")

	// ErrRoomFull means the room is paired and its code is used up.
	ErrRoomFull = errors.New("room full")

	// ErrJoinPending means another joiner is already waiting.
	ErrJoinPending = errors.New("another join request is waiting")

	// ErrNoJoinRequest means nobody is waiting, or the request lapsed.
	ErrNoJoinRequest = errors.New("no join request waiting")

	// ErrBadToken means the rejoin token does not belong to a device in this room.
	ErrBadToken = errors.New("wrong rejoin token")
	// ErrNotCreator means someone else tried to approve or deny.
	ErrNotCreator = errors.New("only the creator can do this")

	// ErrEmptyDevice means the DeviceID was empty.
	ErrEmptyDevice = errors.New("empty device id")

	// ErrAlreadyInRoom means the device is already the creator or joiner.
	ErrAlreadyInRoom = errors.New("device is already in this room")

	// ErrNotInRoom means the device is not part of this room.
	ErrNotInRoom = errors.New("device is not in this room")

	// ErrTooManyRooms means the server is at its room limit.
	ErrTooManyRooms = errors.New("too many active rooms")

	// ErrNoFreeCode means every new code was taken, so the random source is likely broken.
	ErrNoFreeCode = errors.New("could not find an unused code")

	// ErrInvalidLimits means a limit is zero, negative or inconsistent.
	ErrInvalidLimits = errors.New("invalid room limits")
)
