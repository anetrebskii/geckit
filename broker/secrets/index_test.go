package secrets

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/anetrebskii/geckit/broker/store"
)

func TestCorruptIndexRestoresPreviousSnapshot(t *testing.T) {
	m, _ := newManager(t)
	meta := Meta{Name: "db", Kind: "command", Places: []string{"psql"}, Lifetime: "keep"}
	save(t, m, meta, "value-original")
	if _, err := m.Update("db", []string{"psql"}, "updated note", "", "keep"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(m.metaPath(), make([]byte, len(m.index)), 0o600); err != nil {
		t.Fatal(err)
	}
	reopened, err := New(m.st, m.dir)
	if err != nil {
		t.Fatal(err)
	}
	if got, ok := reopened.Peek("db"); !ok || got.Note != "" {
		t.Fatalf("previous index was not recovered: %+v", got)
	}
	l, err := reopened.Acquire("db", Use{Kind: "command", Place: "psql"})
	if err != nil {
		t.Fatal(err)
	}
	l.Done(false, "")
	if _, _, err := readIndex(m.metaPath()); err != nil {
		t.Fatal("recovery did not repair the primary index", err)
	}
}

func TestCorruptIndexWithoutBackupIsReportedAndPreserved(t *testing.T) {
	for _, damaged := range [][]byte{make([]byte, 3199), []byte("null"), []byte("[null]")} {
		dir := t.TempDir()
		path := filepath.Join(dir, "secrets.json")
		if err := os.WriteFile(path, damaged, 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := New(store.NewMemory(), dir); !errors.Is(err, ErrIndex) {
			t.Fatalf("expected an index error, got %v", err)
		}
		if data, err := os.ReadFile(path); err != nil || !bytes.Equal(data, damaged) {
			t.Fatal("damaged index was overwritten", err)
		}
	}
}

func TestMissingIndexesWithSealedItemsAreReported(t *testing.T) {
	dir := t.TempDir()
	st := store.NewAESFiles(filepath.Join(dir, "items"), make([]byte, 32), "test")
	if err := st.Put("db", []byte("test payload")); err != nil {
		t.Fatal(err)
	}
	if _, err := New(st, dir); !errors.Is(err, ErrIndex) {
		t.Fatalf("expected an index error, got %v", err)
	}
}
