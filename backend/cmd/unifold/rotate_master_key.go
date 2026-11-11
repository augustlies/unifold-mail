package main

import (
	"context"
	"crypto/subtle"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"

	"github.com/unifold-project/unifold/backend/internal/config"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const rotateUsageText = `Usage:
  unifold rotate-master-key --old-key <key> --new-key <key> [--key-file <path>] [--db <path>]
      Re-encrypt every mailbox DEK and TOTP secret under a new master key in
      one transaction, then atomically replace the key file (keeping a
      .old-<timestamp> backup). --key-file defaults to UNIFOLD_MASTER_KEY_FILE,
      then /etc/unifold/master.key when it exists.
      Keys accept 64 hex characters or base64 of 32 bytes.
`

// rotateEnv holds the process inputs the command reads, so tests can run
// without the real environment or /etc.
type rotateEnv struct {
	lookupEnv      func(string) (string, bool)
	defaultKeyFile string
}

func runRotateMasterKey(ctx context.Context, args []string, stdout io.Writer) error {
	return rotateMasterKey(ctx, args, stdout, rotateEnv{
		lookupEnv:      os.LookupEnv,
		defaultKeyFile: config.DefaultMasterKeyGeneratePath,
	})
}

func rotateMasterKey(ctx context.Context, args []string, stdout io.Writer, env rotateEnv) error {
	flags := flag.NewFlagSet("rotate-master-key", flag.ContinueOnError)
	// Parsing errors must not echo a key, so flag's own output is discarded
	// and only the sanitised error below is returned.
	flags.SetOutput(io.Discard)
	dbPath := flags.String("db", databasePath(), "SQLite database file")
	oldKey := flags.String("old-key", "", "current master key (hex or base64)")
	newKey := flags.String("new-key", "", "replacement master key (hex or base64)")
	keyFileFlag := flags.String("key-file", "", "master key file to replace")
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			fmt.Fprint(stdout, rotateUsageText)
			return nil
		}
		return errors.New("rotate-master-key: invalid arguments; run 'unifold rotate-master-key --help'")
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

	keyFile, err := resolveRotateKeyFile(*keyFileFlag, env)
	if err != nil {
		return err
	}
	if keyFile != "" {
		stored, err := config.ReadMasterKeyFile(keyFile)
		if err != nil {
			return fmt.Errorf("rotate-master-key: read key file: %w", err)
		}
		if subtle.ConstantTimeCompare(stored, oldKEK) != 1 {
			return fmt.Errorf("rotate-master-key: key file %q does not hold --old-key; nothing was changed", keyFile)
		}
	}

	database, err := db.Open(ctx, *dbPath)
	if err != nil {
		return err
	}
	defer database.Close()
	if err := database.Migrate(ctx); err != nil {
		return err
	}

	staged := ""
	if keyFile != "" {
		if staged, err = config.StageMasterKeyFile(keyFile, newKEK); err != nil {
			return fmt.Errorf("rotate-master-key: %w", err)
		}
	}
	repo := repository.New(database.SQLDB())
	rotated, err := repo.RotateMasterKey(ctx, oldKEK, newKEK)
	if err != nil {
		_ = config.DiscardStagedMasterKey(staged)
		return fmt.Errorf("rotate-master-key: database unchanged: %w", err)
	}
	fmt.Fprintf(stdout, "unifold: rotated %d mailbox DEK(s) and %d TOTP secret(s) in %s\n",
		rotated.Accounts, rotated.TOTPSecrets, database.Path())

	if keyFile == "" {
		fmt.Fprintf(stdout, "unifold: 未找到主密钥文件，请把新密钥写入 .env 的 %s 后重启\n", config.EnvMasterKey)
	} else {
		backup, err := config.CommitMasterKeyFile(keyFile, staged)
		if err != nil {
			fmt.Fprintf(stdout, "unifold: 数据库已改用新密钥，但替换密钥文件失败。新密钥在 %s，请手动执行：mv %s %s\n",
				staged, staged, keyFile)
			return fmt.Errorf("rotate-master-key: %w", err)
		}
		fmt.Fprintf(stdout, "unifold: 密钥文件 %s 已替换为新密钥\n", keyFile)
		if backup != "" {
			fmt.Fprintf(stdout, "unifold: 旧密钥备份在 %s；旧的整库快照仍需旧密钥才能恢复，请妥善保管\n", backup)
		}
		if _, ok := lookupNonEmpty(env, config.EnvMasterKey); ok {
			fmt.Fprintf(stdout, "unifold: 注意：%s 环境变量优先于密钥文件，请同时改为新密钥\n", config.EnvMasterKey)
		}
	}
	fmt.Fprintln(stdout, "unifold: 会话签名密钥随主密钥变化，所有登录会话将失效，重启后需要重新登录")
	return nil
}

// resolveRotateKeyFile picks the key file to replace: --key-file, then
// UNIFOLD_MASTER_KEY_FILE (both must exist), then the default path when it
// exists. An empty result means the key lives only in the environment.
func resolveRotateKeyFile(flagValue string, env rotateEnv) (string, error) {
	explicit := flagValue
	if explicit == "" {
		explicit, _ = lookupNonEmpty(env, config.EnvMasterKeyFile)
	}
	if explicit != "" {
		if _, err := os.Stat(explicit); err != nil {
			return "", fmt.Errorf("rotate-master-key: key file %q: %w", explicit, err)
		}
		return explicit, nil
	}
	if env.defaultKeyFile == "" {
		return "", nil
	}
	if _, err := os.Stat(env.defaultKeyFile); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", nil
		}
		return "", fmt.Errorf("rotate-master-key: key file %q: %w", env.defaultKeyFile, err)
	}
	return env.defaultKeyFile, nil
}

func lookupNonEmpty(env rotateEnv, name string) (string, bool) {
	if env.lookupEnv == nil {
		return "", false
	}
	value, ok := env.lookupEnv(name)
	if !ok || value == "" {
		return "", false
	}
	return value, true
}
