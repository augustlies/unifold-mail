# Design: Property-based tests for the security core

## Approach

`testing/quick` drives every property. Each property is a `func(seed int64) bool`; the generator builds its input from `rand.New(rand.NewSource(seed))`, which gives full control over input shape (size classes, hostile fragments, mutation operators) and a reproducible failure message (`failed on input <seed>`). `quick.Config{MaxCount, Rand}` uses a fixed seed (`20260131`) so runs are deterministic. A tiny `pbtCheck` helper per package wraps the config. No shrinking: the seed replaces it.

Stateful properties (approval queue, MCP) run against the real SQLite repository, the real handlers and the in-memory `fakemail` SMTP server that the existing tests already use, plus an in-test model.

## Properties

### `backend/internal/crypto/crypto_property_test.go`

| ID | Name | Generator | Invariant | Security reason |
| :-- | :-- | :-- | :-- | :-- |
| P-CRYPTO-1 | SealOpenRoundTrip | random 32-byte key; plaintext of 0, 1-16, <512, <8 KiB, 64-128 KiB bytes | `Open(Seal(p)) == p` | stored credentials must decrypt exactly |
| P-CRYPTO-2 | SealIsRandomized | same key and plaintext sealed twice | nonce and payload differ; payload does not contain plaintext | nonce reuse breaks GCM |
| P-CRYPTO-3 | OpenRejectsWrongKey | second random key | `ErrDecrypt`, nil plaintext | wrong KEK must never yield data |
| P-CRYPTO-4 | OpenRejectsBitFlip | decode envelope, flip 1 bit of nonce (25%) or payload | error | integrity of stored ciphertext |
| P-CRYPTO-5 | TruncationAndExtension | drop 1..n trailing payload bytes, append bytes, shorten nonce | error | truncated DB values rejected |
| P-CRYPTO-6 | NeverReturnsWrongPlaintext | replace one character of the encoded string by a char from Base64 / separators / NUL / non-ASCII | error, or original plaintext (Base64 padding-bit aliasing) | silent corruption is the worst outcome |
| P-CRYPTO-7 | RejectsGarbage | random bytes, or well-shaped random nonce/payload | error, no panic | parser robustness |
| P-CRYPTO-8 | InvalidKeyLength | key length 0..99 except 32 | `ErrInvalidKey` from Seal, Open, SealCredential, RewrapDEK | bad config fails closed |
| P-CRYPTO-9 | CredentialEnvelopeRoundTrip | KEK, plaintext, version -1..3 | roundtrip, version default, fresh DEK per seal | envelope encryption |
| P-CRYPTO-10 | CredentialEnvelopeTampering | mix halves of two credentials, bit flips in either half, wrong KEK | error | DEK/credential binding |
| P-CRYPTO-11 | RewrapDEKPreservesCredential | old/new KEK | new KEK opens, old KEK does not, credential ciphertext unchanged | lossless master-key rotation |
| P-CRYPTO-12 | PasswordHashVerify | random bytes, CJK or long passwords (4 runs: Argon2id is 64 MiB) | right password true, other false, PHC string parses | login |
| P-CRYPTO-13 | VerifyPasswordRejectsGarbageHash | random bytes, absurd Argon2 parameters, `$` noise | `(false, err)`, no panic, no huge allocation | tampered DB row cannot exhaust memory |
| P-CRYPTO-14 | BackupRoundTrip | random printable password >= 8 runes, payload up to 4 KiB (4 runs) | roundtrip; no password/payload in package | backup confidentiality |
| P-CRYPTO-15 | BackupTampering | flip bit in salt / nonce / ciphertext, truncate, extend, change format, wrong password (3 runs) | rejected | backup integrity |
| P-CRYPTO-16 | BackupPasswordMinimumLength | 0..7 CJK runes (3 bytes each) | `ErrBackupPasswordTooShort` | length counts runes |
| P-CRYPTO-17 | BackupDecryptRejectsGarbage | random bytes | error, no panic | import robustness |
| P-CRYPTO-18 | TOTPWindow | random secret and time | step -1/0/+1 codes validate, steps +/-2 do not, random 6 digits valid iff in window | 2FA window |
| P-CRYPTO-19 | RecoveryCodeVerification | generated codes with case/dash/whitespace variants | verifies own hash only | one-time codes |

### `backend/internal/sanitizer/` (`sanitizer_property_test.go`, `prompt_guard_property_test.go`, `style_filter_property_test.go`)

| ID | Name | Generator | Invariant | Security reason |
| :-- | :-- | :-- | :-- | :-- |
| P-SAN-1 | CleanOutgoingHTMLNeverEmitsExecutableMarkup | 1-12 fragments from ~80 hostile ones (script, iframe, handlers, js/data/vbscript URLs in plain, mixed-case, entity and control-char forms, expression()/url()/@import CSS, parser confusion), random case, random `on*` attributes | output re-parsed: only whitelisted tags and attributes, no `on*`, link/image schemes in the allowlist, no forbidden style token, no raw `<script`/`<iframe`... | stored XSS in sent mail |
| P-SAN-2 | CleanOutgoingHTMLIdempotent | same | `clean(clean(x)) == clean(x)` | stable re-save |
| P-SAN-3 | CleanOutgoingHTMLKeepsPlainText | random text from letters, digits, CJK, punctuation | output equals trimmed input; escaped metacharacters stay text | no data loss |
| P-SAN-4 | CleanOutgoingHTMLArbitraryBytes | random bytes, optionally between hostile fragments | no panic, output clean | parser robustness |
| P-SAN-5 | SanitizeHTMLToTextDropsHiddenAndDangerous | unique sentinels inside removable containers (script, style, iframe, object, noscript, template, svg, form, comments), CSS/ARIA-hidden nodes (display, visibility, font-size, opacity, hidden, aria-hidden, text-indent, white-on-white, entity-encoded and commented styles) and visible wrappers | hidden/removed sentinels absent, visible present, stripped count >= 1 | hidden prompt injection never reaches an agent |
| P-SAN-6 | RenderedTextNeverHidesStyledText | same | CSS/ARIA-hidden text present for the reviewer, script/comment text absent | approval reviewer sees what the recipient could see |
| P-SAN-7 | PlainTextSurvivesSanitizing | words joined by spaces, bare or wrapped in p/div/span | unchanged by `SanitizeHTMLToText`, `CleanEmailBody` | no data loss |
| P-SAN-8 | TextSanitizersBoundedAndClean | random bytes, hostile fragments, >64 KiB multi-byte text | no panic, `len <= MaxSanitizedTextBytes`, valid UTF-8, no control/invisible runes | memory bound, no hidden characters |
| P-GUARD-1 | WrapUntrustedEmailSingleFrame | subject, sender, HTML, plain built from forged boundary tags (case, Unicode spaces, zero-width and control characters, unterminated, entity-encoded) and noise | exactly one frame; interior has no boundary tag after dropping spaces/format/control runes (oracle independent of the guard's regexes); header lines stay isolated | frame escape = prompt injection |
| P-GUARD-2 | EscapeUntrustedTagsIdempotentAndComplete | same text | `E(E(x)) == E(x)`; no tag left | idempotent escaping |
| P-GUARD-3 | WrapCleanTextStableUnderRewrap | wrap, then wrap the wrapped text | single frame both times | MCP paging re-frames text |
| P-GUARD-4 | WrapUntrustedFieldSingleLineFrame | forged tags plus `\n`, `\r\n`, U+2028 injection | one line, one frame, `""` stays `""` | header-field injection |
| P-GUARD-5 | WrapUntrustedEmailDropsHiddenInstructions | secret + forged tag inside hidden wrappers | secret absent, visible text kept | hidden instructions |
| P-GUARD-6 | StripsZeroWidthSeparatorsInForgedTags (known gap probe) | tag padded with U+180E | single frame | see `tasks.md`: skipped as KNOWN BUG while the gap exists |
| P-STYLE-1..5 | StyleFilter | hiding declarations in random spelling placed among harmless ones; harmless-only styles; hide/show overrides with and without `!important`; hidden/aria-hidden attributes and non-element nodes; junk and random-byte styles | hidden flagged, visible not, last effective wins, no panic | white-on-white/zero-size phishing text |

### Agent tokens

| ID | Package | Name | Generator | Invariant | Security reason |
| :-- | :-- | :-- | :-- | :-- | :-- |
| P-TOKEN-1 | middleware | ForgedAndMutatedTokensNeverAuthenticate | 8 mutation operators on a genuine token, random `gy_pat_` strings | 401 / no identity; genuine token still works | token guessing |
| P-TOKEN-2 | middleware | AuthorizationHeaderParsing | random header values with scheme variants | `bearerToken` = trimmed remainder or `""`; no identity | header parsing |
| P-TOKEN-3 | middleware | TokenHashing | random tokens and mutations | 64-hex, equals repository hash, distinct for distinct tokens | DB stores only the hash |
| P-TOKEN-4 | middleware | RevocationAndExpiryDecideAuthentication | revoked flag, expiry, clock at -1 ms / 0 / +1 ms around expiry | authenticated iff not revoked and now < expiry | revocation, expiry boundary |
| P-TOKEN-5 | middleware | PermissionHierarchy | known, padded, upper-case and junk levels | `Allows(have, want)` iff `idx(have) >= idx(want)`; only send satisfies send | privilege escalation |
| P-TOKEN-6 | middleware | MissingPermissionIsAlwaysDenied | random whitelist, approval flag, limit, ids | ctx guard and HTTP guard agree and deny; humans pass | scope independence |
| P-TOKEN-7 | middleware | IssuedTokenReachesOnlyItsPermissionLevel | tokens created at each level with random attributes through the real chain | route reached iff level sufficient, else 403 | end-to-end scope |
| P-TOKEN-8 | middleware | AccountAllowListEnforced | whitelists and ids from case/space variants, `*`, empty, random | Check == oracle; Filter agrees and keeps order; `*` cannot be claimed | tenant mailbox isolation |
| P-TOKEN-9 | middleware | AuthenticatedIdentityCarriesStoredWhitelist | stored lists of 0-3 ids | identity whitelist equals stored; default is `*` | whitelist survives storage |
| P-TOKEN-10 | middleware | FolderGuardAndPermanentDelete | role spellings, column names with SQL metacharacters, batches with `delete_permanently` variants | trash/junk hidden from agents, clause safe, batch refused | read/destroy guards |
| P-TOKEN-REPO-1 | repository | CreateAgentTokenInvariants | valid and invalid names, levels, id lists, limits | token shape, only prefix + hash stored, JSON hides credential data, normalisation, tenant-scoped revoke | credential storage |
| P-TOKEN-REPO-2 | repository | AgentTokenPlaintextsAreUnique | 300 tokens | no duplicates | entropy |

### Approval queue

| ID | Package | Name | Generator | Invariant | Security reason |
| :-- | :-- | :-- | :-- | :-- | :-- |
| P-APPR-1 | repository | ApprovalTransitionTable | all 25 status pairs, junk statuses | equals the documented table | one-way state machine |
| P-APPR-2 | repository | ApprovalStateMachineMatchesModel | 30 random `UpdateApprovalStatus` / `MarkApprovalSent` calls on 2-5 approvals of two tenants, legal and illegal pairs, replays, foreign callers, blank error text | changed iff owner and status matches `from`; illegal = `ErrInvalidArgument`; DB equals model; timestamps match status; foreign tenant gets `ErrNotFound` | compare-and-swap, no replay |
| P-APPR-3 | repository | ApprovalListMatchesModel | mixed statuses and tenants | list equals model, newest first, filtered, clamped | queue integrity |
| P-APPR-FLOW | handlers | ApprovalFlowNeverSendsWithoutApproval | 18 random ops per sequence: enqueue, approve, reject, replays, agent self-approval, foreign tenant, SMTP broken/healthy toggle, auto-send token with daily limit 2, racing approve vs reject, unknown id | responses equal model; fake SMTP count equals model; statuses legal; audit rows match | Iron Rule 9: no send without approval or limit |

### MCP

| ID | Name | Generator | Invariant | Security reason |
| :-- | :-- | :-- | :-- | :-- |
| P-MCP-1 | ReadTokenCannotWrite | write-tool arguments: well-formed, one field replaced by arbitrary JSON, field dropped, arbitrary object, non-object | never succeeds; well-formed -> `ERR_AGENT_FORBIDDEN_PERMISSION`; no SMTP, approval, draft or message change | least privilege |
| P-MCP-2 | OrganizeTokenCannotSendAndStaysInScope | same | send/draft denied; out-of-scope and trashed mail untouched | least privilege, folder guard |
| P-MCP-3 | SendTokenOnlyQueuesWithinScope | same, skewed towards valid sends | no SMTP delivery; success = `pending_approval` for whitelisted mailbox; no reply to out-of-scope mail | approval gate |
| P-MCP-4 | ToolsSurviveArbitraryArguments | every tool and an unknown name x every level x arbitrary arguments | HTTP < 500, no crash text, no leak of out-of-scope mail, server healthy afterwards | robustness, data isolation |

## Not covered (and why)

- Library `rapid` (shrinking, stateful `Check`): MPL-2.0, not allowed by Iron Rule 1. `testing/quick` has no shrinking; the printed seed is the reproduction handle.
- TOTP replay protection (`ConsumeTOTPStep`) and recovery-code single use: they live in the user repository and are covered by existing example tests; a model test would need an HTTP login fixture and was out of scope.
- Fuzzing with Go's native `go test -fuzz`: needs a corpus and long runs, not suitable for `go test ./...`.
- `wait_for_verification_code`: long-polling tool, excluded from the arbitrary-argument property to keep the run fast.
