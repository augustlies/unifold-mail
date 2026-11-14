package api

import (
	"context"
	"sync"

	"github.com/unifold-project/unifold/backend/internal/aiclassify"
	"github.com/unifold-project/unifold/backend/internal/aiprovider"
	"github.com/unifold-project/unifold/backend/internal/db"
)

// startJanitor launches the periodic maintenance pass (M5-T05b) for the
// production stack. It only runs against a real *db.DB, reuses the runtime's
// attachment cache so trimming and downloads share one LRU, and returns a stop
// function that cancels the loop and waits until its goroutine has exited.
// stop is safe to call more than once; a nil-op is returned when the database
// is not a *db.DB.
func startJanitor(opts Options, runtime *runtimeMailServices) (stop func()) {
	database, ok := opts.Database.(*db.DB)
	if !ok || opts.Repo == nil {
		return func() {}
	}
	j := &db.Janitor{
		Store:    opts.Repo,
		DB:       database.SQLDB(),
		Interval: opts.JanitorInterval,
	}
	if runtime != nil && runtime.cache != nil {
		j.Cache = runtime.cache
	}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		j.Run(ctx)
	}()
	var once sync.Once
	return func() {
		once.Do(func() {
			cancel()
			<-done
		})
	}
}

// startAIClassifier launches the background AI email classification loop when
// backed by a real *db.DB.
func startAIClassifier(opts Options) (stop func()) {
	if _, ok := opts.Database.(*db.DB); !ok || opts.Repo == nil || len(opts.KEK) == 0 {
		return func() {}
	}
	clf := &aiclassify.Classifier{
		Repo:   opts.Repo,
		KEK:    opts.KEK,
		Events: opts.Events,
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		clf.Run(ctx)
	}()
	var once sync.Once
	return func() {
		once.Do(func() {
			cancel()
			<-done
		})
	}
}

// startAICatalogRefresh launches the daily AI provider catalog refresher when
// AICatalogURL is non-empty.
func startAICatalogRefresh(opts Options) (stop func()) {
	if opts.AICatalogURL == "" {
		return func() {}
	}
	refresher := &aiprovider.CatalogRefresher{
		URL: opts.AICatalogURL,
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		refresher.Run(ctx)
	}()
	var once sync.Once
	return func() {
		once.Do(func() {
			cancel()
			<-done
		})
	}
}
