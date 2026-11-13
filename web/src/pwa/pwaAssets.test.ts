import { describe, expect, it } from 'vitest'
import manifestRaw from '../../public/manifest.webmanifest?raw'
import swRaw from '../../public/sw.js?raw'
import viteConfigRaw from '../../vite.config.ts?raw'
import icon192 from '../../public/brand/icon-192.png?inline'
import icon512 from '../../public/brand/icon-512.png?inline'
import icon512Maskable from '../../public/brand/icon-512-maskable.png?inline'
import appleTouch from '../../public/brand/apple-touch-icon-180.png?inline'

// 只用 Vite 的 ?raw / ?inline / import.meta.glob 读 public/ 下的文件（web 无 @types/node）。
const brandFiles = Object.keys(import.meta.glob('../../public/brand/*'))
const publicPath = (file: string) => file.replace('../../public', '')

interface ManifestIcon {
  src: string
  sizes: string
  type: string
}

const manifest = JSON.parse(manifestRaw) as { icons: ManifestIcon[] }

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function decodeDataUrl(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',')
  expect(comma).toBeGreaterThan(0)
  expect(dataUrl.slice(0, comma)).toContain('base64')
  const binary = atob(dataUrl.slice(comma + 1))
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) * 0x1000000 +
    (((bytes[offset + 1] ?? 0) << 16) | ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0))
  )
}

function pngSize(dataUrl: string): { width: number; height: number } {
  const bytes = decodeDataUrl(dataUrl)
  expect(Array.from(bytes.slice(0, 8))).toEqual(PNG_SIGNATURE)
  const chunkType = String.fromCharCode(...bytes.slice(12, 16))
  expect(chunkType).toBe('IHDR')
  return { width: readUint32(bytes, 16), height: readUint32(bytes, 20) }
}

function precacheUrls(source: string): string[] {
  const block = /const PRECACHE_URLS = \[([\s\S]*?)\]/.exec(source)
  expect(block).not.toBeNull()
  return Array.from((block?.[1] ?? '').matchAll(/'([^']+)'/g), (m) => m[1] ?? '')
}

const PNG_BY_PATH: Record<string, string> = {
  '/brand/icon-192.png': icon192,
  '/brand/icon-512.png': icon512,
  '/brand/icon-512-maskable.png': icon512Maskable,
  '/brand/apple-touch-icon-180.png': appleTouch,
}

describe('PWA 图标与外壳链接', () => {
  const available = new Set(brandFiles.map(publicPath))

  it('brand 目录包含 PWA 与壳所需图标', () => {
    for (const p of [
      '/brand/favicon.svg',
      '/brand/favicon.ico',
      '/brand/icon-192.png',
      '/brand/icon-512.png',
      '/brand/icon-512-maskable.png',
      '/brand/apple-touch-icon-180.png',
    ]) {
      expect(available.has(p), p).toBe(true)
    }
  })

  it('manifest 列出的每个图标都存在', () => {
    expect(manifest.icons.length).toBeGreaterThan(0)
    for (const icon of manifest.icons) {
      expect(available.has(icon.src), icon.src).toBe(true)
    }
  })

  it('sw.js 预缓存的每个 /brand/ 资源都存在', () => {
    const icons = precacheUrls(swRaw).filter((url) => url.startsWith('/brand/'))
    expect(icons.length).toBeGreaterThan(0)
    for (const url of icons) {
      expect(available.has(url), url).toBe(true)
    }
  })

  it('PNG 文件头与 IHDR 宽高正确', () => {
    expect(pngSize(icon192)).toEqual({ width: 192, height: 192 })
    expect(pngSize(icon512)).toEqual({ width: 512, height: 512 })
    expect(pngSize(icon512Maskable)).toEqual({ width: 512, height: 512 })
    expect(pngSize(appleTouch)).toEqual({ width: 180, height: 180 })
  })

  it('manifest 的 PNG sizes 与实际宽高一致', () => {
    const pngIcons = manifest.icons.filter((icon) => icon.type === 'image/png')
    expect(pngIcons.length).toBeGreaterThan(0)
    for (const icon of pngIcons) {
      const data = PNG_BY_PATH[icon.src]
      expect(data, icon.src).toBeDefined()
      const { width, height } = pngSize(data ?? '')
      expect(icon.sizes).toBe(`${width}x${height}`)
    }
  })

  it('HTML 外壳声明了 manifest、icon 与 apple-touch-icon', () => {
    expect(viteConfigRaw).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
    expect(viteConfigRaw).toContain('<link rel="icon" href="/brand/favicon.ico" sizes="any" />')
    expect(viteConfigRaw).toContain('<link rel="icon" type="image/svg+xml" href="/brand/favicon.svg" />')
    expect(viteConfigRaw).toContain('<link rel="apple-touch-icon" href="/brand/apple-touch-icon-180.png" />')
  })

  it('HTML 外壳里每个 /brand/… 引用在 web/public/brand/ 下都有对应文件', () => {
    const refs = Array.from(viteConfigRaw.matchAll(/\/brand\/[^"'\s>]+/g), (m) => m[0])
    expect(refs.length).toBeGreaterThan(0)
    for (const ref of refs) {
      expect(available.has(ref), ref).toBe(true)
    }
  })
})
