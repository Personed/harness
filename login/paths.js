import { resolve } from 'node:path'

export const browserRoot = resolve(import.meta.dirname, '../node_modules/.cache/vertra-chromium')
export const route = '/_vertra/deepseek'
export const platform = 'https://platform.deepseek.com'
export const limitMs = 300_000
export const width = 960
export const height = 680
