// Package session defines private session credentials and the reconnect policy.
package session

import (
	"crypto/rand"
	"encoding/hex"
	"time"
)

// Defines how long a disconnected player's slot remains reserved.
const GracePeriod = 30 * time.Second

// Token returns 256 unpredictable bits. Tokens must never be shared or logged.
func Token() string {
	var data [32]byte
	if _, err := rand.Read(data[:]); err != nil {
		panic("secure random source unavailable")
	}
	return hex.EncodeToString(data[:])
}

// Generates a random 128-bit identifier.
func ID() string {
	return Token()[:32]
}
