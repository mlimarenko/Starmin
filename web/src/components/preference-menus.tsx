import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu'
import { useI18n } from '@/i18n/provider'

interface Choice {
  code: string
  label: string
}

export function PreferenceGroup({
  label,
  value,
  choices,
  onSelect,
}: {
  label: string
  value: string
  choices: Choice[]
  onSelect: (code: string) => void
}) {
  return (
    <>
      <DropdownMenuLabel className="text-xs text-muted-foreground">{label}</DropdownMenuLabel>
      <DropdownMenuRadioGroup aria-label={label} value={value} onValueChange={onSelect}>
        {choices.map(({ code, label }) => (
          <DropdownMenuRadioItem
            key={code}
            value={code}
            className="pointer-coarse:min-h-11"
            onSelect={(event) => event.preventDefault()}
          >
            {label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  )
}

export function ThemeMenu({
  value,
  onSelect,
}: {
  value: string
  onSelect: (theme: string) => void
}) {
  const { t } = useI18n()
  return (
    <PreferenceGroup
      label={t('common.theme')}
      value={value}
      onSelect={onSelect}
      choices={(['system', 'light', 'dark'] as const).map((code) => ({
        code,
        label: t(`common.themes.${code}`),
      }))}
    />
  )
}
