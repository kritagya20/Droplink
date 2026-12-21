// Command server runs the Droplink pairing server.
//
// Phase 0: it serves /health and a /ws echo, to prove the live website can
// open a WebSocket to the live server.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/kritagya20/droplink/server/internal/config"
	"github.com/kritagya20/droplink/server/internal/ws"
)

// shutdownTimeout is how long open connections get to finish when Render
// stops the server.
const shutdownTimeout = 10 * time.Second

func main() {
	// One JSON log line per event, written to standard output, which Render
	// shows in its Logs tab.
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))

	if err := run(logger); err != nil {
		logger.Error("server stopped", "err", err)
		os.Exit(1)
	}
}

// run holds the real work, so main stays tiny and every error has one exit.
func run(logger *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("load config: %w", err)
	}

	srv := &http.Server{
		Addr:    fmt.Sprintf(":%d", cfg.Port),
		Handler: newRouter(cfg, logger),
		// Every wait has a limit, so slow clients cannot hold the server.
		// WebSocket connections set their own read and write deadlines once
		// accepted; these cover the HTTP part before that.
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	// ctx is cancelled when the process receives Ctrl+C (SIGINT) or the
	// stop signal Render sends (SIGTERM).
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Start the server in its own goroutine, so this one can wait for a stop
	// signal at the same time.
	serveErr := make(chan error, 1)
	go func() {
		logger.Info("server started", "port", cfg.Port)
		serveErr <- srv.ListenAndServe()
	}()

	select {
	case err := <-serveErr:
		return fmt.Errorf("listen: %w", err)
	case <-ctx.Done():
		logger.Info("shutting down")
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("shutdown: %w", err)
	}
	return nil
}

// newRouter connects each URL path to its handler.
func newRouter(cfg config.Config, logger *slog.Logger) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", handleHealth)
	mux.Handle("GET /ws", ws.NewEchoHandler(cfg.AllowedOrigins, logger))
	mux.HandleFunc("GET /debug/ip", handleDebugIP) // TEMPORARY: see debugip.go
	return mux
}

// handleHealth tells Render the server is up. It reveals nothing else.
func handleHealth(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte("ok")) // nothing useful to do if the client hung up
}
