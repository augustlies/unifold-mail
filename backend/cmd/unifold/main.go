// Command unifold is the single executable of the Unifold mail gateway.
//
// Subcommands:
//
//	unifold serve              start the service (HTTP API lands in M1-T05)
//	unifold rotate-master-key  re-wrap every mailbox DEK under a new key
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/unifold-project/unifold/backend/internal/config"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const (
	defaultDBPath = "./data/unifold.db"
	defaultAddr   = ":8080"

	// EnvDBPath overrides the SQLite file location.
	EnvDBPath = "UNIFOLD_DB_PATH"
	// EnvAdminPassword supplies the first-run administrator password. It is
	// read once and never echoed, logged or written to the database.
	EnvAdminPassword = "UNIFOLD_ADMIN_PASSWORD"
	// EnvAdminUsername overrides the default "admin" login name.
	EnvAdminUsername = "UNIFOLD_ADMIN_USERNAME"

	shutdownTimeout = 10 * time.Second
)

const usageText = `Unifold —— self-hosted multi-mailbox gateway

Usage:
  unifold serve [--db <path>] [--addr <listen>]
      Start the service. On the very first start the administrator account is
      created from UNIFOLD_ADMIN_PASSWORD (and optional UNIFOLD_ADMIN_USERNAME).

  unifold rotate-master-key --old-key <key> --new-key <key> [--db <path>]
      Re-wrap every mailbox DEK under a new master key inside one transaction.
      Credentials stay untouched, so no mailbox has to be re-authorised.
      Keys accept 64 hex characters or base64 of 32 bytes.
`

func main() {
	if err := run(context.Background(), os.Args[1:], os.Stdout, os.Stderr); err != nil {
		fmt.Fprintf(os.Stderr, "unifold: %v\n", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string, stdout, stderr io.Writer) error {
	if len(args) == 0 {
		fmt.Fprint(stdout, usageText)
		return errors.New("missing subcommand")
	}
	switch args[0] {
	case "serve":
		return runServe(ctx, args[1:], stdout, stderr)
	case "rotate-master-key":
		return runRotateMasterKey(ctx, args[1:], stdout)
	case "help", "-h", "--help":
		fmt.Fprint(stdout, usageText)
		return nil
	default:
		fmt.Fprint(stdout, usageText)
		return fmt.Errorf("unknown subcommand %q", args[0])
	}
}

func runServe(ctx context.Context, args []string, stdout, stderr io.Writer) error {
	flags := flag.NewFlagSet("serve", flag.ContinueOnError)
	flags.SetOutput(stderr)
	dbPath := flags.String("db", databasePath(), "SQLite database file")
	addr := flags.String("addr", defaultAddr, "HTTP listen address")
	if err := flags.Parse(args); err != nil {
		return fmt.Errorf("serve: %w", err)
	}

	cfg, err := config.Load()
	if err != nil {
		return err
	}

	database, err := db.Open(ctx, *dbPath)
	if err != nil {
		return err
	}
	defer database.Close()
	if err := database.Migrate(ctx); err != nil {
		return err
	}

	repo := repository.New(database.SQLDB())
	if err := bootstrapAdmin(ctx, repo, stdout); err != nil {
		return err
	}
	fmt.Fprintf(stdout, "unifold: master key source=%s\n", cfg.MasterKeySource)

	stopCtx, stop := signal.NotifyContext(ctx, os.Interrupt, syscall.SIGTERM)
	defer stop()

	server := &http.Server{
		Addr:              *addr,
		Handler:           apiNotReadyHandler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	serverErr := make(chan error, 1)
	go func() { serverErr <- server.ListenAndServe() }()
	fmt.Fprintf(stdout, "unifold: listening on %s (db %s)\n", *addr, database.Path())

	select {
	case err := <-serverErr:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return fmt.Errorf("serve: %w", err)
	case <-stopCtx.Done():
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	if err := server.Shutdown(shutdownCtx); err != nil {
		return fmt.Errorf("serve: shutdown: %w", err)
	}
	return nil
}

// bootstrapAdmin creates the built-in administrator when the users table is
// empty. The initial password must come from the environment; it is never
// generated, printed or logged (AGENTS.md 铁律 6).
func bootstrapAdmin(ctx context.Context, repo *repository.Repository, stdout io.Writer) error {
	hasUsers, err := repo.HasUsers(ctx)
	if err != nil {
		return err
	}
	if hasUsers {
		fmt.Fprintln(stdout, "unifold: user table already initialised")
		return nil
	}
	password := os.Getenv(EnvAdminPassword)
	if password == "" {
		return errors.New("serve: no user exists yet; set " + EnvAdminPassword +
			" to create the first administrator")
	}
	username := os.Getenv(EnvAdminUsername)
	if username == "" {
		username = "admin"
	}
	hash, err := crypto.HashPassword(password)
	if err != nil {
		return err
	}
	admin, created, err := repo.EnsureAdmin(ctx, username, hash)
	if err != nil {
		return err
	}
	if created {
		fmt.Fprintf(stdout, "unifold: created administrator %q\n", admin.Username)
	}
	return nil
}

func runRotateMasterKey(ctx context.Context, args []string, stdout io.Writer) error {
	flags := flag.NewFlagSet("rotate-master-key", flag.ContinueOnError)
	// Parsing errors must not echo a key, so flag's own output is discarded
	// and only the sanitised error below is returned.
	flags.SetOutput(io.Discard)
	dbPath := flags.String("db", databasePath(), "SQLite database file")
	oldKey := flags.String("old-key", "", "current master key (hex or base64)")
	newKey := flags.String("new-key", "", "replacement master key (hex or base64)")
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			fmt.Fprint(stdout, usageText)
			return nil
		}
		return errors.New("rotate-master-key: invalid arguments; run 'unifold --help'")
	}
	if *oldKey == "" || *newKey == "" {
		return errors.New("rotate-master-key: --old-key and --new-key are required")
	}
	oldKEK, err := config.ParseMasterKey(*oldKey)
	if err != nil {
		return fmt.Errorf("rotate-master-key: --old-key: %w", err)
	}
	newKEK, err := config.ParseMasterKey(*newKey)
	if err != nil {
		return fmt.Errorf("rotate-master-key: --new-key: %w", err)
	}

	database, err := db.Open(ctx, *dbPath)
	if err != nil {
		return err
	}
	defer database.Close()
	if err := database.Migrate(ctx); err != nil {
		return err
	}

	repo := repository.New(database.SQLDB())
	rotated, err := repo.RotateAllAccountDEKs(ctx, oldKEK, newKEK)
	if err != nil {
		return fmt.Errorf("rotate-master-key: %w", err)
	}
	fmt.Fprintf(stdout, "unifold: rotated %d mailbox DEK(s) in %s\n", rotated, database.Path())
	fmt.Fprintf(stdout, "unifold: now replace the stored master key with the new one (%s or the key file) before restarting\n", config.EnvMasterKey)
	return nil
}

// apiNotReadyHandler answers every request until the HTTP router arrives in
// M1-T05, so `serve` is a real listening process from day one.
func apiNotReadyHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = io.WriteString(w, `{"error":"api_not_available","message":"Unifold HTTP API is not available in this build yet"}`+"\n")
	})
}

func databasePath() string {
	if path := os.Getenv(EnvDBPath); path != "" {
		return path
	}
	return defaultDBPath
}
