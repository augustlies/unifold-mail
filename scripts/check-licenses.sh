#!/usr/bin/env bash
# 依赖协议白名单审计（AGENTS.md 铁律 1，DECISIONS D-02 / D-19 / D-21）。
# 白名单：MIT、Apache-2.0、BSD-2-Clause、BSD-3-Clause、ISC。
# 例外只认 scripts/license-exceptions.txt（包名 + 协议精确匹配，dev-only 不得进生产依赖）；
# scope=<目录> 的例外（D-21）只在该目录依赖树内有效，包同时出现在其他目录的依赖树即失败；MPL 包不得 patch。
# 字体文件（D-26）：仓库里的 .woff2/.woff/.ttf/.otf 只许放在豁免表 fontdir=<目录> 登记的目录，
# 该目录必须带原文 OFL.txt（SIL OFL 1.1）；OFL 协议文本出现在其他目录同样失败。OFL 不进依赖白名单。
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
  local all prod status=0 scope scope_args=() npm_dir="$ROOT" manifest
  # pnpm licenses 需要一个真实 importer；工作区根目录可以没有 package.json。
  # 保持 cwd 在 ROOT，确保 ./scope 过滤器仍相对于工作区根目录解析。
  if [ ! -f "$npm_dir/package.json" ]; then
    for manifest in "$ROOT"/web/package.json "$ROOT"/packages/*/package.json "$ROOT"/mobile/package.json; do
      [ -f "$manifest" ] || continue
      npm_dir="$(dirname "$manifest")"
      break
    done
  fi
  all="$(mktemp)"; prod="$(mktemp)"
  if ! (cd "$ROOT" && pnpm --dir "$npm_dir" -r licenses list --json) > "$all" \
    || ! (cd "$ROOT" && pnpm --dir "$npm_dir" -r licenses list --json --prod) > "$prod"; then
    rm -f "$all" "$prod"
    fail "npm: pnpm licenses list 运行失败"
    return 1
  fi
  # D-21 按目录豁免：对豁免表里出现的每个 scope=<目录>，分别列出该目录依赖树与其余工作区依赖树。
  for scope in $(grep -vE '^\s*(#|$)' "$EXCEPTIONS" | grep -oE 'scope=[A-Za-z0-9._/-]+' | sed 's/^scope=//' | sort -u); do
    [ -f "$ROOT/$scope/package.json" ] || continue
    local inf outf
    inf="$(mktemp)"; outf="$(mktemp)"
    if ! (cd "$ROOT" && pnpm --dir "$npm_dir" --filter "./$scope" licenses list --json) > "$inf" \
      || ! (cd "$ROOT" && pnpm --dir "$npm_dir" -r --filter "!./$scope" licenses list --json) > "$outf"; then
      rm -f "$all" "$prod" "$inf" "$outf"
      fail "npm: pnpm licenses list（$scope/ 范围）运行失败"
      return 1
    fi
    [ -s "$outf" ] || echo '{}' > "$outf"
    scope_args+=("$scope:$inf:$outf")
  done
  node - "$ROOT" "$all" "$prod" "$EXCEPTIONS" "${scope_args[@]}" <<'NODE' || status=1
const fs = require('fs');
const path = require('path');
const [root, allPath, prodPath, excPath, ...scopeArgs] = process.argv.slice(2);
const ALLOWED = ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC'];

// 豁免表一行：包名 协议 依据 [dev-only | scope=<目录>]；包名 * 只允许和 scope= 一起用（D-21 mobile/）。
const exceptions = new Map();
const scoped = [];
for (const raw of fs.readFileSync(excPath, 'utf8').split('\n')) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const [name, license, basis, flag = ''] = line.split(/\s+/);
  if (flag.startsWith('scope=')) { scoped.push({ name, license, basis, scope: flag.slice(6) }); continue; }
  if (name === '*') continue;
  exceptions.set(name, { license, basis, devOnly: flag === 'dev-only' });
}

// SPDX：expr := and (OR and)*；and := atom (AND atom)*；atom := ID [WITH ID] | ( expr )。
function spdxAllowed(expr, allowed) {
  const toks = String(expr || '').replace(/[()]/g, ' $& ').trim().split(/\s+/).filter(Boolean);
  let i = 0;
  const atom = () => {
    const t = toks[i++];
    if (t === undefined) throw new Error('eof');
    if (t === '(') { const v = orExpr(); if (toks[i++] !== ')') throw new Error('paren'); return v; }
    if (toks[i] === 'WITH') { i += 2; return false; }
    return allowed.has(t);
  };
  const andExpr = () => { let v = atom(); while (toks[i] === 'AND') { i++; v = atom() && v; } return v; };
  const orExpr = () => { let v = andExpr(); while (toks[i] === 'OR') { i++; v = andExpr() || v; } return v; };
  try { const v = orExpr(); return i === toks.length && v; } catch { return false; }
}

const flatten = (data) => Object.values(data).flat();
const readTree = (p) => { // pnpm 依赖树没有任何包时打印 No licenses… 而不是 JSON；其他非 JSON 输出一律报错（不放行）
  const txt = fs.readFileSync(p, 'utf8').trim();
  if (!txt || /^No licenses/i.test(txt)) return {};
  return JSON.parse(txt);
};
const names = (p) => new Set(flatten(readTree(p)).map((x) => x.name));
const all = flatten(JSON.parse(fs.readFileSync(allPath, 'utf8')));
const prodNames = names(prodPath);
const trees = new Map();
for (const a of scopeArgs) {
  const [scope, inPath, outPath] = a.split(':');
  trees.set(scope, { inside: names(inPath), outside: names(outPath) });
}
const base = new Set(ALLOWED);

let failed = false;
const report = (p, why) => {
  failed = true;
  const where = (p.paths || []).join(', ') || '(未知路径)';
  console.error(`FAIL npm ${p.name}@${(p.versions || []).join(',')}: 协议 ${p.license || '(无)'}，${why}；` +
    `引入路径提示：pnpm -r why ${p.name}（安装位置 ${where}）`);
};

for (const p of all) {
  if (spdxAllowed(p.license, base)) continue;
  const exc = exceptions.get(p.name);
  if (exc) {
    if (exc.license !== p.license) { report(p, `豁免表登记的协议是 ${exc.license}（${exc.basis}），与实际不符`); continue; }
    if (exc.devOnly && prodNames.has(p.name)) report(p, `dev-only 豁免包进入生产依赖（${exc.basis}）`);
    continue;
  }
  const cands = scoped.filter((s) => s.name === p.name || s.name === '*');
  let ok = false, outside = '';
  for (const scope of new Set(cands.map((s) => s.scope))) {
    const set = new Set([...ALLOWED, ...cands.filter((s) => s.scope === scope).map((s) => s.license)]);
    if (!spdxAllowed(p.license, set)) continue;
    const t = trees.get(scope);
    if (!t || !t.inside.has(p.name)) continue;
    if (t.outside.has(p.name)) { outside = `${scope}/（${cands[0].basis}）`; continue; }
    ok = true; break;
  }
  if (!ok) report(p, outside ? `只在 ${outside} 依赖树里豁免，但它也出现在其他目录的依赖树` : '不在白名单且无豁免');
}

// D-21：MPL-2.0 的包只用不改其文件 → 不许出现在 pnpm patchedDependencies 里。
const patched = new Set();
const keyName = (k) => (k.match(/^(@[^/@]+\/[^@]+|[^@]+)/) || [])[1];
const ws = path.join(root, 'pnpm-workspace.yaml');
if (fs.existsSync(ws)) {
  let inBlock = false;
  for (const l of fs.readFileSync(ws, 'utf8').split('\n')) {
    if (/^patchedDependencies:/.test(l)) { inBlock = true; continue; }
    if (inBlock && /^\S/.test(l)) inBlock = false;
    const m = inBlock && l.match(/^\s+['"]?([^'":\s]+)['"]?\s*:/);
    if (m) patched.add(keyName(m[1]));
  }
}
for (const d of ['.', 'web', 'mobile', ...(fs.existsSync(path.join(root, 'packages')) ? fs.readdirSync(path.join(root, 'packages')).map((x) => 'packages/' + x) : [])]) {
  const pj = path.join(root, d, 'package.json');
  if (!fs.existsSync(pj)) continue;
  try { Object.keys((JSON.parse(fs.readFileSync(pj, 'utf8')).pnpm || {}).patchedDependencies || {}).forEach((k) => patched.add(keyName(k))); } catch { /* 坏 package.json 交给 pnpm 报错 */ }
}
for (const p of all) {
  if (patched.has(p.name) && /MPL/.test(String(p.license))) report(p, 'D-21：MPL-2.0 的包只用不改其文件，不得 patch');
}
process.exit(failed ? 1 : 0);
NODE
  rm -f "$all" "$prod"
  for scope in "${scope_args[@]}"; do IFS=: read -r _ inf outf <<< "$scope"; rm -f "$inf" "$outf"; done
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

# ---------- 字体文件：OFL-1.1 只按目录放行（D-26） ----------

check_fonts() {
  local dirs f dir ok status=0 files
  # 豁免表一行：* OFL-1.1 D-26 fontdir=<目录>；npm 检查把包名 * 且非 scope= 的行跳过，互不影响。
  dirs="$(grep -vE '^\s*(#|$)' "$EXCEPTIONS" | awk '$2 == "OFL-1.1" && $4 ~ /^fontdir=/ { sub(/^fontdir=/, "", $4); print $4 }' | sort -u)"
  for dir in $dirs; do
    if ! grep -q 'SIL OPEN FONT LICENSE Version 1.1' "$ROOT/$dir/OFL.txt" 2>/dev/null; then
      echo "FAIL font $dir: 缺少 SIL OFL 1.1 原文 OFL.txt" >&2
      status=1
    fi
  done
  # 已跟踪 + 未跟踪但未被忽略的文件，提交前也能查到新字体。
  files="$(cd "$ROOT" && git ls-files -co --exclude-standard -- '*.woff2' '*.woff' '*.ttf' '*.otf' '*OFL*' 2>/dev/null || true)"
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    ok=""
    for dir in $dirs; do
      if [ "$(dirname "$f")" = "$dir" ]; then ok=1; break; fi
    done
    if [ -z "$ok" ]; then
      echo "FAIL font $f: 字体或 OFL 文件不在豁免表 fontdir= 登记的目录里（D-26 只放行该目录）" >&2
      status=1
    fi
  done <<< "$files"
  return "$status"
}

check_go
check_npm || FAILED=1
if check_fonts; then
  echo "fonts: OK"
else
  echo "fonts: FAILED" >&2
  FAILED=1
fi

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
