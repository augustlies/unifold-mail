# Requirements: Property-based tests for the security core (PBT)

> Kiroween 2026 hackathon. Tests only: no production code, no new dependency, `go.mod` / `go.sum` unchanged.
> Rules: `AGENTS.md` (Iron Rules 1, 2, 8, 9), `.kiro/steering/anti-spaghetti.md`, `.kiro/steering/code-map.md`.

## Glossary

- **Property**: an invariant that must hold for every input of a generated family, not for a few hand-picked examples.
- **Seed property**: a `func(seed int64) bool` run by `testing/quick`; all inputs are derived from `rand.New(rand.NewSource(seed))`, so the seed in a failure message reproduces the failing input.
- **Model**: a small in-test reimplementation of the documented rules, used as the oracle of a state-machine test.

## PBT-R1 Tooling and determinism

1. The tests SHALL use only the Go standard library (`testing/quick`, `math/rand`); `go.mod` and `go.sum` SHALL stay unchanged (Iron Rule 1: the common PBT library `pgregory.net/rapid` is MPL-2.0 and not on the allowlist).
2. WHEN a property runs THEN it SHALL use a `quick.Config` with a fixed `Rand` seed and a `MaxCount` between 3 and 600, so two runs execute the same cases.
3. The tests SHALL NOT change any non-`_test.go` file.
4. WHEN a property fails because of a real defect in production code THEN the test SHALL keep the property, call `t.Skip("KNOWN BUG: ...")`, and the defect SHALL be described in `tasks.md`.
5. The tests SHALL reuse the existing helpers of their package (`newTestRepo`, `newAgentTestRepo`, `newApprovalSendFixture`, `newSendEnv`, ...) instead of duplicating setup.
6. The added tests SHALL keep `go test -race ./...` of the backend fast (each package under ~25 s).

## PBT-R2 Crypto (`backend/internal/crypto`)

1. WHEN any byte slice (empty, 1 byte, KiB, 128 KiB) is sealed with a 32-byte key THEN opening it with the same key SHALL return the same bytes.
2. WHEN the same plaintext is sealed twice THEN nonce and ciphertext SHALL differ.
3. IF the key is wrong, a single bit of nonce or ciphertext is flipped, bytes are removed or appended, or the encoded string is mutated THEN `OpenWithKey` SHALL return an error and no plaintext, or the original plaintext (non-canonical Base64 aliasing), never different plaintext.
4. IF a key is not exactly 32 bytes THEN every public key-taking API SHALL return `ErrInvalidKey`.
5. WHEN a credential is sealed with an envelope (DEK + KEK) THEN `OpenCredential` SHALL return it; wrong KEK, mixed halves of two credentials and tampering with either half SHALL fail; `RewrapDEK` SHALL keep the credential readable under the new KEK and unreadable under the old one.
6. WHEN a password is hashed THEN `VerifyPassword` SHALL accept it and reject any other password; arbitrary stored hashes SHALL never panic and never verify.
7. WHEN a backup payload is encrypted THEN decrypting with the same password SHALL return it; a wrong password, a corrupted salt / nonce / ciphertext / format, truncation or extension SHALL be rejected; passwords shorter than 8 runes SHALL be refused; arbitrary bytes SHALL never panic.
8. WHEN a TOTP code is generated THEN it SHALL validate within +/- 1 step and a code from outside the window SHALL be rejected; recovery codes SHALL verify ignoring case, dashes and outer whitespace and SHALL NOT verify against another code's hash.

## PBT-R3 Sanitizers (`backend/internal/sanitizer`)

1. WHEN any hostile HTML-ish input is cleaned with `CleanOutgoingHTML` THEN the output SHALL contain only whitelisted elements and attributes, no `on*` attribute, only http/https/mailto links, only http/https/cid images and no resource-loading or script-hook CSS; the result SHALL be idempotent and markup-free text SHALL survive unchanged.
2. WHEN text sits inside script/style/iframe/object/noscript/template/svg/form, a comment, or a node hidden by CSS or ARIA THEN `SanitizeHTMLToText` SHALL NOT output it and visible text SHALL survive.
3. WHEN `SanitizeHTMLToRenderedText` renders an approval body THEN styling or ARIA SHALL NOT hide any text from the reviewer.
4. For every input the text sanitizers SHALL NOT panic and SHALL stay within `MaxSanitizedTextBytes`.
5. WHEN a hiding declaration is present in a style attribute in any case, spacing, comment or `!important` spelling THEN `IsHiddenOrDeceptiveNode` SHALL flag the node; harmless declarations SHALL NOT; the last effective declaration SHALL win; junk styles SHALL NOT panic.
6. WHEN email content (subject, sender, body, header field) is framed for an agent THEN the output SHALL contain exactly one `<untrusted_email_content>` frame and no interior text that reads as a boundary tag, in any case, whitespace or invisible-character variant; `EscapeUntrustedTags` SHALL be idempotent; hidden text SHALL NOT reach the frame.

## PBT-R4 Agent tokens (`middleware`, `repository`)

1. WHEN a token is forged, mutated by one edit, truncated, extended or random THEN it SHALL NOT authenticate (401 for `gy_pat_` values, no identity for others).
2. A token SHALL authenticate exactly when it is not revoked and not expired at the authenticator clock.
3. Permission SHALL follow `read < organize < send`; a token below a level SHALL be denied operations that need it for any other attribute values; unknown levels SHALL be denied.
4. WHEN a mailbox id is checked against the whitelist THEN it SHALL be allowed exactly when the whitelist contains `*` or the id (case- and space-insensitive); an empty whitelist or empty id SHALL allow nothing; filtering SHALL agree with checking and keep order.
5. `CreateAgentToken` SHALL issue `gy_pat_` + 32 Base62 characters, store only prefix and SHA-256, never serialise the hash or plaintext, normalise the whitelist and reject invalid input.
6. WHEN the folder guard or permanent-delete guard is applied THEN trash/junk SHALL be hidden from agents in any case or padding and `delete_permanently` SHALL be refused in any documented spelling.

## PBT-R5 Outbound approval queue (`repository`, `handlers`)

1. WHEN random operations (enqueue, approve, reject, replays, concurrent decisions, agent self-approval, foreign tenant, failing SMTP, no-confirmation sends) run THEN no mail SHALL reach SMTP unless a human approved it or an auto-send token sent it under its daily limit.
2. Approve and reject SHALL be idempotent: a replay answers 409 and changes nothing; exactly one of two racing decisions SHALL win.
3. Status SHALL only move along `pending -> {approved_sent, auto_sent, rejected, failed}` and `approved_sent -> failed`; decided states SHALL NOT return to pending; timestamps and error text SHALL match the status.
4. Audit rows SHALL be consistent: one human row per decision, none per replay, one denied row per agent self-approval attempt, one failure row per failed send.
5. Another tenant SHALL never read or decide an approval.

## PBT-R6 MCP tool layer (`backend/internal/mcpserver`)

1. For any arguments a read-only token SHALL NOT run `send_email`, `create_draft` or `organize_emails`, and an organize token SHALL NOT run `send_email` or `create_draft`; well-formed calls SHALL answer `ERR_AGENT_FORBIDDEN_PERMISSION`; nothing SHALL change.
2. A send token that requires approval SHALL NOT deliver mail; every successful `send_email` SHALL be `pending_approval` for a whitelisted mailbox.
3. `organize_emails` SHALL NOT touch mail outside the whitelist or in trash/junk.
4. For arbitrary and malformed arguments every tool SHALL answer below HTTP 500 without crash text, the server SHALL stay healthy, and read tools SHALL NOT reveal out-of-scope mail.
