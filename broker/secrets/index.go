package secrets

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"

	"github.com/anetrebskii/geckit/broker/store"
)

const IndexRecoveryMessage = "The secret index could not be restored from secrets.json.bak. Restore secrets.json from a backup of the broker folder. If you have only the encrypted items, keep a copy of the folder before resetting the index and re-entering the secrets."

var ErrIndex = errors.New("secrets index unavailable")

func (m *Manager) metaPath() string { return filepath.Join(m.dir, "secrets.json") }

func readIndex(path string) ([]byte, map[string]*Meta, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, nil, err
	}
	var list []*Meta
	if err := json.Unmarshal(data, &list); err != nil || list == nil {
		return nil, nil, errors.New("expected a JSON array of secrets")
	}
	metas := make(map[string]*Meta, len(list))
	for _, x := range list {
		if x == nil || !NamePattern.MatchString(x.Name) || !Kinds[x.Kind] || metas[x.Name] != nil {
			return nil, nil, errors.New("invalid or duplicate secret in index")
		}
		metas[x.Name] = x
	}
	return data, metas, nil
}

func (m *Manager) loadMetas() error {
	path := m.metaPath()
	data, metas, err := readIndex(path)
	if err == nil {
		m.metas, m.index = metas, data
		if _, _, err := readIndex(path + ".bak"); err != nil {
			if err := store.WriteDurable(path+".bak", data); err != nil {
				return fmt.Errorf("could not save a backup of the secrets index: %w", err)
			}
		}
		return nil
	}
	backup, previous, backupErr := readIndex(path + ".bak")
	if backupErr == nil {
		if err := store.WriteDurable(path, backup); err != nil {
			return fmt.Errorf("%w: could not restore the backup: %v", ErrIndex, err)
		}
		m.metas, m.index = previous, backup
		return nil
	}
	if errors.Is(err, os.ErrNotExist) && errors.Is(backupErr, os.ErrNotExist) {
		if files, ok := m.st.(interface{ HasItems() (bool, error) }); ok {
			hasItems, err := files.HasItems()
			if err != nil {
				return err
			}
			if hasItems {
				return fmt.Errorf("%w: encrypted items exist but both indexes are missing", ErrIndex)
			}
		}
		return nil
	}
	return fmt.Errorf("%w: primary: %v; backup: %v", ErrIndex, err, backupErr)
}

func (m *Manager) saveMetas() error {
	list := make([]*Meta, 0, len(m.metas))
	for _, x := range m.metas {
		list = append(list, x)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Name < list[j].Name })
	data, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return err
	}
	previous := m.index
	if previous == nil {
		previous = data
	}
	path := m.metaPath()
	if err := store.WriteDurable(path+".bak", previous); err != nil {
		return err
	}
	if err := store.WriteDurable(path, data); err != nil {
		return err
	}
	m.index = data
	return nil
}
