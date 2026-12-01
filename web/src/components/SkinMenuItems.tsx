import { t } from '../appI18n'
import { applySkin, normalizeSkin, useSkin } from '../lib/skin'
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from './ui/dropdown-menu'

/**
 * 皮肤快捷切换（ST-01）：放进顶栏账户菜单，三档单选（默认白瓷 / 万圣节 Kiroween / 液态玻璃），
 * 方向键与回车可操作，与设置页「外观 › 皮肤」同一份状态。
 */
export function SkinMenuItems() {
  const skin = useSkin()
  return (
    <>
      <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{t('settingsList.skinMenu')}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={skin} onValueChange={(value) => {
          const next = normalizeSkin(value)
          if (next) applySkin(next)
        }}>
        <DropdownMenuRadioItem value="porcelain">{t('appearance.skin.porcelain')}</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="kiroween">{t('appearance.skin.kiroween')}</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="glass">{t('appearance.skin.glass')}</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </>
  )
}
