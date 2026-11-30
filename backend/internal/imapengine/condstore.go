package imapengine

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Incremental sync policy (docs/BLUEPRINT.md §2.1, docs/DECISIONS.md D-15):
// servers with CONDSTORE/QRESYNC fetch only flag changes since the last
// highest_modseq; older servers reconcile flags of the last 30 days in batches
// of FlagReconcileBatchSize.
const (
	FlagReconcileBatchSize = 200
	FlagReconcileDays      = 30
)

// SyncFolderIncremental runs the incremental sync of one already-initialised
// folder (docs/BLUEPRINT.md §2.1):
//  1. If the remote UIDVALIDITY changed, drop local messages of this folder and
//     fall back to a fresh initial sync.
//  2. Fetch envelopes and snippets of new arrivals (UID >= folder.UIDNext).
//  3. Reconcile flags of existing messages (UID < folder.UIDNext) via CONDSTORE
//     CHANGEDSINCE when supported, or in 200-UID batches over the last 30 days.
//  4. Persist the updated uid_validity, uid_next and highest_modseq cursors.
func (w *SyncWorker) SyncFolderIncremental(ctx context.Context, userID string, account *repository.Account, folder *repository.Folder) error {
	if account == nil {
		return fmt.Errorf("imapengine: account is required")
	}
	if err := w.validate(userID, account.ID); err != nil {
		return err
	}
	if folder == nil || strings.TrimSpace(folder.ID) == "" {
		return fmt.Errorf("imapengine: folder is required")
	}
	return w.manager.WithWorker(ctx, func(client *imapclient.Client) error {
		selected, err := client.Select(folder.RemoteName, selectOptions(client)).Wait()
		if err != nil {
			return fmt.Errorf("imapengine: select %s: %w", folder.RemoteName, err)
		}
		if folder.UIDValidity > 0 && int64(selected.UIDValidity) != folder.UIDValidity {
			return w.rebuildFolderOnClient(ctx, client, userID, folder)
		}
		if err := w.syncNewUIDs(ctx, client, userID, folder, selected); err != nil {
			return err
		}
		if err := w.settleMovedPlaceholders(ctx, userID, folder, folder.UIDNext); err != nil {
			return err
		}
		highestModSeq, err := w.syncExistingFlags(ctx, client, userID, folder, selected)
		if err != nil {
			return err
		}
		uidNext := int64(selected.UIDNext)
		if uidNext < folder.UIDNext {
			uidNext = folder.UIDNext
		}
		return w.repo.UpdateFolderSyncState(ctx, userID, folder.ID,
			int64(selected.UIDValidity), uidNext, highestModSeq)
	})
}

func (w *SyncWorker) rebuildFolderOnClient(ctx context.Context, client *imapclient.Client,
	userID string, folder *repository.Folder) error {
	rebuilder, ok := w.repo.(FolderMessageRebuildRepository)
	if !ok {
		return fmt.Errorf("imapengine: repository cannot stage folder rebuilds")
	}
	rebuildID, err := rebuilder.BeginFolderMessageRebuild(ctx, userID, folder.ID)
	if err != nil {
		return err
	}
	committed := false
	defer func() {
		if committed {
			return
		}
		cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		_ = rebuilder.AbortFolderMessageRebuild(cleanupCtx, userID, rebuildID)
	}()

	initial, err := client.Select(folder.RemoteName, selectOptions(client)).Wait()
	if err != nil {
		return fmt.Errorf("imapengine: select %s for rebuild: %w", folder.RemoteName, err)
	}
	if initial == nil || int64(initial.UIDValidity) == folder.UIDValidity {
		return fmt.Errorf("imapengine: folder UIDVALIDITY did not change during rebuild")
	}
	rebuildWorker := *w
	rebuildWorker.rebuildID = rebuildID
	rebuildWorker.rebuildFolderID = folder.ID
	stable := false
	for pass := 0; pass < 3; pass++ {
		if pass > 0 {
			if err := rebuilder.ResetFolderMessageRebuildMessages(ctx, userID, rebuildID); err != nil {
				return err
			}
			rebuildWorker.rebuildUIDs = nil
			rebuildWorker.rebuildCandidates = nil
		}
		if err := rebuildWorker.syncInitialSelected(ctx, client, userID, folder, initial); err != nil {
			return err
		}
		latest, err := client.Select(folder.RemoteName, selectOptions(client)).Wait()
		if err != nil {
			return fmt.Errorf("imapengine: recheck %s UIDVALIDITY: %w", folder.RemoteName, err)
		}
		if latest == nil || latest.UIDValidity != initial.UIDValidity {
			return fmt.Errorf("imapengine: folder UIDVALIDITY changed again during rebuild")
		}
		if latest.UIDNext == initial.UIDNext && latest.NumMessages == initial.NumMessages {
			stable = true
			break
		}
		initial = latest
	}
	if !stable {
		return fmt.Errorf("imapengine: folder changed during each rebuild scan")
	}
	count, err := rebuilder.CommitFolderMessageRebuild(ctx, userID, rebuildID)
	if err != nil {
		return err
	}
	committed = true
	if reader, ok := w.repo.(rebuiltMessageReader); ok {
		for _, uid := range rebuildWorker.rebuildUIDs {
			message, err := reader.GetMessageByFolderUID(ctx, userID, folder.ID, int64(uid))
			if err == nil {
				w.applySenderRule(ctx, userID, folder, message)
			}
		}
	}
	if w.onBatchStored != nil {
		if err := w.onBatchStored(folder.ID, count); err != nil {
			return err
		}
	}
	return nil
}

// syncNewUIDs searches and fetches messages with UID >= folder.UIDNext in
// batches of SyncBatchSize, reusing the header + snippet pipeline.
func (w *SyncWorker) syncNewUIDs(ctx context.Context, client *imapclient.Client, userID string, folder *repository.Folder, selected *imap.SelectData) error {
	minUID := folder.UIDNext
	if minUID <= 0 {
		minUID = 1
	}
	if selected.UIDNext > 0 && int64(selected.UIDNext) <= minUID {
		return nil
	}
	var uidSet imap.UIDSet
	uidSet.AddRange(imap.UID(minUID), 0)
	criteria := &imap.SearchCriteria{UID: []imap.UIDSet{uidSet}}
	if folder.UIDNext <= 0 {
		if days := w.syncDays(); days > 0 {
			criteria.Since = w.now().AddDate(0, 0, -days)
		}
	}
	data, err := client.UIDSearch(criteria, nil).Wait()
	if err != nil {
		return fmt.Errorf("imapengine: search new uids: %w", err)
	}
	var uids []imap.UID
	for _, uid := range data.AllUIDs() {
		if int64(uid) >= minUID {
			uids = append(uids, uid)
		}
	}
	if len(uids) == 0 {
		return nil
	}
	sortUIDs(uids)
	return w.syncUIDBatches(ctx, client, userID, folder, uids)
}

// syncExistingFlags updates flags for messages with UID < folder.UIDNext and
// returns the new highest_modseq to persist on the folder.
func (w *SyncWorker) syncExistingFlags(ctx context.Context, client *imapclient.Client, userID string, folder *repository.Folder, selected *imap.SelectData) (int64, error) {
	highest := int64(selected.HighestModSeq)
	if folder.HighestModSeq > highest {
		highest = folder.HighestModSeq
	}
	maxExisting := folder.UIDNext - 1
	if maxExisting < 1 {
		return highest, nil
	}
	if supportsCondStore(client) && folder.HighestModSeq > 0 {
		return w.syncFlagsCondStore(ctx, client, userID, folder, imap.UID(maxExisting), highest)
	}
	if err := w.syncFlagsFallback(ctx, client, userID, folder, imap.UID(maxExisting)); err != nil {
		return 0, err
	}
	return highest, nil
}

// syncFlagsCondStore issues UID FETCH 1:<uid_next-1> (FLAGS) (CHANGEDSINCE <highest_modseq>)
// and applies the returned flag deltas in a single repository batch.
func (w *SyncWorker) syncFlagsCondStore(ctx context.Context, client *imapclient.Client, userID string, folder *repository.Folder, maxUID imap.UID, highest int64) (int64, error) {
	var set imap.UIDSet
	set.AddRange(1, maxUID)
	options := &imap.FetchOptions{
		UID:          true,
		Flags:        true,
		ModSeq:       true,
		ChangedSince: uint64(folder.HighestModSeq),
	}
	buffers, err := client.Fetch(set, options).Collect()
	if err != nil {
		return 0, fmt.Errorf("imapengine: fetch condstore flags: %w", err)
	}
	changes, maxModSeq := toFlagUpdates(buffers)
	if maxModSeq > highest {
		highest = maxModSeq
	}
	if err := w.repo.UpdateMessageFlagsBatch(ctx, userID, folder.ID, changes); err != nil {
		return 0, err
	}
	return highest, nil
}

// syncFlagsFallback reconciles flags on servers without CONDSTORE by searching
// existing messages in the last 30 days and fetching their FLAGS in batches of
// 200 UIDs.
func (w *SyncWorker) syncFlagsFallback(ctx context.Context, client *imapclient.Client, userID string, folder *repository.Folder, maxUID imap.UID) error {
	var rangeSet imap.UIDSet
	rangeSet.AddRange(1, maxUID)
	criteria := &imap.SearchCriteria{
		UID:   []imap.UIDSet{rangeSet},
		Since: w.now().AddDate(0, 0, -FlagReconcileDays),
	}
	data, err := client.UIDSearch(criteria, nil).Wait()
	if err != nil {
		return fmt.Errorf("imapengine: search fallback uids: %w", err)
	}
	var uids []imap.UID
	for _, uid := range data.AllUIDs() {
		if uid >= 1 && uid <= maxUID {
			uids = append(uids, uid)
		}
	}
	sortUIDs(uids)
	for start := 0; start < len(uids); start += FlagReconcileBatchSize {
		end := start + FlagReconcileBatchSize
		if end > len(uids) {
			end = len(uids)
		}
		batch := imap.UIDSetNum(uids[start:end]...)
		buffers, err := client.Fetch(batch, &imap.FetchOptions{UID: true, Flags: true}).Collect()
		if err != nil {
			return fmt.Errorf("imapengine: fetch fallback flags: %w", err)
		}
		changes, _ := toFlagUpdates(buffers)
		if err := w.repo.UpdateMessageFlagsBatch(ctx, userID, folder.ID, changes); err != nil {
			return err
		}
	}
	return nil
}

// toFlagUpdates converts fetched message buffers into repository UIDFlagUpdates
// and reports the largest ModSeq observed in the batch.
func toFlagUpdates(buffers []*imapclient.FetchMessageBuffer) ([]repository.UIDFlagUpdate, int64) {
	changes := make([]repository.UIDFlagUpdate, 0, len(buffers))
	var maxModSeq int64
	for _, buf := range buffers {
		if buf == nil || buf.UID == 0 {
			continue
		}
		modSeq := int64(buf.ModSeq)
		if modSeq > maxModSeq {
			maxModSeq = modSeq
		}
		changes = append(changes, repository.UIDFlagUpdate{
			UID:        int64(buf.UID),
			IsRead:     hasFlag(buf.Flags, imap.FlagSeen),
			IsStarred:  hasFlag(buf.Flags, imap.FlagFlagged),
			IsAnswered: hasFlag(buf.Flags, imap.FlagAnswered),
			ModSeq:     modSeq,
		})
	}
	return changes, maxModSeq
}

// supportsCondStore reports whether the server advertises CONDSTORE or QRESYNC.
func supportsCondStore(client *imapclient.Client) bool {
	caps := client.Caps()
	if caps == nil {
		return false
	}
	return caps.Has(imap.CapCondStore) || caps.Has(imap.CapQResync)
}

// selectOptions enables the CONDSTORE parameter on SELECT when the server
// advertises CONDSTORE or QRESYNC so the server returns HIGHESTMODSEQ.
func selectOptions(client *imapclient.Client) *imap.SelectOptions {
	if supportsCondStore(client) {
		return &imap.SelectOptions{CondStore: true}
	}
	return nil
}
