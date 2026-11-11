#!/usr/bin/env bash
# 依赖协议白名单审计（AGENTS.md 铁律 1，DECISIONS D-02 / D-19）。
# 白名单：MIT、Apache-2.0、BSD-2-Clause、BSD-3-Clause、ISC。
# 例外只认 scripts/license-exceptions.txt（包名 + 协议精确匹配，dev-only 不得进生产依赖）。
# 全部通过打印 "licenses: OK" 退出 0，否则列出失败包并退出 1。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXCEPTIONS="$ROOT/scripts/license-exceptions.txt"
FAILED=0

fail() {
  echo "FAIL $*" >&2
  FAILED=1
}

# ---------- Go：按模块目录里的 LICENSE*/COPYING* 文本识别协议 ----------

# 输出一个许可文件识别出的协议（空格分隔），识别到禁用协议时输出 DENY:<名称>。
classify_license_file() {
  local f="$1" found=""
  if grep -qiE 'GNU (AFFERO |LESSER |LIBRARY )?GENERAL PUBLIC LICENSE' "$f"; then echo "DENY:GPL-family"; return; fi
  if grep -qiE 'Mozilla Public License' "$f"; then echo "DENY:MPL"; return; fi
  if grep -qiE 'Eclipse Public License|Common Development and Distribution License' "$f"; then echo "DENY:EPL/CDDL"; return; fi
  if grep -qiE 'advertising materials mentioning' "$f"; then echo "DENY:BSD-4-Clause"; return; fi
  grep -qE 'Permission is hereby granted, free of charge' "$f" && found="$found MIT"
  if grep -qE 'Apache License' "$f" && grep -qE 'Version 2\.0' "$f"; then found="$found Apache-2.0"; fi
  if grep -qE 'Redistributions in binary form' "$f"; then
    if grep -qiE 'Neither the name|may (not )?be used to endorse' "$f"; then
      found="$found BSD-3-Clause"
    else
      found="$found BSD-2-Clause"
    fi
  fi
  grep -qE 'Permission to use, copy, modify, and(/or)? distribute this software for any' "$f" && found="$found ISC"
  echo "${found# }"
}

check_go() {
  local main_mod mods path dir f kind any
  if ! main_mod="$(cd "$ROOT/backend" && go list -m)" \
    || ! mods="$(cd "$ROOT/backend" && go list -deps -test -f '{{with .Module}}{{.Path}} {{.Version}} {{.Dir}}{{end}}' ./... | sort -u)"; then
    fail "go: go list 运行失败"
    return
  fi
  while read -r path ver dir; do
    [ -n "$path" ] || continue
    [ "$path" = "$main_mod" ] && continue
    any=""
    for f in "$dir"/LICEN[CS]E* "$dir"/COPYING*; do
      [ -f "$f" ] || continue
      kind="$(classify_license_file "$f")"
      case "$kind" in
        DENY:*) fail "go $path@$ver: 禁用协议 ${kind#DENY:}（$(basename "$f")）；引入路径：cd backend && go mod why -m $path"; any="deny"; break ;;
        "") fail "go $path@$ver: 无法识别协议（$(basename "$f")）；引入路径：cd backend && go mod why -m $path"; any="deny"; break ;;
        *) any="$any $kind" ;;
      esac
    done
    if [ -z "$any" ]; then
      fail "go $path@$ver: 模块目录 $dir 下没有 LICENSE/COPYING 文件；引入路径：cd backend && go mod why -m $path"
    fi
  done <<< "$mods"
}

# ---------- npm：pnpm licenses（含开发依赖）+ SPDX 表达式 + 豁免表 ----------

check_npm() {
  local all prod status=0
  all="$(mktemp)"; prod="$(mktemp)"
  if ! (cd "$ROOT" && pnpm -r licenses list --json) > "$all" \
    || ! (cd "$ROOT" && pnpm -r licenses list --json --prod) > "$prod"; then
    rm -f "$all" "$prod"
    fail "npm: pnpm licenses list 运行失败"
    return 1
  fi
  node - "$all" "$prod" "$EXCEPTIONS" <<'NODE' || status=1
const fs = require('fs');
const [allPath, prodPath, excPath] = process.argv.slice(2);
const ALLOWED = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC']);

const exceptions = new Map();
for (const raw of fs.readFileSync(excPath, 'utf8').split('\n')) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const [name, license, basis, flag] = line.split(/\s+/);
  exceptions.set(name, { license, basis, devOnly: flag === 'dev-only' });
}

// SPDX：expr := and (OR and)*；and := atom (AND atom)*；atom := ID [WITH ID] | ( expr )。
function spdxAllowed(expr) {
  const toks = String(expr || '').replace(/[()]/g, ' $& ').trim().split(/\s+/).filter(Boolean);
  let i = 0;
  const atom = () => {
    const t = toks[i++];
    if (t === undefined) throw new Error('eof');
    if (t === '(') { const v = orExpr(); if (toks[i++] !== ')') throw new Error('paren'); return v; }
    if (toks[i] === 'WITH') { i += 2; return false; }
    return ALLOWED.has(t);
  };
  const andExpr = () => { let v = atom(); while (toks[i] === 'AND') { i++; v = atom() && v; } return v; };
  const orExpr = () => { let v = andExpr(); while (toks[i] === 'OR') { i++; v = andExpr() || v; } return v; };
  try { const v = orExpr(); return i === toks.length && v; } catch { return false; }
}

const flatten = (data) => Object.values(data).flat();
const all = flatten(JSON.parse(fs.readFileSync(allPath, 'utf8')));
const prodNames = new Set(flatten(JSON.parse(fs.readFileSync(prodPath, 'utf8'))).map((p) => p.name));

let failed = false;
const report = (p, why) => {
  failed = true;
  const where = (p.paths || []).join(', ') || '(未知路径)';
  console.error(`FAIL npm ${p.name}@${(p.versions || []).join(',')}: 协议 ${p.license || '(无)'}，${why}；` +
    `引入路径提示：pnpm -r why ${p.name}（安装位置 ${where}）`);
};

for (const p of all) {
  if (spdxAllowed(p.license)) continue;
  const exc = exceptions.get(p.name);
  if (!exc) { report(p, '不在白名单且无豁免'); continue; }
  if (exc.license !== p.license) { report(p, `豁免表登记的协议是 ${exc.license}（${exc.basis}），与实际不符`); continue; }
  if (exc.devOnly && prodNames.has(p.name)) report(p, `dev-only 豁免包进入生产依赖（${exc.basis}）`);
}
process.exit(failed ? 1 : 0);
NODE
  rm -f "$all" "$prod"
  return "$status"
}

# ---------- 源码行数：AGENTS.md 铁律 2（≤350 行，任务卡豁免放宽到 500 行） ----------

LINE_LIMIT=350
EXEMPT_LIMIT=500

check_lines() {
  local exempt f n limit status=0
  # 豁免只认任务卡里「350 行豁免：`路径`（原因）」这一种写法。
  exempt="$(cat "$ROOT"/docs/milestones/*.md 2>/dev/null \
    | grep -oE '350 行豁免：`[^`]+`（' | sed -E 's/^350 行豁免：`([^`]+)`（$/\1/' | sort -u || true)"
  # git ls-files 只列已跟踪文件，自动排除 gitignore 的 openapi.d.ts、node_modules、dist。
  while IFS= read -r -d '' f; do
    [ -f "$ROOT/$f" ] || continue
    n="$(wc -l < "$ROOT/$f")"
    limit=$LINE_LIMIT
    if grep -qxF -- "$f" <<< "$exempt"; then limit=$EXEMPT_LIMIT; fi
    if [ "$n" -gt "$limit" ]; then
      echo "FAIL lines $f: $n 行，超过上限 $limit 行" >&2
      status=1
    fi
  done < <(cd "$ROOT" && git ls-files -z -- '*.go' '*.ts' '*.tsx')
  return "$status"
}

check_go
check_npm || FAILED=1

if check_lines; then
  echo "lines: OK"
else
  echo "lines: FAILED" >&2
  FAILED=1
fi

if [ "$FAILED" -ne 0 ]; then
  echo "licenses: FAILED" >&2
  exit 1
fi
echo "licenses: OK"
