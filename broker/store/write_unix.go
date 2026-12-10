//go:build !windows

package store

import (
	"os"
	"path/filepath"
)

func replaceFile(from, to string) error {
	dir, err := os.Open(filepath.Dir(to))
	if err != nil {
		return err
	}
	defer dir.Close()
	if err := os.Rename(from, to); err != nil {
		return err
	}
	return dir.Sync()
}
