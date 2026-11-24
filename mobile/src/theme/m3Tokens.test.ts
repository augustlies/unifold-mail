import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contrast } from './contrast.test-support';
import { kiroweenLight, kiroweenDark } from './tokens';
import {
  m3Light, m3Dark, m3Typography, m3Shape, m3Spacing, m3Elevation, m3StateLayer,
  m3Motion, m3SkinPalettes, resolveM3Palette, type M3Colors,
} from './m3Tokens';

const surfaces = [
  'surface', 'surfaceContainerLowest', 'surfaceContainerLow', 'surfaceContainer',
  'surfaceContainerHigh', 'surfaceContainerHighest',
] as const;
const pairs: [keyof M3Colors, keyof M3Colors][] = [
  ['onPrimary', 'primary'], ['onPrimaryContainer', 'primaryContainer'],
  ['onSecondary', 'secondary'], ['onSecondaryContainer', 'secondaryContainer'],
  ['onTertiary', 'tertiary'], ['onTertiaryContainer', 'tertiaryContainer'],
  ['onError', 'error'], ['onErrorContainer', 'errorContainer'],
  ...surfaces.flatMap((bg): [keyof M3Colors, keyof M3Colors][] => [
    ['onSurface', bg], ['onSurfaceVariant', bg],
  ]),
  ['inverseOnSurface', 'inverseSurface'], ['inversePrimary', 'inverseSurface'],
  ...surfaces.map((bg): [keyof M3Colors, keyof M3Colors] => ['primary', bg]),
  ...surfaces.slice(0, 4).map((bg): [keyof M3Colors, keyof M3Colors] => ['secondary', bg]),
];

it('keeps all YAML token values verbatim (RN font weights use strings)', () => {
  const doc = readFileSync(join(__dirname, '../../docs/DESIGN-M3.md'), 'utf8');
  const camel = (name: string) => name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
  for (const [section, actual] of Object.entries({
    light: m3Light, dark: m3Dark, typography: m3Typography, shape: m3Shape,
    spacing: m3Spacing, elevation: m3Elevation, 'state-layer': m3StateLayer, motion: m3Motion,
  })) {
    const block = doc.split(`\n${section}:\n`)[1]!.split(/\n(?=\S)/)[0]!;
    const expected = Object.fromEntries(block.trimEnd().split('\n').map((line) => {
      const [, name, raw] = /^  ([\w-]+): (.+)$/.exec(line)!;
      let value: unknown;
      if (raw!.startsWith('{')) {
        value = JSON.parse(raw!.replace(/(\w+):/g, '"$1":'));
        const style = value as { fontWeight: number | string };
        style.fontWeight = String(style.fontWeight);
      } else value = JSON.parse(raw!);
      return [camel(name!), value];
    }));
    expect(actual).toEqual(expected);
  }
});

it.each(['light', 'dark'] as const)('preserves Kiroween source colors in %s M3 roles', (scheme) => {
  const source = scheme === 'light' ? kiroweenLight : kiroweenDark;
  const palette = resolveM3Palette('kiroween', scheme);
  expect(palette).toMatchObject({
    primary: source.primary, onPrimary: source.onPrimary,
    secondary: source.accent, onSecondary: source.onAccent,
    tertiary: source.success, onTertiary: source.onPrimary,
    error: source.destructive, onError: source.onDestructive,
    surface: source.background, onSurface: source.text,
    onSurfaceVariant: source.textMuted,
  });
  // Every mapped value must already belong to this skin, including inverse roles.
  const existingColors = new Set([...Object.values(kiroweenLight), ...Object.values(kiroweenDark)]);
  for (const color of Object.values(palette)) expect(existingColors.has(color)).toBe(true);
});

for (const skin of ['porcelain', 'kiroween'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    describe(`${skin}/${scheme}`, () => {
      const palette = resolveM3Palette(skin, scheme);
      it('resolves a complete role table', () => {
        expect(palette).toBe(m3SkinPalettes[skin][scheme]);
        expect(Object.keys(palette).sort()).toEqual(Object.keys(m3Light).sort());
        expect(pairs).toHaveLength(32);
      });
      it.each(pairs)('%s on %s meets AA', (fg, bg) => {
        expect(contrast(palette[fg], palette[bg])).toBeGreaterThanOrEqual(4.5);
      });
    });
  }
}
