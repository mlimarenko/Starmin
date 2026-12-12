import { useState } from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export function Combobox({
  id,
  value,
  options,
  onValueChange,
  searchLabel,
  emptyLabel,
}: {
  id: string
  value: string
  options: string[]
  onValueChange: (value: string) => void
  searchLabel: string
  emptyLabel: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-auto min-h-9 w-full max-w-60 min-w-0 justify-between whitespace-normal text-left"
        >
          <span className="min-w-0 break-all">{value}</span>
          <ChevronsUpDown className="opacity-50" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(20rem,calc(100vw-2rem))] p-0">
        <Command label={searchLabel}>
          <CommandInput aria-label={searchLabel} placeholder={searchLabel} />
          <CommandList>
            <CommandEmpty>{emptyLabel}</CommandEmpty>
            <CommandGroup>
              {options.map((option) => (
                <CommandItem
                  key={option}
                  value={option}
                  keywords={[option.replaceAll('_', ' ')]}
                  onSelect={() => {
                    onValueChange(option)
                    setOpen(false)
                  }}
                >
                  {option}
                  <Check
                    className={cn('ml-auto size-4', value === option ? 'opacity-100' : 'opacity-0')}
                    aria-hidden
                  />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
