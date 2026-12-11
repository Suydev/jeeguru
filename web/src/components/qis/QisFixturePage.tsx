import { QisPlayerMount } from './QisPlayerMount'
import { FIXTURE_CLIPS } from './fixtureClips'
import { WALK_FIXTURE } from '@/components/solution/WalkFixturePage'

/** Public, deterministic browser fixture for the extracted QIS runtime. */
export function QisFixturePage() {
  return <main className="min-h-dvh bg-background p-3 text-foreground sm:p-6" data-qis-fixture>
    <div className="mx-auto max-w-6xl">
      <QisPlayerMount walk={WALK_FIXTURE} clips={FIXTURE_CLIPS} boardHero={false} />
    </div>
  </main>
}
