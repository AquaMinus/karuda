package config

import (
	"fmt"
	"os"
	"strings"
)

const DefaultJWTSecret = "karuta-secret-key"

type Config struct {
	Environment string
	BindAddr    string
	Port        string
	JWTSecret   string
	DBPath      string
	UploadDir   string
	StorageMode string

	// Invite system: "true" = require a one-time code from the database;
	// false = open registration.
	InviteRequired bool

	// COS object storage (optional in development/local storage mode; required in production unless STORAGE_MODE=local).
	COSSecretID  string
	COSSecretKey string
	COSBucket    string
	COSRegion    string
	COSCDNDomain string

	COSFixCacheOnStart bool

	QuotaUserBytes    int64
	QuotaDailyUploads int64
	UploadRateLimit   int
}

func Load() *Config {
	environment := getEnv("APP_ENV", "development")
	defaultBindAddr := ""
	if strings.EqualFold(environment, "production") {
		defaultBindAddr = "127.0.0.1"
	}
	secretID := getEnv("COS_SECRET_ID", "")
	secretKey := getEnv("COS_SECRET_KEY", "")
	defaultStorage := "local"
	if secretID != "" && secretKey != "" {
		defaultStorage = "cos"
	} else if strings.EqualFold(environment, "production") {
		defaultStorage = "cos"
	}

	return &Config{
		Environment: environment,
		BindAddr:    getEnv("BIND_ADDR", defaultBindAddr),
		Port:        getEnv("PORT", "18080"),
		JWTSecret:   getEnv("JWT_SECRET", DefaultJWTSecret),
		DBPath:      getEnv("DB_PATH", "./data/karuta.db"),
		UploadDir:   getEnv("UPLOAD_DIR", "./data/uploads"),
		StorageMode: getEnv("STORAGE_MODE", defaultStorage),

		InviteRequired: getEnv("INVITE_REQUIRED", "") == "true",

		COSSecretID:        secretID,
		COSSecretKey:       secretKey,
		COSBucket:          getEnv("COS_BUCKET", "karuta-1321249409"),
		COSRegion:          getEnv("COS_REGION", "ap-shanghai"),
		COSCDNDomain:       getEnv("COS_CDN_DOMAIN", ""),
		COSFixCacheOnStart: getEnv("COS_FIX_CACHE_ON_START", "") == "true",

		QuotaUserBytes:    getEnvInt64("QUOTA_USER_BYTES", 0),
		QuotaDailyUploads: getEnvInt64("QUOTA_DAILY_UPLOADS", 0),
		UploadRateLimit:   int(getEnvInt64("UPLOAD_RATE_LIMIT", 2000)),
	}
}

func getEnvInt64(key string, defaultVal int64) int64 {
	if v := os.Getenv(key); v != "" {
		var n int64
		if _, err := fmt.Sscanf(v, "%d", &n); err == nil {
			return n
		}
	}
	return defaultVal
}

func (c *Config) UseLocalStorage() bool {
	if strings.EqualFold(c.StorageMode, "local") {
		return true
	}
	return !strings.EqualFold(c.Environment, "production") && (c.COSSecretID == "" || c.COSSecretKey == "")
}

func (c *Config) Validate() error {
	if strings.EqualFold(c.Environment, "production") && (c.JWTSecret == DefaultJWTSecret || len(c.JWTSecret) < 32) {
		return fmt.Errorf("JWT_SECRET must contain at least 32 characters when APP_ENV=production")
	}
	if !c.UseLocalStorage() {
		if c.COSSecretID == "" || c.COSSecretKey == "" {
			return fmt.Errorf("COS_SECRET_ID and COS_SECRET_KEY are required when using COS storage")
		}
		if c.COSBucket == "" || c.COSRegion == "" {
			return fmt.Errorf("COS_BUCKET and COS_REGION are required when using COS storage")
		}
	}
	return nil
}

func getEnv(key, defaultVal string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return defaultVal
}
