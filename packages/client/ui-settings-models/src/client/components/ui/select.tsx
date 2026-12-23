/** Shadcn-style Radix controls using the same popup surface as other Harness menus. */
import * as Primitive from '@radix-ui/react-select'
import Check from 'lucide-react/dist/esm/icons/check.mjs'
import ChevronDown from 'lucide-react/dist/esm/icons/chevron-down.mjs'
import ChevronUp from 'lucide-react/dist/esm/icons/chevron-up.mjs'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './select.module.css'
import layout from './layout.module.css'

export const Select = Primitive.Root
export const SelectValue = Primitive.Value

/**
 * Show the current value and the dropdown affordance.
 * @param props - Localized name and selected value.
 * @returns The keyboard-accessible combobox button.
 */
export function SelectTrigger({ children, ...props }: Primitive.SelectTriggerProps) {
  return (
    <Primitive.Trigger {...props} className={`nodrag ${css['trigger']} ${layout['row']}`}>
      {children}
      <Primitive.Icon asChild><ChevronDown aria-hidden size={16} /></Primitive.Icon>
    </Primitive.Trigger>
  )
}

/**
 * Place the list outside the scrolling settings dialog.
 * @param props - Options with stable route ids.
 * @returns The portaled list with scroll controls.
 */
export function SelectContent({ children }: Primitive.SelectContentProps) {
  return (
    <Primitive.Portal>
      <Primitive.Content asChild position="popper" align="start" sideOffset={5} collisionPadding={12}>
        <MenuSurface className={css['content']}>
          <Primitive.ScrollUpButton className={css['scroll']}>
            <ChevronUp aria-hidden size={16} />
          </Primitive.ScrollUpButton>
          <Primitive.Viewport className={css['viewport']}>{children}</Primitive.Viewport>
          <Primitive.ScrollDownButton className={css['scroll']}>
            <ChevronDown aria-hidden size={16} />
          </Primitive.ScrollDownButton>
        </MenuSurface>
      </Primitive.Content>
    </Primitive.Portal>
  )
}

/**
 * Keep the checkmark out of the value displayed by the trigger.
 * @param props - Value, text for typeahead, availability and visible label.
 * @returns A single option.
 */
export function SelectItem({ children, ...props }: Primitive.SelectItemProps) {
  return (
    <Primitive.Item {...props} className={`${css['item']} ${layout['row']}`}>
      <Primitive.ItemText>{children}</Primitive.ItemText>
      <Primitive.ItemIndicator className={css['check']}><Check aria-hidden size={16} /></Primitive.ItemIndicator>
    </Primitive.Item>
  )
}
