#!/usr/bin/env bash
# Exercise the actual gate in a manifest-free workspace with controlled dependency trees.
set -euo pipefail
SOURCE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FIXTURE="$(mktemp -d)"
trap 'rm -rf "$FIXTURE"' EXIT
mkdir -p "$FIXTURE"/{scripts,web,packages/shared,backend,bin,docs/milestones}
cp "$SOURCE/check-licenses.sh" "$FIXTURE/scripts/"
printf '{"name":"web"}\n' > "$FIXTURE/web/package.json"
printf '{"name":"shared"}\n' > "$FIXTURE/packages/shared/package.json"
printf '%s\n' 'tslib 0BSD D-21 scope=web' 'argparse Python-2.0 D-19 dev-only' > "$FIXTURE/scripts/license-exceptions.txt"
git -C "$FIXTURE" init -q

cat > "$FIXTURE/bin/go" <<'GO'
#!/usr/bin/env bash
if [ "$*" = 'list -m' ]; then echo example.test/main; fi
exit 0
GO
cat > "$FIXTURE/bin/pnpm" <<'JS'
#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
const dirIndex = args.indexOf('--dir');
const filterIndex = args.indexOf('--filter');
if (filterIndex >= 0 && dirIndex >= 0) {
  console.error('scoped pnpm commands must run from the workspace root without --dir');
  process.exit(9);
}
if (filterIndex >= 0 && process.cwd() !== path.resolve(__dirname, '..')) {
  console.error('scoped pnpm commands must run from the workspace root');
  process.exit(9);
}
if ((dirIndex < 0 && filterIndex < 0) || (dirIndex >= 0 && !fs.existsSync(path.join(args[dirIndex + 1], 'package.json')))) {
  console.error('ERR_PNPM_NO_IMPORTER_MANIFEST_FOUND');
  process.exit(9);
}
const mode = process.env.LICENSE_CASE;
if (mode === 'command-failed' && args.includes('--prod')) process.exit(9);
if (mode === 'malformed') { console.log('{'); process.exit(0); }
const filter = filterIndex >= 0 ? args[filterIndex + 1] : '';
let name = 'example-dependency', license = 'MIT';
if (mode === 'unknown') license = 'Unknown';
if (mode === 'forbidden') license = 'GPL-3.0';
if (mode === 'dual') license = '(MPL-2.0 OR Apache-2.0)';
if (mode === 'dev-prod') { name = 'argparse'; license = 'Python-2.0'; }
if (mode === 'scoped' || mode === 'scope-leak') {
  name = 'tslib'; license = '0BSD';
  if (filter === '!./web' && mode === 'scoped') { console.log('{}'); process.exit(0); }
}
console.log(JSON.stringify({ [license]: [{ name, license, versions: ['1.0.0'], paths: [] }] }));
JS
chmod +x "$FIXTURE/bin/go" "$FIXTURE/bin/pnpm"

run_case() {
  local name="$1" expected="$2" pattern="$3" status=0
  (cd "$FIXTURE" && PATH="$FIXTURE/bin:$PATH" LICENSE_CASE="$name" bash scripts/check-licenses.sh) > "$FIXTURE/result.log" 2>&1 || status=$?
  if { [ "$expected" = pass ] && [ "$status" -ne 0 ]; } ||
    { [ "$expected" = fail ] && [ "$status" -eq 0 ]; } ||
    ! grep -qF "$pattern" "$FIXTURE/result.log"; then
    echo "license regression failed: $name (status=$status, expected=$expected)" >&2
    cat "$FIXTURE/result.log" >&2
    exit 1
  fi
  echo "license regression: $name OK"
}

run_case manifest-free pass 'licenses: OK'
run_case unknown fail '协议 Unknown'
run_case forbidden fail 'GPL-3.0'
run_case dual pass 'licenses: OK'
run_case scoped pass 'licenses: OK'
run_case scope-leak fail '它也出现在其他目录'
run_case dev-prod fail 'dev-only 豁免包进入生产依赖'
run_case command-failed fail 'pnpm licenses list 运行失败'
run_case malformed fail 'licenses: FAILED'
