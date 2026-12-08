package clean

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/url"
	"strings"
	"testing"

	"github.com/awnumar/memguard"
)

const canary = "canary-7f3c/9a2e+5b1d?x=1"

func TestCleansEveryEncoding(t *testing.T) {
	c := New(map[string][]byte{"key1": []byte(canary)})
	defer c.Destroy()
	for _, form := range []string{
		canary,
		base64.StdEncoding.EncodeToString([]byte(canary)),
		base64.RawURLEncoding.EncodeToString([]byte(canary)),
		url.QueryEscape(canary),
		url.PathEscape(canary),
		hex.EncodeToString([]byte(canary)),
		strings.ToUpper(hex.EncodeToString([]byte(canary))),
	} {
		out, err := c.Clean([]byte("a " + form + " b"))
		if got := string(out); err != nil || got != "a [secret:key1] b" {
			t.Fatalf("%q -> %q", form, got)
		}
	}
}

func TestShortValuesAreSkipped(t *testing.T) {
	c := New(map[string][]byte{"pin": []byte("1234")})
	out, err := c.Clean([]byte("1234"))
	if err != nil || string(out) != "1234" {
		t.Fatal(string(out), err)
	}
}

func TestStreamAcrossChunks(t *testing.T) {
	c := New(map[string][]byte{"key1": []byte(canary)})
	defer c.Destroy()
	text := []byte("start " + canary + " middle " + base64.StdEncoding.EncodeToString([]byte(canary)) + " end")
	for size := 1; size < 12; size++ {
		s := c.Stream()
		var out bytes.Buffer
		for i := 0; i < len(text); i += size {
			end := i + size
			if end > len(text) {
				end = len(text)
			}
			chunk, err := s.Write(text[i:end])
			if err != nil {
				t.Fatal(err)
			}
			out.Write(chunk)
		}
		chunk, err := s.Flush()
		if err != nil {
			t.Fatal(err)
		}
		out.Write(chunk)
		if strings.Contains(out.String(), "canary") || out.String() != "start [secret:key1] middle [secret:key1] end" {
			t.Fatalf("size %d: %q", size, out.String())
		}
	}
}

func TestPurgedCleanerWithholdsOutput(t *testing.T) {
	c := New(map[string][]byte{"key1": []byte(canary)})
	stream := c.Stream()
	if _, err := stream.Write([]byte(canary)); err != nil {
		t.Fatal(err)
	}
	memguard.Purge()
	if out, err := c.Clean([]byte(canary)); len(out) != 0 || !errors.Is(err, ErrPurged) {
		t.Fatal("purged cleaner must fail closed", err)
	}
	if out, err := stream.Flush(); len(out) != 0 || !errors.Is(err, ErrPurged) {
		t.Fatal("purged stream must fail closed", err)
	}
}
