// Command server runs the Droplink pairing server.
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

// shutdownTimeout is how long open connections get to finish on shutdown.
const shutdownTimeout = 10 * time.Second

// sweepInterval is how often expired rooms are cleared from memory.
const sweepInterval = time.Minute

// main sets up JSON logging and runs the server.
func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))

	if err := run(logger); err != nil {
		logger.Error("server stopped", "err", err)
		os.Exit(1)
	}
}

// run starts the server and blocks until it fails or is told to stop.
func run(logger *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("load config: %w", err)
	}

	hub, err := ws.NewHub(cfg, logger)
	if err != nil {
		return fmt.Errorf("build hub: %w", err)
	}

	srv := &http.Server{
		Addr:    fmt.Sprintf(":%d", cfg.Port),
		Handler: newRouter(hub),
		// Every wait has a limit, so slow clients cannot hold the server.
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	// ctx is cancelled on Ctrl+C or Render's stop signal (SIGTERM).
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go hub.RunSweeper(ctx, sweepInterval)

	// Serve in a goroutine, so this one can wait for the stop signal.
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
	// http.Server does not know about open WebSockets, so close those first.
	if err := hub.Shutdown(shutdownCtx); err != nil {
		logger.Warn("some connections did not close in time")
	}
	if err := srv.Shutdown(shutdownCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("shutdown: %w", err)
	}
	return nil
}

// newRouter connects each URL path to its handler.
func newRouter(hub http.Handler) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", handleHealth)
	mux.Handle("GET /ws", hub)
	return mux
}

// handleHealth tells Render the server is up.
func handleHealth(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte("ok")) // nothing useful to do if the client hung up
}
