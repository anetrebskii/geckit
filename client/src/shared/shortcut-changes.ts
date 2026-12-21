import { CHECK_LABELS, shortcutChecklist } from './checklists'
import type { ConfiguredShortcut } from './configuration'
import type { Employee } from './employees'
import { kindOf } from './prompt-kinds'
import { llmProviderInfo } from './providers'
import { describeRecurrence } from './recurrence'
import { describeCron } from './schedule'

interface ShortcutChange {
  readonly label: string
  readonly before?: string
  readonly after: string
}

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

function checklistText(job: ConfiguredShortcut): string | undefined {
  const list = shortcutChecklist(job)
  if (list === undefined) return undefined
  const steps = list.items.map((item, index) => [
    `${String(index + 1)}. ${item.title}`, item.description,
    item.check === 'none' ? undefined : CHECK_LABELS[item.check], item.command,
    item.final ? 'Check again at the end' : undefined,
  ].filter(Boolean).join(' · '))
  return [list.from?.name, ...steps].filter(Boolean).join('\n')
}

function destinationText({ destination }: ConfiguredShortcut): string {
  if (destination === undefined) return 'GeckIt'
  const channel = capitalized(destination.channel.slice('channel:'.length))
  const place = destination.label ? `${destination.label} (${destination.destination})` : destination.destination
  return `${channel} · ${place}`
}

export function shortcutChanges(current: ConfiguredShortcut, previous?: ConfiguredShortcut, employees: readonly Pick<Employee, 'id' | 'name'>[] = []): readonly ShortcutChange[] {
  const changes: ShortcutChange[] = []
  const field = (label: string, read: (job: ConfiguredShortcut) => string | undefined, empty = 'None'): void => {
    const after = read(current)
    const before = previous === undefined ? undefined : read(previous)
    if (after === before) return
    changes.push({ label, ...(previous === undefined ? {} : { before: before ?? empty }), after: after ?? empty })
  }
  field('Name', (job) => job.name)
  field('Prompt', (job) => job.prompt)
  field('Checklist', checklistText)
  if (kindOf(current) === 'repeating') {
    field('Repeats', ({ recurrence, cron }) => recurrence !== undefined
      ? `${describeRecurrence(recurrence)}, starting ${recurrence.start}`
      : cron === undefined ? undefined : describeCron(cron))
    field('Vary start time', (job) => job.vary ? 'On' : 'Off')
    field('Status', (job) => job.on ? 'Active' : 'Paused')
  }
  field('Send result', destinationText)
  field('Target', (job) => job.target === 'manager' ? 'Manager' : 'New task')
  field('Employee', ({ employeeId }) => employees.find((one) => one.id === employeeId)?.name ?? employeeId)
  field('Folder', (job) => job.root)
  field('Assistant', (job) => job.target === 'manager' ? undefined : llmProviderInfo(job.provider ?? 'claude').name)
  field('Model', (job) => job.model, 'Default')
  field('Reasoning', (job) => job.reasoning === undefined ? undefined : capitalized(job.reasoning), 'Default')
  field('Mode', (job) => capitalized(job.mode))
  return changes
}
