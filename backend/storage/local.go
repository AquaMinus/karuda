package storage

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// LocalStorage stores media objects on local disk under baseDir (used in personal/dev play without COS).
type LocalStorage struct {
	baseDir string
}

func NewLocalStorage(baseDir string) (*LocalStorage, error) {
	abs, err := filepath.Abs(baseDir)
	if err != nil {
		return nil, fmt.Errorf("resolve upload dir: %w", err)
	}
	if err := os.MkdirAll(abs, 0755); err != nil {
		return nil, fmt.Errorf("create upload dir: %w", err)
	}
	return &LocalStorage{baseDir: abs}, nil
}

func (s *LocalStorage) BaseDir() string {
	return s.baseDir
}

func (s *LocalStorage) fullPath(key string) string {
	clean := filepath.FromSlash(strings.TrimPrefix(filepath.ToSlash(key), "/"))
	return filepath.Join(s.baseDir, clean)
}

func (s *LocalStorage) Put(_ context.Context, key string, r io.Reader, _ int64, _ string) error {
	target := s.fullPath(key)
	if err := os.MkdirAll(filepath.Dir(target), 0755); err != nil {
		return err
	}
	f, err := os.Create(target)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = io.Copy(f, r)
	return err
}

func (s *LocalStorage) Delete(_ context.Context, key string) error {
	err := os.Remove(s.fullPath(key))
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

func (s *LocalStorage) URL(key string) string {
	if key == "" {
		return ""
	}
	return "/uploads/" + strings.TrimPrefix(filepath.ToSlash(key), "/")
}

func (s *LocalStorage) Exists(_ context.Context, key string) bool {
	if key == "" {
		return false
	}
	info, err := os.Stat(s.fullPath(key))
	return err == nil && !info.IsDir()
}
