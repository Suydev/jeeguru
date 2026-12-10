import type { ReactNode } from 'react'
import { BarChart3, Clock3, Target, Trophy } from 'lucide-react'
import { cn } from 'cn'

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { DrillGroupStats, DrillStats } from '@/lib/drillStats'

export interface DrillStatsViewProps {
  stats: DrillStats
  className?: string
}

function pct(value: number | null): string {
  if (value == null) return '—'
  return `${Math.round(value * 100)}%`
}

/** Chapter rows carry the subject: two subjects share a chapter id, so
 * two rows can otherwise read identically. */
function subjectSuffix(subject: string | undefined): string {
  if (!subject) return ''
  return ` · ${subject === 'mathematics' ? 'Maths' : subject[0].toUpperCase() + subject.slice(1)}`
}

function seconds(value: number | null): string {
  if (value == null) return '—'
  if (value < 60) return `${Math.round(value)}s`
  const minutes = Math.floor(value / 60)
  const rest = Math.round(value % 60)
  return `${minutes}m ${String(rest).padStart(2, '0')}s`
}

function marks(got: number, max: number): string {
  if (max <= 0) return '—'
  return `${got}/${max}`
}

function compactDate(date: string): string {
  const [, month, day] = date.split('-')
  return `${Number(day)}/${Number(month)}`
}

function maxActivity(stats: DrillStats): number {
  return Math.max(1, ...stats.recentActivity.map((d) => d.attempts))
}

export default function DrillStatsView({ stats, className }: DrillStatsViewProps) {
  if (stats.overall.attempted === 0) {
    return (
      <Card className={cn('border-dashed border-border-strong bg-panel', className)}>
        <CardHeader>
          <CardTitle>Drill stats</CardTitle>
          <CardDescription>No drills yet — your stats will appear here</CardDescription>
        </CardHeader>
      </Card>
    )
  }

  const strongestBar = maxActivity(stats)
  const weakest = stats.chapters.slice(0, 4)

  return (
    <section className={cn('space-y-4', className)} aria-label="PYQ drill stats">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <MetricCard
          icon={<Target className="size-4" />}
          label="Accuracy"
          value={pct(stats.overall.accuracy)}
          detail={`${stats.overall.scored} scored · ${stats.overall.unscored} unscored`}
        />
        <MetricCard
          icon={<Trophy className="size-4" />}
          label="Marks"
          value={marks(stats.overall.totalMarks, stats.overall.availableMarks)}
          detail={`${stats.overall.attempted} attempted`}
        />
        <MetricCard
          icon={<Clock3 className="size-4" />}
          label="Avg time"
          value={seconds(stats.overall.avgSecondsPerQuestion)}
          detail={`${Math.round(stats.overall.totalTimeMs / 60000)} min total`}
        />
        <MetricCard
          icon={<BarChart3 className="size-4" />}
          label="Recent"
          value={String(stats.recentActivity.reduce((sum, d) => sum + d.attempts, 0))}
          detail="attempts in 14 days"
        />
      </div>

      <Card className="bg-panel">
        <CardHeader>
          <CardTitle>Weakest chapters</CardTitle>
          <CardDescription>
            Ranked by accuracy, with two-attempt chapters ahead of one-off attempts.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {weakest.map((chapter) => (
              <div
                key={`${chapter.id}::${chapter.subject ?? ''}`}
                className="grid grid-cols-[1fr_auto] gap-3 rounded-lg border border-border bg-raised/50 p-3"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{chapter.label}{subjectSuffix(chapter.subject)}</div>
                  <div className="text-meta text-muted-foreground">
                    {chapter.attempted} attempted · {seconds(chapter.avgSecondsPerQuestion)} avg
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-sm font-semibold text-highlight">{pct(chapter.accuracy)}</div>
                  <div className="text-meta text-muted-foreground">
                    {marks(chapter.totalMarks, chapter.availableMarks)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="bg-panel">
        <CardHeader>
          <CardTitle>Performance breakdown</CardTitle>
          <CardDescription>Unscored attempts are included in attempted counts, not accuracy.</CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="chapter">
            <TabsList aria-label="Performance breakdown">
              <TabsTrigger value="chapter">By chapter</TabsTrigger>
              <TabsTrigger value="type">By type</TabsTrigger>
            </TabsList>
            <TabsContent value="chapter" className="pt-2">
              <StatsTable groups={stats.chapters} firstColumn="Chapter" />
            </TabsContent>
            <TabsContent value="type" className="pt-2">
              <StatsTable groups={stats.questionTypes} firstColumn="Question type" />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      <Card className="bg-panel">
        <CardHeader>
          <CardTitle>Last 14 days</CardTitle>
          <CardDescription>Attempt count by UTC day.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex h-32 items-end gap-1.5" aria-label="14-day drill activity">
            {stats.recentActivity.map((day) => (
              <div key={day.date} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                <div className="text-meta text-muted-foreground">{day.attempts}</div>
                <div
                  className="w-full rounded-t-md bg-highlight/80"
                  style={{ height: `${Math.max(8, (day.attempts / strongestBar) * 78)}px` }}
                  title={`${day.date}: ${day.attempts} attempts`}
                />
                <div className="text-[10px] text-muted-foreground">{compactDate(day.date)}</div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </section>
  )
}

function StatsTable({ groups, firstColumn }: { groups: DrillGroupStats[]; firstColumn: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead className="border-b border-border text-meta uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="py-2 pr-3 font-medium">{firstColumn}</th>
            <th className="py-2 pr-3 font-medium">Attempted</th>
            <th className="py-2 pr-3 font-medium">Accuracy</th>
            <th className="py-2 pr-3 font-medium">Marks</th>
            <th className="py-2 font-medium">Avg time</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {groups.map((group) => (
            <tr key={`${group.id}::${group.subject ?? ''}`}>
              <td className="max-w-[18rem] py-2 pr-3">
                <span className="block truncate font-medium">{group.label}{subjectSuffix(group.subject)}</span>
                <span className="text-meta text-muted-foreground">
                  {group.scored} scored · {group.unscored} unscored
                </span>
              </td>
              <td className="py-2 pr-3">{group.attempted}</td>
              <td className="py-2 pr-3">{pct(group.accuracy)}</td>
              <td className="py-2 pr-3">{marks(group.totalMarks, group.availableMarks)}</td>
              <td className="py-2">{seconds(group.avgSecondsPerQuestion)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function MetricCard({
  icon,
  label,
  value,
  detail,
}: {
  icon: ReactNode
  label: string
  value: string
  detail: string
}) {
  return (
    <Card className="bg-panel" size="sm">
      <CardContent className="space-y-2">
        <div className="flex items-center gap-2 text-muted-foreground">
          {icon}
          <span className="text-meta uppercase tracking-wide">{label}</span>
        </div>
        <div className="text-display font-semibold leading-none">{value}</div>
        <div className="text-meta text-muted-foreground">{detail}</div>
      </CardContent>
    </Card>
  )
}
