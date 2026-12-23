/** Controlled selector for a live provider catalog or the standalone model demo. */
import type { SelectProps } from '@radix-ui/react-select'
import { useCallback } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ProviderIcon } from './provider-icons.tsx'
import layout from './layout.module.css'

/** Examples used only when no catalog was supplied. */
export const MODELS = [
  'deepseek-chat',
  'deepseek-r1-distill-llama-70b',
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'gpt-4o',
  'gpt-4o-mini',
] as const

/** The demo's six selectable model ids. */
export type Model = (typeof MODELS)[number]

interface Choice<T extends string> {
  value: T
  label: string
}

interface PickerProps<T extends string> extends Omit<SelectProps, 'value' | 'defaultValue' | 'onValueChange' | 'children'> {
  value: T
  onChange: (value: T) => void
  disabledModels?: readonly T[]
  label: string
  options: readonly Choice<T>[]
}

type DemoProps = Omit<PickerProps<Model>, 'options' | 'label'> & { options?: never; label?: string }
const examples = MODELS.map(value => ({ value, label: value }))

function Picker<T extends string>({ options, value, label, onChange, disabledModels, ...props }: PickerProps<T>) {
  const selected = options.find(option => option.value === value)
  const select = useCallback((next: string) => {
    const option = options.find(candidate => candidate.value === next)
    if (option !== undefined) onChange(option.value)
  }, [options, onChange])
  return (
    <Select {...props} value={value} onValueChange={select}>
      <SelectTrigger aria-label={label}>
        <SelectValue placeholder={label}>
          <span className={layout['label']}>
            <ProviderIcon id={value} />
            <span className={layout['text']}>{selected?.label ?? value}</span>
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map(option => (
          <SelectItem
            key={option.value}
            value={option.value}
            textValue={option.label}
            disabled={disabledModels?.includes(option.value) === true}
          >
            <span className={layout['label']}>
              <ProviderIcon id={option.value} />
              <span className={layout['text']}>{option.label}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/**
 * Render the caller's catalog in order, including an explicitly empty list.
 * @param props - Controlled selection, label, options and optional disabled ids.
 * @returns A single-select combobox.
 */
export function ModelSelector(props: PickerProps<string> | DemoProps) {
  if (props.options !== undefined) return <Picker {...props} />
  return <Picker {...props} label={props.label ?? props.value} options={examples} />
}
