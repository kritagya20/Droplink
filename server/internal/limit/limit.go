// Package limit counts connections, attempts and messages, and says when there are too many.
package limit

import "errors"

// ErrInvalid means a limit is zero or negative.
var ErrInvalid = errors.New("limit must be positive")
