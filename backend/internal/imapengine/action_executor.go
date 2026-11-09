package imapengine

import (
	"context"
	"fmt"
	"strings"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// ActionQueue is the sync_actions slice the executor drains (AGENTS.md 铁律 3:
// every method takes userID first and filters on it).
type ActionQueue interface {
	ClaimPendingActions(ctx context.Context, userID, accountID string, limit int) ([]repository.SyncAction, error)
	MarkActionDone(ctx context.Context, userID string, id int64) error
	MarkActionFailed(ctx context.Context, userID string, id int64, errMsg string) error
}

// ActionExecutor replays the queued remote writes of one mailbox account on the
// Worker connection (slot 2), so the IDLE watcher is never interrupted
// (docs/DECISIONS.md D-10).
type ActionExecutor struct {
	queue   ActionQueue
	manager *AccountConnManager
	account *repository.Account
	// BatchSize bounds how many queued actions one pass claims; zero selects
	// DefaultActionBatchSize.
	BatchSize int
}

// DefaultActionBatchSize is the number of actions one Worker pass claims.
const DefaultActionBatchSize = 50

// NewActionExecutor wires an executor to one account and its connection manager.
func NewActionExecutor(queue ActionQueue, manager *AccountConnManager, account *repository.Account) *ActionExecutor {
	return &ActionExecutor{queue: queue, manager: manager, account: account, BatchSize: DefaultActionBatchSize}
}

// RunPendingActions claims one batch of queued actions and replays it. It
// returns the number of actions delivered; a failed action is recorded with
// MarkActionFailed and retried by a later pass, so one broken action never
// blocks the rest of the batch.
func (e *ActionExecutor) RunPendingActions(ctx context.Context, userID, accountID string) (int, error) {
	if err := e.validate(userID, accountID); err != nil {
		return 0, err
	}
	limit := e.BatchSize
	if limit <= 0 {
		limit = DefaultActionBatchSize
	}
	actions, err := e.queue.ClaimPendingActions(ctx, userID, accountID, limit)
	if err != nil {
		return 0, err
	}
	if len(actions) == 0 {
		return 0, nil
	}
	done := 0
	err = e.manager.WithWorker(ctx, func(client *imapclient.Client) error {
		for _, group := range groupActions(actions) {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := e.applyGroup(ctx, client, userID, group, &done); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return done, err
	}
	return done, nil
}

// validate rejects an executor wired to another account or a missing queue.
func (e *ActionExecutor) validate(userID, accountID string) error {
	if e == nil || e.queue == nil || e.manager == nil || e.account == nil {
		return fmt.Errorf("imapengine: action executor is not configured")
	}
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" {
		return fmt.Errorf("imapengine: user id and account id are required")
	}
	if userID != e.account.UserID || accountID != e.account.ID {
		return fmt.Errorf("imapengine: action executor belongs to another account")
	}
	return nil
}

// actionGroup is one remote write: the actions of a single folder and action
// type, merged into one UID set so a batch of 50 marks costs one command.
type actionGroup struct {
	actionType string
	source     string
	target     string
	uids       imap.UIDSet
	actions    []repository.SyncAction
}

// groupActions merges the claimed actions by (remote folder, action type,
// target folder). The order of first appearance is kept, so the queue is
// replayed in the order the user acted.
func groupActions(actions []repository.SyncAction) []*actionGroup {
	groups := make([]*actionGroup, 0, len(actions))
	index := make(map[string]*actionGroup, len(actions))
	for _, action := range actions {
		if action.RemoteUID <= 0 {
			continue
		}
		key := strings.Join([]string{action.RemoteFolder, action.ActionType, action.TargetRemoteFolder}, "\x00")
		group, ok := index[key]
		if !ok {
			group = &actionGroup{
				actionType: action.ActionType,
				source:     action.RemoteFolder,
				target:     action.TargetRemoteFolder,
			}
			index[key] = group
			groups = append(groups, group)
		}
		group.uids.AddNum(imap.UID(action.RemoteUID))
		group.actions = append(group.actions, action)
	}
	return groups
}

// applyGroup runs one merged remote write and settles every action it carries.
func (e *ActionExecutor) applyGroup(ctx context.Context, client *imapclient.Client, userID string, group *actionGroup, done *int) error {
	err := e.apply(ctx, client, group)
	for _, action := range group.actions {
		if err != nil {
			_ = e.queue.MarkActionFailed(ctx, userID, action.ID, err.Error())
			continue
		}
		if doneErr := e.queue.MarkActionDone(ctx, userID, action.ID); doneErr != nil {
			return doneErr
		}
		*done++
	}
	return nil
}

// apply dispatches one merged group to the matching IMAP command sequence.
func (e *ActionExecutor) apply(ctx context.Context, client *imapclient.Client, group *actionGroup) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	switch group.actionType {
	case repository.ActionMarkRead:
		return e.storeOnFolder(client, group, imap.StoreFlagsAdd, imap.FlagSeen)
	case repository.ActionMarkUnread:
		return e.storeOnFolder(client, group, imap.StoreFlagsDel, imap.FlagSeen)
	case repository.ActionStar:
		return e.storeOnFolder(client, group, imap.StoreFlagsAdd, imap.FlagFlagged)
	case repository.ActionUnstar:
		return e.storeOnFolder(client, group, imap.StoreFlagsDel, imap.FlagFlagged)
	case repository.ActionMarkAnswered:
		return e.storeOnFolder(client, group, imap.StoreFlagsAdd, imap.FlagAnswered)
	case repository.ActionDeletePermanently:
		return e.deletePermanently(client, group)
	case repository.ActionArchive, repository.ActionTrash, repository.ActionMove:
		return e.move(ctx, client, group)
	default:
		return fmt.Errorf("imapengine: unsupported action type %q", group.actionType)
	}
}

// storeOnFolder selects the folder of the group and applies one silent flag
// change to the whole merged UID set.
func (e *ActionExecutor) storeOnFolder(client *imapclient.Client, group *actionGroup, op imap.StoreFlagsOp, flag imap.Flag) error {
	if err := e.selectFolder(client, group.source); err != nil {
		return err
	}
	if err := storeFlags(client, group.uids, op, flag); err != nil {
		return fmt.Errorf("imapengine: store %s in %s: %w", flag, group.source, err)
	}
	return nil
}

// deletePermanently marks the UIDs \Deleted and clears them with the precise
// command the server supports: UID EXPUNGE with UIDPLUS, otherwise a plain
// EXPUNGE guarded by the same foreign-\Deleted check as the move fallback.
func (e *ActionExecutor) deletePermanently(client *imapclient.Client, group *actionGroup) error {
	if err := e.selectFolder(client, group.source); err != nil {
		return err
	}
	if err := storeFlags(client, group.uids, imap.StoreFlagsAdd, imap.FlagDeleted); err != nil {
		return fmt.Errorf("imapengine: mark deleted in %s: %w", group.source, err)
	}
	if client.Caps().Has(imap.CapUIDPlus) {
		if err := client.UIDExpunge(group.uids).Close(); err != nil {
			return fmt.Errorf("imapengine: uid expunge in %s: %w", group.source, err)
		}
		return nil
	}
	if _, err := expungeWhenSafe(client, group.uids); err != nil {
		return err
	}
	return nil
}

// move delivers ARCHIVE, TRASH and MOVE through the three-level fallback.
func (e *ActionExecutor) move(ctx context.Context, client *imapclient.Client, group *actionGroup) error {
	if strings.TrimSpace(group.target) == "" {
		return fmt.Errorf("imapengine: %s needs a target folder", group.actionType)
	}
	if _, err := MoveMessagesWithFallback(ctx, client, group.uids, group.source, group.target); err != nil {
		return err
	}
	return nil
}

// selectFolder selects the folder of a group, skipping the round trip when it
// is already the selected mailbox.
func (e *ActionExecutor) selectFolder(client *imapclient.Client, name string) error {
	if strings.TrimSpace(name) == "" {
		return fmt.Errorf("imapengine: action needs a remote folder")
	}
	if sameMailbox(client.Mailbox(), name) {
		return nil
	}
	if _, err := client.Select(name, selectOptions(client)).Wait(); err != nil {
		return fmt.Errorf("imapengine: select %s: %w", name, err)
	}
	return nil
}
