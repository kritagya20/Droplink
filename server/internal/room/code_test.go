package room

import (
	"bytes"
	"crypto/rand"
	"errors"
	"strings"
	"testing"
)

func TestNewCodeShapeAndAlphabet(t *testing.T) {
	for range 1000 {
		code, err := NewCode(rand.Reader)
		if err != nil {
			t.Fatalf("NewCode: %v", err)
		}
		if len(code) != CodeLength {
			t.Fatalf("len(%q) = %d, want %d", code, len(code), CodeLength)
		}
		for _, r := range code {
			if !strings.ContainsRune(codeAlphabet, r) {
				t.Fatalf("code %q has %q, not in the alphabet", code, r)
			}
		}
	}
}

func TestNewCodeNoDuplicates(t *testing.T) {
	const n = 100_000
	seen := make(map[string]struct{}, n)
	for range n {
		code, err := NewCode(rand.Reader)
		if err != nil {
			t.Fatalf("NewCode: %v", err)
		}
		if _, dup := seen[code]; dup {
			t.Fatalf("duplicate code %q after %d codes", code, len(seen))
		}
		seen[code] = struct{}{}
	}
}

// Every byte value once must give each character exactly 8 times, which proves there is no bias.
func TestNewCodeEveryCharacterEquallyLikely(t *testing.T) {
	all := make([]byte, 256)
	for i := range all {
		all[i] = byte(i)
	}
	random := bytes.NewReader(all)

	counts := make(map[rune]int)
	for range 256 / CodeLength {
		code, err := NewCode(random)
		if err != nil {
			t.Fatalf("NewCode: %v", err)
		}
		for _, r := range code {
			counts[r]++
		}
	}
	if len(counts) != len(codeAlphabet) {
		t.Fatalf("saw %d different characters, want %d", len(counts), len(codeAlphabet))
	}
	for r, n := range counts {
		if n != 8 {
			t.Errorf("character %q appeared %d times, want 8", r, n)
		}
	}
}

func TestNewCodeKnownBytes(t *testing.T) {
	tests := []struct {
		name  string
		bytes []byte
		want  string
	}{
		{"first eight", []byte{0, 1, 2, 3, 4, 5, 6, 7}, "01234567"},
		{"wraps at 32", []byte{32, 33, 34, 35, 36, 37, 38, 39}, "01234567"},
		{"last character", []byte{31, 63, 95, 127, 159, 191, 223, 255}, "ZZZZZZZZ"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := NewCode(bytes.NewReader(tc.bytes))
			if err != nil {
				t.Fatalf("NewCode: %v", err)
			}
			if got != tc.want {
				t.Errorf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestNewCodeFailsOnShortRandomness(t *testing.T) {
	_, err := NewCode(bytes.NewReader([]byte{1, 2, 3}))
	if err == nil {
		t.Fatal("want an error when fewer than 8 random bytes are available")
	}
}

// An empty want means ErrInvalidCode is expected.
func TestNormalizeCode(t *testing.T) {
	tests := []struct {
		name  string
		input string
		want  string
	}{
		{"canonical", "AB12CD34", "AB12CD34"},
		{"lowercase", "ab12cd34", "AB12CD34"},
		{"dash and spaces", " AB12-CD34 ", "AB12CD34"},
		{"look-alikes O I L", "OIL0ABCD", "0110ABCD"},
		{"lowercase look-alikes", "oil0abcd", "0110ABCD"},
		{"U is not in the alphabet", "AB12CD3U", ""},
		{"seven characters", "AB12CD3", ""},
		{"nine characters", "AB12CD345", ""},
		{"empty", "", ""},
		{"punctuation", "AB12CD3!", ""},
		{"non-ASCII letter", "AB12CD3É", ""},
		{"long s uppercases to S", "AB12CD3ſ", ""},
		{"only dashes", "--------", ""},
		{"too long before cleaning", strings.Repeat("-", 30) + "AB12CD34", ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := NormalizeCode(tc.input)
			if tc.want == "" {
				if !errors.Is(err, ErrInvalidCode) {
					t.Fatalf("NormalizeCode(%q) = %q, %v; want ErrInvalidCode", tc.input, got, err)
				}
				return
			}
			if err != nil {
				t.Fatalf("NormalizeCode(%q): %v", tc.input, err)
			}
			if got != tc.want {
				t.Errorf("NormalizeCode(%q) = %q, want %q", tc.input, got, tc.want)
			}
		})
	}
}

// Every code NewCode makes must survive NormalizeCode unchanged.
func TestNewCodeIsAlreadyNormal(t *testing.T) {
	for range 1000 {
		code, err := NewCode(rand.Reader)
		if err != nil {
			t.Fatalf("NewCode: %v", err)
		}
		got, err := NormalizeCode(code)
		if err != nil || got != code {
			t.Fatalf("NormalizeCode(%q) = %q, %v", code, got, err)
		}
	}
}
