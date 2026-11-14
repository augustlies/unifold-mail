import {defineTheme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral';

export const unifoldTheme = defineTheme({
  name: 'unifold',
  extends: neutralTheme,
  typography: {
    scale: {base: 14, ratio: 1.2},
    body: {family: 'Geist', fallbacks: '"PingFang SC", "Noto Sans SC", "Noto Sans CJK SC", "Microsoft YaHei", system-ui, sans-serif'},
    heading: {weight: 'semibold', weights: {1: 'bold', 2: 'bold'}},
    code: {family: 'Geist Mono', fallbacks: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'},
  },
  radius: {base: 4, multiplier: 1.5},
  localTokens: {
    '--uf-rail': ['#12306A', '#10275A'],
    '--uf-rail-hover': ['#1A3A78', '#13234A'],
    '--uf-ground': ['#EEF1F5', '#0D1015'],
  },
  motion: {fast: 150, medium: 280, slow: 640, ratio: 0.75, character: 'crisp'},
  tokens: {
    '--color-accent': ['#1A56B8', '#4C86F0'],
    '--color-on-accent': ['#FFFFFF', '#0B1220'],
    '--color-text-accent': ['#1A56B8', '#7FA8F5'],
    '--color-accent-muted': ['#E8EFFB', '#17243D'],
    '--color-background-body': ['#EEF1F5', '#0D1015'],
    '--color-background-surface': ['#FFFFFF', '#151920'],
    '--color-background-card': ['#FFFFFF', '#151920'],
    '--color-background-popover': ['#FFFFFF', '#1B2029'],
    '--color-background-muted': ['#F4F6F9', '#1B2029'],
    '--color-text-primary': ['#14171C', '#E8ECF2'],
    '--color-text-secondary': ['#596170', '#9BA5B4'],
    '--color-border': ['#E3E7EE', '#252B35'],
    '--color-border-emphasized': ['#848D9C', '#6A7486'],
    '--color-success': ['#1F7A4D', '#4CC38A'],
    '--color-warning': ['#9A5B00', '#F0B357'],
    '--color-error': ['#C2362B', '#F2786D'],
    '--radius-container': '16px',
    '--radius-element': '10px',
    '--radius-inner': '6px',
    '--radius-page': '24px',
    '--focus-outline-color': 'var(--color-accent)',
    '--shadow-low': '0 1px 2px light-dark(#14171C0F, #00000066), 0 0 0 1px light-dark(#14171C0A, #FFFFFF0A)',
    '--shadow-med': '0 8px 24px light-dark(#14171C14, #0000008C), 0 1px 3px light-dark(#14171C0F, #00000066)',
  },
  components: {
    button: {
      'variant:ink': {
        backgroundColor: 'light-dark(#14171C, #E8ECF2)',
        color: 'light-dark(#FFFFFF, #0D1015)',
        borderRadius: 'var(--radius-full)',
      },
    },
    card: {base: {borderRadius: 'var(--radius-container)'}},
  },
});
