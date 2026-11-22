import type { ThemeSkin, ResolvedScheme } from './tokens';

export interface AvatarTone { bg: string; fg: string }
/** 青瓷、黛蓝、琥珀茶、藕荷、松烟、陶土；与语义色板独立。 */
export const avatarTones: Record<ThemeSkin, Record<ResolvedScheme, readonly AvatarTone[]>> = {
  porcelain: {
    light: [
      { bg: '#DCEAE3', fg: '#294B40' }, { bg: '#DFE5EF', fg: '#354667' },
      { bg: '#F0E5CF', fg: '#62491F' }, { bg: '#EBDFE8', fg: '#65415D' },
      { bg: '#E1E4E1', fg: '#414C46' }, { bg: '#EEDFD7', fg: '#704532' },
    ],
    dark: [
      { bg: '#243E35', fg: '#C3DED0' }, { bg: '#2B354B', fg: '#CCD7ED' },
      { bg: '#453821', fg: '#E9D5AC' }, { bg: '#422E3D', fg: '#E5C9DD' },
      { bg: '#303A34', fg: '#D2DBD4' }, { bg: '#493229', fg: '#EACDBE' },
    ],
  },
  kiroween: {
    light: [
      { bg: '#DCE5D5', fg: '#344E2E' }, { bg: '#E2DFEB', fg: '#493963' },
      { bg: '#F0DFC6', fg: '#68431F' }, { bg: '#EBDCE7', fg: '#603855' },
      { bg: '#E0E0D4', fg: '#464A32' }, { bg: '#EEDACF', fg: '#743D29' },
    ],
    dark: [
      { bg: '#293D30', fg: '#C8DFC7' }, { bg: '#352947', fg: '#DBCDF0' },
      { bg: '#483420', fg: '#EED3A5' }, { bg: '#452B42', fg: '#EAC9E3' },
      { bg: '#36392C', fg: '#DADDC8' }, { bg: '#4B2E28', fg: '#F0C9B8' },
    ],
  },
};

/** 稳定 Unicode 哈希；空种子也落在合法色组。 */
export function resolveAvatarTone(seed: string, skin: ThemeSkin = 'porcelain', scheme: ResolvedScheme = 'light'): AvatarTone {
  let hash = 0;
  for (const char of seed.trim().toLowerCase()) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  return avatarTones[skin][scheme][hash % 6]!;
}

export function avatarInitial(nameOrAddress: string): string {
  return Array.from(nameOrAddress.trim())[0]?.toUpperCase() || '?';
}
