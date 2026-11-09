package imapengine

import (
	"context"
	"fmt"
	"strings"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
)

// MoveLevel is the fallback level a move used, chosen from the capabilities the
// server advertises (docs/DECISIONS.md D-15).
type MoveLevel int

const (
	// MoveLevelMove is RFC 6851 UID MOVE: one atomic command.
	MoveLevelMove MoveLevel = 1
	// MoveLevelUIDPlus is COPY + \Deleted + UID EXPUNGE (RFC 4315): only the
	// moved UIDs are expunged, so a \Deleted message of another client survives.
	MoveLevelUIDPlus MoveLevel = 2
	// MoveLevelExpunge is COPY + \Deleted + a guarded plain EXPUNGE, for servers
	// without UIDPLUS. The global EXPUNGE only runs when the folder holds no
	// \Deleted message other than the ones this move marked.
	MoveLevelExpunge MoveLevel = 3
)

// String renders the level for logs and tests.
func (l MoveLevel) String() string {
	switch l {
	case MoveLevelMove:
		return "move"
	case MoveLevelUIDPlus:
		return "uidplus"
	case MoveLevelExpunge:
		return "expunge"
	default:
		return "unknown"
	}
}

// MoveResult reports how a move was delivered.
type MoveResult struct {
	Level MoveLevel
	// Expunged is false when the Level 3 guard skipped the global EXPUNGE
	// because another client had already marked a message \Deleted; the moved
	// messages then keep their \Deleted flag and disappear on the next expunge.
	Expunged bool
}

// MoveMessagesWithFallback moves uidSet from srcMailbox to dstMailbox, picking
// the cheapest command sequence the server supports:
//
//  1. MOVE (RFC 6851): UID MOVE.
//  2. UIDPLUS (RFC 4315): UID COPY, UID STORE +FLAGS.SILENT (\Deleted),
//     UID EXPUNGE.
//  3. Neither: UID COPY, UID STORE +FLAGS.SILENT (\Deleted), then a plain
//     EXPUNGE only when UID SEARCH DELETED shows no foreign \Deleted message.
//
// The caller must have selected srcMailbox on client. A failed step stops the
// sequence, so a mailbox is never expunged without its copy having landed.
func MoveMessagesWithFallback(ctx context.Context, client *imapclient.Client, uidSet imap.UIDSet, srcMailbox, dstMailbox string) (*MoveResult, error) {
	if client == nil {
		return nil, fmt.Errorf("imapengine: move needs a connection")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(uidSet) == 0 {
		return nil, fmt.Errorf("imapengine: move needs at least one uid")
	}
	if strings.TrimSpace(dstMailbox) == "" {
		return nil, fmt.Errorf("imapengine: move needs a destination mailbox")
	}
	if strings.TrimSpace(srcMailbox) != "" && !sameMailbox(client.Mailbox(), srcMailbox) {
		if _, err := client.Select(srcMailbox, selectOptions(client)).Wait(); err != nil {
			return nil, fmt.Errorf("imapengine: select %s: %w", srcMailbox, err)
		}
	}
	caps := client.Caps()
	switch {
	case caps.Has(imap.CapMove):
		if _, err := client.Move(uidSet, dstMailbox).Wait(); err != nil {
			return nil, fmt.Errorf("imapengine: uid move to %s: %w", dstMailbox, err)
		}
		return &MoveResult{Level: MoveLevelMove, Expunged: true}, nil
	case caps.Has(imap.CapUIDPlus):
		if err := copyAndMarkDeleted(client, uidSet, dstMailbox); err != nil {
			return nil, err
		}
		if err := client.UIDExpunge(uidSet).Close(); err != nil {
			return nil, fmt.Errorf("imapengine: uid expunge: %w", err)
		}
		return &MoveResult{Level: MoveLevelUIDPlus, Expunged: true}, nil
	default:
		if err := copyAndMarkDeleted(client, uidSet, dstMailbox); err != nil {
			return nil, err
		}
		expunged, err := expungeWhenSafe(client, uidSet)
		if err != nil {
			return nil, err
		}
		return &MoveResult{Level: MoveLevelExpunge, Expunged: expunged}, nil
	}
}

// copyAndMarkDeleted runs the two steps every fallback shares: UID COPY into
// the destination, then UID STORE +FLAGS.SILENT (\Deleted) on the source.
func copyAndMarkDeleted(client *imapclient.Client, uidSet imap.UIDSet, dstMailbox string) error {
	if _, err := client.Copy(uidSet, dstMailbox).Wait(); err != nil {
		return fmt.Errorf("imapengine: uid copy to %s: %w", dstMailbox, err)
	}
	if err := storeFlags(client, uidSet, imap.StoreFlagsAdd, imap.FlagDeleted); err != nil {
		return fmt.Errorf("imapengine: mark deleted: %w", err)
	}
	return nil
}

// expungeWhenSafe runs the plain EXPUNGE of Level 3 only when the folder holds
// no \Deleted message outside uidSet. A foreign \Deleted message means another
// client is mid-delete, so the global EXPUNGE is skipped to avoid destroying
// mail this engine never touched; the moved messages keep \Deleted and vanish
// on the next expunge.
func expungeWhenSafe(client *imapclient.Client, uidSet imap.UIDSet) (bool, error) {
	deleted, err := searchDeleted(client)
	if err != nil {
		return false, err
	}
	for _, uid := range deleted {
		if !uidSet.Contains(uid) {
			return false, nil
		}
	}
	if err := client.Expunge().Close(); err != nil {
		return false, fmt.Errorf("imapengine: expunge: %w", err)
	}
	return true, nil
}

// searchDeleted returns the UIDs the selected mailbox reports as \Deleted.
func searchDeleted(client *imapclient.Client) ([]imap.UID, error) {
	data, err := client.UIDSearch(&imap.SearchCriteria{Flag: []imap.Flag{imap.FlagDeleted}}, nil).Wait()
	if err != nil {
		return nil, fmt.Errorf("imapengine: search deleted: %w", err)
	}
	if data == nil {
		return nil, nil
	}
	uids, ok := data.All.(imap.UIDSet)
	if !ok {
		return nil, nil
	}
	return uidsSlice(uids), nil
}

// uidsSlice flattens a UIDSet into the UIDs it denotes. A dynamic set (a "*"
// range) cannot be flattened without the mailbox state, so it is reported as
// the single UID 0, which no real message carries.
func uidsSlice(set imap.UIDSet) []imap.UID {
	if set.Dynamic() {
		return []imap.UID{0}
	}
	out := make([]imap.UID, 0, len(set))
	for _, rng := range set {
		for uid := rng.Start; uid <= rng.Stop; uid++ {
			out = append(out, uid)
		}
	}
	return out
}

// sameMailbox reports whether the selected mailbox is name. Servers echo the
// name they were given, but a case-insensitive comparison keeps INBOX stable.
func sameMailbox(selected *imapclient.SelectedMailbox, name string) bool {
	if selected == nil {
		return false
	}
	return strings.EqualFold(selected.Name, name)
}

// storeFlags applies one flag operation to a UID set with a single silent
// UID STORE, which is what the action executor batches per folder.
func storeFlags(client *imapclient.Client, uidSet imap.UIDSet, op imap.StoreFlagsOp, flags ...imap.Flag) error {
	cmd := client.Store(uidSet, &imap.StoreFlags{Op: op, Silent: true, Flags: flags}, nil)
	return cmd.Close()
}
