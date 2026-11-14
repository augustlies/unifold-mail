package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/unifold-project/unifold/backend/internal/aiprovider"
)

const (
	defaultURL = "https://models.dev/api.json"
	maxBytes   = 32 << 20
)

func main() {
	urlFlag := flag.String("url", defaultURL, "models.dev api.json URL")
	outFlag := flag.String("o", "", "output JSON path (required)")
	flag.Parse()

	if *outFlag == "" {
		fmt.Fprintln(os.Stderr, "error: -o is required")
		os.Exit(2)
	}

	client := &http.Client{Timeout: 60 * time.Second}
	resp, err := client.Get(*urlFlag)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: fetch %s: %v\n", *urlFlag, err)
		os.Exit(1)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		fmt.Fprintf(os.Stderr, "error: unexpected status %d\n", resp.StatusCode)
		os.Exit(1)
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes))
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: read body: %v\n", err)
		os.Exit(1)
	}

	cat, err := aiprovider.ConvertModelsDev(raw)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: convert: %v\n", err)
		os.Exit(1)
	}
	cat.Source = *urlFlag
	cat.License = "MIT License, Copyright (c) 2025 models.dev"
	cat.GeneratedAt = time.Now().UTC().Format(time.RFC3339)

	encoded, err := json.Marshal(cat)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: marshal: %v\n", err)
		os.Exit(1)
	}

	dir := filepath.Dir(*outFlag)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		fmt.Fprintf(os.Stderr, "error: mkdir %s: %v\n", dir, err)
		os.Exit(1)
	}

	tmp, err := os.CreateTemp(dir, ".models-dev-*.tmp")
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: create temp: %v\n", err)
		os.Exit(1)
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(append(encoded, '\n')); err != nil {
		tmp.Close()
		os.Remove(tmpPath)
		fmt.Fprintf(os.Stderr, "error: write temp: %v\n", err)
		os.Exit(1)
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpPath)
		fmt.Fprintf(os.Stderr, "error: close temp: %v\n", err)
		os.Exit(1)
	}
	if err := os.Rename(tmpPath, *outFlag); err != nil {
		os.Remove(tmpPath)
		fmt.Fprintf(os.Stderr, "error: rename: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("wrote %d providers to %s\n", len(cat.Providers), *outFlag)
}
