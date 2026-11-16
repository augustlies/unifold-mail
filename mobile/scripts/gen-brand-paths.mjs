#!/usr/bin/env node
/**
 * 从官方 Logo 素材生成 React Native 用的路径表。
 *
 * 源文件（只读，绝不改坐标）：`web/public/brand/mark-color.svg`、
 * `mark-ondark.svg`、`favicon.svg`。输出 `mobile/src/components/brandPaths.ts`，
 * 每个 `<path>` 的 `d` 与 `fill` 逐字照抄，viewBox 也取原文件。
 *
 * 用法：`node mobile/scripts/gen-brand-paths.mjs`（可复跑，输出稳定）。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const brandDir = fileURLToPath(new URL('../../web/public/brand/', import.meta.url));
const outFile = fileURLToPath(new URL('../src/components/brandPaths.ts', import.meta.url));

/** 读一个官方 SVG，取出 viewBox 与按顺序排列的 [{ d, fill }]。 */
function readArtwork(file) {
  const svg = readFileSync(`${brandDir}${file}`, 'utf8');
  const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1];
  if (!viewBox) throw new Error(`${file}: 找不到 viewBox`);
  const paths = [...svg.matchAll(/<path\b[^>]*>/g)].map(([tag]) => {
    const d = /\bd="([^"]*)"/.exec(tag)?.[1];
    const fill = /\bfill="([^"]*)"/.exec(tag)?.[1];
    if (!d || !fill) throw new Error(`${file}: path 缺少 d 或 fill`);
    return { d, fill };
  });
  if (paths.length === 0) throw new Error(`${file}: 没有 path`);
  return { viewBox, paths };
}

const artworks = {
  markColor: readArtwork('mark-color.svg'),
  markOnDark: readArtwork('mark-ondark.svg'),
  favicon: readArtwork('favicon.svg'),
};

const lines = [
  '// 自动生成，勿手改。',
  '// 由 mobile/scripts/gen-brand-paths.mjs 从 web/public/brand/{mark-color,mark-ondark,favicon}.svg',
  '// 逐字读取 path 的 d 与 fill（以及原文件 viewBox）；改 Logo 请改官方 SVG 后重跑脚本。',
  '',
  '/** 一条路径：`d` 与 `fill` 均取自官方 SVG，未做任何改写。 */',
  'export interface BrandPath {',
  '  d: string;',
  '  fill: string;',
  '}',
  '',
  '/** 一个 Logo 版本：原文件 viewBox + 按绘制顺序排列的路径。 */',
  'export interface BrandArtwork {',
  '  viewBox: string;',
  '  paths: BrandPath[];',
  '}',
  '',
];

for (const [name, artwork] of Object.entries(artworks)) {
  lines.push(`/** ${name}：见 web/public/brand 对应 SVG。 */`);
  lines.push(`export const ${name}: BrandArtwork = {`);
  lines.push(`  viewBox: '${artwork.viewBox}',`);
  lines.push('  paths: [');
  for (const { d, fill } of artwork.paths) {
    lines.push(`    { d: '${d}', fill: '${fill}' },`);
  }
  lines.push('  ],');
  lines.push('};');
  lines.push('');
}

writeFileSync(outFile, lines.join('\n'), 'utf8');
console.log(`gen-brand-paths: 写入 ${outFile}（${Object.keys(artworks).join(', ')}）`);
