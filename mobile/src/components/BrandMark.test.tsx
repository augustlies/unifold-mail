/// <reference types="node" />
/**
 * 正式 Logo 的路径来源与配色测试。
 *
 * 1) `brandPaths.ts` 里的 `d`/`fill`/`viewBox` 必须与 `web/public/brand/` 官方 SVG 逐字一致；
 * 2) 浅色主标、深色主标、小尺寸 favicon（含深色 ondark 换色）渲染出的颜色必须正确。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { BrandMark, ProviderAvatar } from './BrandMark';
import { favicon, markColor, markOnDark, type BrandArtwork } from './brandPaths';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { palettes } from '../theme/tokens';

const BRAND_DIR = resolve(__dirname, '../../../web/public/brand');

/** 用 fs 读官方 SVG，取出 viewBox 与按顺序排列的 [{ d, fill }]。 */
function readOfficial(file: string): BrandArtwork {
  const svg = readFileSync(resolve(BRAND_DIR, file), 'utf8');
  const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1] ?? '';
  const paths = [...svg.matchAll(/<path\b[^>]*>/g)].map(([tag]) => ({
    d: /\bd="([^"]*)"/.exec(tag)?.[1] ?? '',
    fill: /\bfill="([^"]*)"/.exec(tag)?.[1] ?? '',
  }));
  return { viewBox, paths };
}

function themeFor(scheme: 'light' | 'dark'): ThemeContextValue {
  return { mode: scheme, scheme, colors: palettes[scheme], reduceMotion: false, setMode: () => {} };
}

/** react-native-svg 在宿主层把颜色压成 ARGB 整数，这里换回 `#RRGGBB` 便于断言。 */
function colorOf(fill: unknown): string {
  if (typeof fill === 'string') return fill.toUpperCase();
  const payload = (fill as { payload?: number } | null)?.payload;
  if (typeof payload === 'number') {
    return `#${(payload >>> 0).toString(16).padStart(8, '0').slice(2).toUpperCase()}`;
  }
  return String(fill);
}

async function renderFills(size: number, scheme: 'light' | 'dark') {
  const { container } = await render(
    <ThemeContext.Provider value={themeFor(scheme)}>
      <BrandMark size={size} />
    </ThemeContext.Provider>,
  );
  const paths = container.queryAll((node) => typeof node.props.d === 'string');
  const svg = container.queryAll((node) => typeof node.props.vbWidth === 'number')[0];
  const viewBox = svg ? `${svg.props.minX} ${svg.props.minY} ${svg.props.vbWidth} ${svg.props.vbHeight}` : undefined;
  return { fills: paths.map((path) => colorOf(path.props.fill)), viewBox };
}

describe('brandPaths 与官方 SVG 一致', () => {
  it('mark-color.svg', async () => {
    expect(markColor).toEqual(readOfficial('mark-color.svg'));
  });

  it('mark-ondark.svg', async () => {
    expect(markOnDark).toEqual(readOfficial('mark-ondark.svg'));
  });

  it('favicon.svg', async () => {
    expect(favicon).toEqual(readOfficial('favicon.svg'));
  });
});

describe('BrandMark 配色', () => {
  it('浅色主题的主标用 mark-color 的归一蓝与墨黑', async () => {
    expect((await renderFills(64, 'light')).fills).toEqual(markColor.paths.map((path) => path.fill));
    expect((await renderFills(64, 'light')).fills).toEqual(['#1A56B8', '#1A56B8', '#171717']);
  });

  it('深色主题的主标用 mark-ondark 的亮蓝与米白', async () => {
    expect((await renderFills(64, 'dark')).fills).toEqual(markOnDark.paths.map((path) => path.fill));
    expect((await renderFills(64, 'dark')).fills).toEqual(['#4C86F0', '#4C86F0', '#F2EEE7']);
  });

  it('小于 32 用 favicon 简化版，浅色保持原色', async () => {
    expect((await renderFills(24, 'light')).fills).toEqual(['#1A56B8', '#1A56B8', '#171717']);
  });

  it('小于 32 的 favicon 在深色下换成 ondark 配色', async () => {
    expect((await renderFills(24, 'dark')).fills).toEqual(['#4C86F0', '#4C86F0', '#F2EEE7']);
  });

  it('viewBox 用原文件的，等比渲染不拉伸', async () => {
    expect((await renderFills(64, 'light')).viewBox).toBe(markColor.viewBox);
    expect((await renderFills(24, 'light')).viewBox).toBe(favicon.viewBox);
  });
});

describe('ProviderAvatar 首字母对比度', () => {
  /** WCAG 相对亮度（sRGB）与对比度：深色下首字母必须仍然看得见。 */
  function luminance(hex: string): number {
    const channels = [1, 3, 5].map((index) => {
      const channel = parseInt(hex.slice(index, index + 2), 16) / 255;
      return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
  }
  function contrast(a: string, b: string): number {
    const first = luminance(a);
    const second = luminance(b);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
  }

  async function avatarColors(scheme: 'light' | 'dark') {
    const view = await render(
      <ThemeContext.Provider value={themeFor(scheme)}>
        <ProviderAvatar email="mei@my-own-domain.test" />
      </ThemeContext.Provider>,
    );
    const tile = StyleSheet.flatten(view.getByLabelText('my-own-domain.test').props.style) as { backgroundColor: string };
    const letter = StyleSheet.flatten(view.getByText('M').props.style) as { color: string };
    return { tile: tile.backgroundColor, letter: letter.color };
  }

  it('浅色与深色下首字母与底色对比度都 ≥ 4.5:1', async () => {
    const light = await avatarColors('light');
    const dark = await avatarColors('dark');
    expect(contrast(light.letter, light.tile)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark.letter, dark.tile)).toBeGreaterThanOrEqual(4.5);
  });

  it('深色不再用浅米底 + 浅字，而是深底浅字', async () => {
    const dark = await avatarColors('dark');
    expect(dark.tile).toBe(palettes.dark.surfaceVariant);
    expect(dark.letter).toBe(palettes.dark.text);
    // 旧组合（logoTile 底 + text 字）在深色下对比度不足，正是本卡要修的问题。
    expect(contrast(palettes.dark.text, palettes.dark.logoTile)).toBeLessThan(4.5);
  });
});
