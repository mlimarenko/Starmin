import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export interface TabChoice {
  value: string
  label: string
}

/** Compact section picker for narrow viewports; the tab strip remains the wide-screen control. */
export function TabSelect({
  value,
  onValueChange,
  items,
  label,
  className,
}: {
  value: string
  onValueChange: (value: string) => void
  items: readonly TabChoice[]
  label: string
  className?: string
}) {
  return (
    <div className={className}>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger aria-label={label} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
