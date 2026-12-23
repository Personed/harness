// @vitest-environment jsdom
/** The demo ids and the live provider directory have separate selection rules. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import ModelSelectorDemo from '../src/client/components/ui/demo.tsx'
import { ModelSelector } from '../src/client/components/ui/model-selector.tsx'

afterEach(cleanup)

it('shows the demo models only when the caller omits options', () => {
  render(<ModelSelectorDemo />)
  const trigger = screen.getByRole('combobox')
  expect(trigger.textContent).toBe('deepseek-chat')
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  expect(screen.getAllByRole('option')).toHaveLength(6)
  fireEvent.click(screen.getByRole('option', { name: 'gpt-4o-mini' }))
  expect(trigger.textContent).toBe('gpt-4o-mini')
})

it('keeps disabled entries visible and returns the id behind a provider name', () => {
  const change = vi.fn()
  const options = [
    { value: 'local', label: 'Local' },
    { value: 'nvidia', label: 'NVIDIA NIM' },
    { value: 'subq', label: 'SubQ' },
  ]
  const { rerender } = render(
    <ModelSelector label="Provider" options={options} value="local" onChange={change} disabledModels={['nvidia']} />,
  )
  const trigger = screen.getByRole('combobox', { name: 'Provider' })
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  const disabled = screen.getByRole('option', { name: 'NVIDIA NIM' })
  expect(disabled.getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(disabled)
  expect(change).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('option', { name: 'SubQ' }))
  expect(change).toHaveBeenCalledExactlyOnceWith('subq')
  rerender(<ModelSelector label="Provider" options={[]} value="subq" onChange={change} disabled />)
  expect(trigger.textContent).toBe('subq')
  expect(trigger.hasAttribute('disabled')).toBe(true)
  expect(screen.queryByText('deepseek-chat')).toBeNull()
})
