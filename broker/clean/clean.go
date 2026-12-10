package clean

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/url"
	"sort"

	"github.com/awnumar/memguard"
)

const MinLength = 8
const maxOutput = 64 << 20

var ErrPurged = errors.New("the secrets broker lost its redaction patterns")
var ErrOutputTooLarge = errors.New("redacted output exceeded 64 MiB")

type pattern struct {
	start int
	size  int
	first byte
	repl  []byte
}

type Cleaner struct {
	buf   *memguard.LockedBuffer
	pats  []pattern
	max   int
	first map[byte][]int
}

func Encodings(v []byte) [][]byte {
	s := string(v)
	forms := [][]byte{
		v,
		[]byte(base64.StdEncoding.EncodeToString(v)),
		[]byte(base64.RawStdEncoding.EncodeToString(v)),
		[]byte(base64.URLEncoding.EncodeToString(v)),
		[]byte(base64.RawURLEncoding.EncodeToString(v)),
		[]byte(url.QueryEscape(s)),
		[]byte(url.PathEscape(s)),
		[]byte(hex.EncodeToString(v)),
		bytes.ToUpper([]byte(hex.EncodeToString(v))),
	}
	var out [][]byte
	for _, f := range forms {
		dup := false
		for _, o := range out {
			if bytes.Equal(o, f) {
				dup = true
				break
			}
		}
		if !dup {
			out = append(out, f)
		} else {
			memguard.WipeBytes(f)
		}
	}
	return out
}

func New(values map[string][]byte) *Cleaner {
	c := &Cleaner{}
	forms := make([][]byte, 0)
	defer func() {
		for _, f := range forms {
			memguard.WipeBytes(f)
		}
	}()
	size := 0
	for name, v := range values {
		if len(v) < MinLength {
			continue
		}
		repl := []byte("[secret:" + name + "]")
		for _, f := range Encodings(v) {
			c.pats = append(c.pats, pattern{start: size, size: len(f), first: f[0], repl: repl})
			forms = append(forms, f)
			size += len(f)
			if len(f) > c.max {
				c.max = len(f)
			}
		}
	}
	if size > 0 {
		c.buf = memguard.NewBuffer(size)
		c.buf.Lock()
		data := c.buf.Bytes()
		// An overlapping purge may already have destroyed the new buffer.
		for _, f := range forms {
			n := copy(data, f)
			data = data[n:]
		}
		c.buf.Unlock()
		c.buf.Freeze()
	}
	sort.Slice(c.pats, func(i, j int) bool { return c.pats[i].size > c.pats[j].size })
	c.first = map[byte][]int{}
	for k, p := range c.pats {
		c.first[p.first] = append(c.first[p.first], k)
	}
	return c
}

func (c *Cleaner) Alive() bool {
	return c.buf == nil || c.buf.IsAlive()
}

func (c *Cleaner) scan(b []byte, cut int) ([]byte, []byte, error) {
	if cut > maxOutput {
		return nil, nil, ErrOutputTooLarge
	}
	if c == nil || c.buf == nil {
		return b[:cut], b[cut:], nil
	}
	// Purge takes the buffer's write lock before wiping and unmapping it.
	c.buf.RLock()
	defer c.buf.RUnlock()
	data := c.buf.Bytes()
	if len(data) == 0 {
		return nil, nil, ErrPurged
	}
	out := make([]byte, 0, min(cut, maxOutput))
	i := 0
	for i < cut {
		if len(out) == maxOutput {
			return nil, nil, ErrOutputTooLarge
		}
		matched := false
		for _, k := range c.first[b[i]] {
			p := c.pats[k]
			if p.size > 0 && p.size <= len(b)-i && bytes.Equal(b[i:i+p.size], data[p.start:p.start+p.size]) {
				if len(p.repl) > maxOutput-len(out) {
					return nil, nil, ErrOutputTooLarge
				}
				out = append(out, p.repl...)
				i += p.size
				matched = true
				break
			}
		}
		if !matched {
			out = append(out, b[i])
			i++
		}
	}
	return out, b[i:], nil
}

func (c *Cleaner) Clean(b []byte) ([]byte, error) {
	out, _, err := c.scan(b, len(b))
	return out, err
}

func (c *Cleaner) Destroy() {
	if c != nil && c.buf != nil {
		c.buf.Destroy()
	}
}

type Stream struct {
	c       *Cleaner
	pending []byte
}

func (c *Cleaner) Stream() *Stream { return &Stream{c: c} }

func (s *Stream) Write(chunk []byte) ([]byte, error) {
	buf := append(s.pending, chunk...)
	keep := 0
	if s.c != nil && s.c.max > 1 {
		keep = s.c.max - 1
	}
	if keep > len(buf) {
		keep = len(buf)
	}
	out, rest, err := s.c.scan(buf, len(buf)-keep)
	s.pending = append([]byte(nil), rest...)
	return out, err
}

func (s *Stream) Flush() ([]byte, error) {
	out, err := s.c.Clean(s.pending)
	s.pending = nil
	return out, err
}
