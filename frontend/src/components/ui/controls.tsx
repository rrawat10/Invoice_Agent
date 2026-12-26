import * as Select from '@radix-ui/react-select'
import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react'
import { Children, isValidElement } from 'react'
import type { ReactNode } from 'react'
import { cn } from './primitives'

type Props = {
  label: string
  value: string
  onValueChange: (value: string) => void
  icon?: ReactNode
  active?: boolean
  className?: string
  disabled?: boolean
  children: ReactNode
}

// Empty filter values represent all options. Radix reserves the empty string for clearing.
const encode = (value: string) => 'item:' + value

export function FilterSelect({ label, icon, active, className, children, value, disabled, onValueChange }: Props) {
  return <Select.Root value={encode(value)} disabled={disabled} onValueChange={key => onValueChange(key.slice(5))}>
    <Select.Trigger type="button" data-choice={value} aria-label={label} className={cn('filter-select', active && 'filter-active', className)}>
      {icon}<span className="choice-text"><Select.Value /></span>
      <Select.Icon asChild><CaretDownIcon size={12} aria-hidden="true" /></Select.Icon>
    </Select.Trigger>
    <Select.Portal>
      <Select.Content position="popper" sideOffset={5} collisionPadding={10} className="choice-menu" side="bottom" align="start">
        <Select.ScrollUpButton className="choice-scroll"><CaretDownIcon size={13} style={{ transform: 'rotate(180deg)' }} /></Select.ScrollUpButton>
        <Select.Viewport className="choice-viewport">
          {Children.map(children, child => {
            if (!isValidElement<{value?: string; children: string; disabled?: boolean}>(child)) return null
            const option = child.props
            const key = encode(option.value ?? option.children)
            return <Select.Item data-choice={key.slice(5)} value={key} key={key} disabled={option.disabled} className="choice-row">
              <Select.ItemText>{option.children}</Select.ItemText>
              <Select.ItemIndicator><CheckIcon weight="bold" size={14} /></Select.ItemIndicator>
            </Select.Item>
          })}
        </Select.Viewport>
        <Select.ScrollDownButton className="choice-scroll"><CaretDownIcon size={13} /></Select.ScrollDownButton>
      </Select.Content>
    </Select.Portal>
  </Select.Root>
}
