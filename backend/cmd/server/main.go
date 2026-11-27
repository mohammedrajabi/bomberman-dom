package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"bomberman-dom/backend/internal/httpserver"
	"bomberman-dom/backend/internal/ws"
)

func main() {
	// slog is Go's built-in package for structured logging
	logger := slog.New(slog.NewTextHandler(os.Stdout, nil)) //Creates a handler that formats logs as readable text.
	if err := run(logger); err != nil {
		logger.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	port := os.Getenv("PORT")
	// If the environment variable does not exist, set 8080 as the default port
	if port == "" {
		port = "8080"
	}

	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 {
		return fmt.Errorf("PORT must be an integer between 1 and 65535")
	}

	frontend := os.Getenv("FRONTEND_DIR")
	if frontend == "" {
		frontend = "frontend"
	}
	// Check whether the file exists
	// os.Stat() checks relative paths from the current working directory
	if info, err := os.Stat(filepath.Join(frontend, "index.html")); err != nil || info.IsDir() {
		return fmt.Errorf("frontend index.html not found in %q; run from the repository root or set FRONTEND_DIR", frontend)
	}

	// create a WebSocket handler
	sockets := ws.NewHandler(logger)
	defer sockets.Close() // Also stop the lobby clock if binding the listener fails.

	// creates and configures an HTTP server
	server := httpserver.New(":"+port, frontend, sockets, logger)

	// this handle graceful shutdown of server, allowing it to clean up resources before terminating.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// this starts listening for incoming TCP connections.
	listener, err := net.Listen("tcp", server.Addr)
	if err != nil {
		return err
	}

	result := make(chan error, 1)
	// The next instruction can execute while the server is running because of 'go'.
	go func() {
		// starting the server
		// When the server stops, its returned error is sent into the channel.
		result <- server.Serve(listener)
	}()

	logger.Info("server listening", "url", "http://localhost:"+port, "frontend", frontend)

	/*
		the below part of the code manages the server's lifecycle.
		It waits for either a server error or a shutdown signal, then performs a graceful shutdown.
	*/

	select {
	case err := <-result:
		sockets.Close()
		return err
	case <-ctx.Done():
		logger.Info("shutting down")
	}

	// This gives the HTTP server a limited amount of time to shut down gracefully.
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	// Stop upgrades and drain hijacked connections before draining HTTP requests.
	sockets.Close()

	// Gracefully shut down the HTTP server
	if err := server.Shutdown(shutdownCtx); err != nil {
		_ = server.Close()
		return err
	}

	// Check the final server result
	if err := <-result; !errors.Is(err, http.ErrServerClosed) {
		return err // only unexpected errors are returned.
	}

	return nil
}
