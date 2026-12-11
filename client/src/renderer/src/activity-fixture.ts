import { calendarDate } from '../../shared/recurrence'
import type { ActivityDay } from '../../shared/time-report'

/** Previews' last 7 days: `time=empty` records nothing, otherwise a busy week with one day off, two folders of the same name and a task with no folder. */
export function activityFixture(time: string | null, now = Date.now()): ActivityDay[] {
  return Array.from({ length: 7 }, (_, index) => {
    const offset = 6 - index
    const date = calendarDate(now - offset * 86_400_000)
    const scale = time === 'empty' ? 0 : [1, .52, 0, .73, .40, .91, .62][offset] ?? 0
    const at = (seconds: number): number => Math.round(seconds * scale)
    const folders = scale === 0 ? [] : [
      { folder: '/work/geckit', reading: at(7_200), writing: at(2_700), dictating: at(420), tasks: [
        { id: 'claude:tracking', task: 411, name: 'Activity page in the left panel', reading: at(4_800), writing: at(2_100), dictating: at(420), done: true as const },
        { id: 'claude:reconnects', task: 412, name: 'Test workspace reconnects after the laptop sleeps overnight', reading: at(2_400), writing: at(600), dictating: 0 },
      ] },
      { folder: '/work/site', reading: at(2_400), writing: at(900), dictating: 0, tasks: [{ id: 'claude:pricing', task: 398, name: 'Pricing page copy', reading: at(2_400), writing: at(900), dictating: 0 }] },
      { folder: '/clients/site', reading: at(600), writing: at(40), dictating: 0, tasks: [{ id: 'claude:client', task: 401, name: 'Client landing', reading: at(600), writing: at(40), dictating: 0 }] },
      { reading: 0, writing: at(300), dictating: at(180), tasks: [] },
    ]
    const sum = (part: 'reading' | 'writing' | 'dictating'): number => folders.reduce((total, one) => total + one[part], 0)
    return { date, reading: sum('reading'), writing: sum('writing'), dictating: sum('dictating'), finished: time === 'empty' ? 0 : [3, 1, 0, 2, 0, 4, 2][offset] ?? 0, folders }
  })
}
