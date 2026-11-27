package httpserver

import (
	"log/slog"
	"net/http"
	"time"

	"bomberman-dom/backend/internal/ws"
)

func New(addr, frontendDir string, sockets *ws.Handler, logger *slog.Logger) *http.Server {
	// mux determines which handler should process an incoming HTTP request based on its URL path and, when specified, HTTP method.
	mux := http.NewServeMux()

	mux.Handle("GET /ws", sockets)
	mux.Handle("GET /", http.FileServer(http.Dir(frontendDir))) // Serving frontend files

	return &http.Server{
		Addr:              addr,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelError), //This allows the HTTP server's internal errors to use your application's logging format.
	}
}
