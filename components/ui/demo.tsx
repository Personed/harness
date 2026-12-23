'use client'

import { useState } from 'react'
import { type Model, ModelSelector } from '@/components/ui/model-selector'
import layout from './layout.module.css'

/**
 * Render the standalone example without credentials.
 * @returns A controlled model selector.
 */
export default function ModelSelectorDemo() {
  const [model, setModel] = useState<Model>('deepseek-chat')
  return (
    <div className={layout['demo']}>
      <ModelSelector value={model} onChange={setModel} />
    </div>
  )
}
