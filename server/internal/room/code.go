package room

import (
	"fmt"
	"io"
	"strings"
)

// CodeLength is the number of characters in a join code.
const CodeLength = 8

// codeAlphabet is Crockford's base32: 32 characters, without the look-alikes I, L, O and U.
const codeAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

// maxCodeInput caps how much typed text NormalizeCode will read.
const maxCodeInput = 32

// NewCode makes a random join code; real callers pass crypto/rand.Reader.
func NewCode(random io.Reader) (string, error) {
	var raw [CodeLength]byte
	if _, err := io.ReadFull(random, raw[:]); err != nil {
		return "", fmt.Errorf("read random bytes: %w", err)
	}

	// 256 is a multiple of 32, so the remainder favours no character.
	var code [CodeLength]byte
	for i, b := range raw {
		code[i] = codeAlphabet[b%byte(len(codeAlphabet))]
	}
	return string(code[:]), nil
}

// NormalizeCode cleans up a typed code: any case, spaces, dashes, and O, I or L for 0 and 1.
func NormalizeCode(input string) (string, error) {
	if len(input) > maxCodeInput {
		return "", ErrInvalidCode
	}

	var out strings.Builder
	for _, r := range input {
		// Reject non-ASCII before changing case: some Unicode letters uppercase into ASCII.
		if r > 127 {
			return "", ErrInvalidCode
		}
		switch r {
		case ' ', '-':
			continue
		}
		if r >= 'a' && r <= 'z' {
			r -= 'a' - 'A'
		}
		switch r {
		case 'O':
			r = '0'
		case 'I', 'L':
			r = '1'
		}
		if !strings.ContainsRune(codeAlphabet, r) {
			return "", ErrInvalidCode
		}
		out.WriteRune(r)
	}

	if out.Len() != CodeLength {
		return "", ErrInvalidCode
	}
	return out.String(), nil
}
