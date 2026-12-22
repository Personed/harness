import { readFileSync } from 'node:fs'

// Approximate the container working set. Inactive file cache can be reclaimed
// after npm installation, so raw memory.current would reject healthy starts.
export function headroomMiB(read = name => readFileSync('/sys/fs/cgroup/memory.' + name, 'utf8')) {
  try {
    const max = Number(read('max'))
    if (Number.isFinite(max) && max > 0) {
      const used = Number(read('current'))
      const cache = Number(/^inactive_file (\d+)$/m.exec(read('stat'))?.[1] ?? 0)
      if (Number.isFinite(used)) return (max - used + Math.min(used, cache)) / 1048576
    }
  } catch { /* Some runtimes do not expose cgroup v2. */ }
  if (process.constrainedMemory() > 0) return process.availableMemory() / 1048576
  return Infinity
}
