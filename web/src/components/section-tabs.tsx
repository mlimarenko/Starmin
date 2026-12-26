import type { ComponentProps } from 'react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export function SectionTabs({
  value,
  onValueChange,
  items,
  label,
  wide = false,
  children,
  ...props
}: ComponentProps<typeof Tabs> & {
  value: string
  onValueChange: (value: string) => void
  items: readonly { value: string; label: string }[]
  label: string
  wide?: boolean
}) {
  return (
    <Tabs {...props} value={value} onValueChange={onValueChange}>
      <div className={wide ? 'min-[1400px]:hidden' : 'md:hidden'}>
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
      <div className={wide ? 'hidden min-[1400px]:block' : 'hidden md:block'}>
        <TabsList aria-label={label}>
          {items.map((item) => (
            <TabsTrigger key={item.value} value={item.value}>
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {children}
    </Tabs>
  )
}
