// web/src/components/shell/ModelLimitSections.tsx
/**
 * Settings → Model (Suyash, 2026-12-10):
 * 1. "Your free limit" — this 12 hours' shared-lane teacher answers and
 *    walks, used/remaining, resets 1 am / 1 pm India time. Plain words.
 * 2. OpenRouter free models — step-by-step get a free key, paste it
 *    (stays in this browser, per account), pick from the LIVE free
 *    list (fetched fresh; free models change over time, so nothing
 *    is hardcoded). If the student's picked model has vanished from
 *    the live list, we switch to today's recommended free model and
 *    say so plainly — never a dead end.
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, ExternalLink } from 'lucide-react'
import { toast } from '@/components/ui/sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  fetchFreeLimit,
  fetchOpenRouterFreeModels,
  loadProviderConfig,
  saveProviderConfig,
  type FreeLimitStatus,
  type OpenRouterFreeList,
} from '@/lib/api'

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1'

function LimitRow({
  label,
  used,
  limit,
  remaining,
}: {
  label: string
  used: number
  limit: number | null
  remaining: number | null
}) {
  const pct =
    limit !== null && limit > 0
      ? Math.min(100, Math.round((used / limit) * 100))
      : 100
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-ui text-ink-2">{label}</span>
        <span className="text-meta text-ink-3">
          {used} of {limit} used · {remaining} left this 12 hours
        </span>
      </div>
      <div
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2"
        role="progressbar"
        aria-label={label}
        aria-valuenow={used}
        aria-valuemin={0}
        aria-valuemax={limit ?? undefined}
      >
        <div
          className="h-full rounded-full bg-highlight"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}

export function FreeLimitSection() {
  const [status, setStatus] = useState<FreeLimitStatus | null>(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let live = true
    void fetchFreeLimit().then((next) => {
      if (live) {
        setStatus(next)
        setLoaded(true)
      }
    })
    return () => {
      live = false
    }
  }, [])

  if (!loaded) return null
  if (!status || !status.applies) return null

  if (status.unlimited) {
    return (
      <section className="space-y-3" aria-labelledby="free-limit-heading">
        <div>
          <h3 id="free-limit-heading" className="text-sm font-medium text-ink-1">
            Your free limit
          </h3>
          <p className="mt-1 text-meta text-ink-3">
            Unlimited — teacher answers and step-by-step walks on the
            JEE Guru free model have no limit on your account.
          </p>
        </div>
      </section>
    )
  }

  return (
    <section className="space-y-3" aria-labelledby="free-limit-heading">
      <div>
        <h3 id="free-limit-heading" className="text-sm font-medium text-ink-1">
          Your free limit
        </h3>
        <p className="mt-1 text-meta text-ink-3">
          Teacher answers and step-by-step walks on the JEE Guru free
          model are limited every 12 hours, so the free lane stays
          fast for everyone. It resets at 1 o'clock India time
          (1 am and 1 pm). Your own model
          below has no JEE Guru limit.
        </p>
      </div>
      {status.unavailable ? (
        <p className="text-meta text-ink-3">
          Could not read this window's count just now — your limit still
          works as usual.
        </p>
      ) : (
        <div className="space-y-3 rounded-lg border border-border bg-surface-2 px-3 py-3">
          <LimitRow label="Teacher answers" {...status.answers} />
          <LimitRow label="Step-by-step walks" {...status.walks} />
        </div>
      )}
    </section>
  )
}

export function OpenRouterFreeSection() {
  const initial = loadProviderConfig()
  const onOpenRouter = initial?.baseUrl === OPENROUTER_BASE
  const [apiKey, setApiKey] = useState(onOpenRouter ? initial.apiKey : '')
  const [list, setList] = useState<OpenRouterFreeList | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activeModel, setActiveModel] = useState<string | null>(
    onOpenRouter ? initial.model : null,
  )
  const [switchedNote, setSwitchedNote] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const next = await fetchOpenRouterFreeModels()
      setList(next)
      if (next.error) setError(next.error)
      // Vanished-model fallback: the picked free model is no longer
      // served. Switch to today's recommended one and say so.
      const current = loadProviderConfig()
      if (
        current?.baseUrl === OPENROUTER_BASE &&
        next.models.length > 0 &&
        !next.models.some((m) => m.id === current.model)
      ) {
        const fallback = next.models[0]
        saveProviderConfig({ ...current, model: fallback.id })
        setActiveModel(fallback.id)
        setSwitchedNote(
          `${current.model} is no longer offered free, so we switched ` +
            `you to ${fallback.name} — today's recommended free model. ` +
            'You can pick another below.',
        )
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not reach OpenRouter just now. Try again in a minute.',
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const pick = (modelId: string, name: string) => {
    if (!apiKey.trim()) {
      toast.error('Paste your OpenRouter API key first')
      return
    }
    saveProviderConfig({
      baseUrl: OPENROUTER_BASE,
      apiKey: apiKey.trim(),
      format: 'openai-chat',
      model: modelId,
    })
    setActiveModel(modelId)
    setSwitchedNote(null)
    toast.success(`Using ${name} — no JEE Guru limit`)
  }

  return (
    <section className="space-y-4" aria-labelledby="openrouter-heading">
      <div>
        <h3 id="openrouter-heading" className="text-sm font-medium text-ink-1">
          Your own free model — OpenRouter
        </h3>
        <p className="mt-1 text-meta text-ink-3">
          Want more than the 12-hour free limit? OpenRouter gives free
          AI models with your own free key. It takes two minutes:
        </p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-meta text-ink-2">
          <li>
            Open{' '}
            <a
              href={list?.keys_url ?? 'https://openrouter.ai/keys'}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-highlight underline underline-offset-2"
            >
              openrouter.ai/keys
              <ExternalLink className="mb-0.5 inline size-3.5" aria-hidden />
            </a>{' '}
            and make a free account.
          </li>
          <li>Tap “Create API key”, give it any name, and copy the key.</li>
          <li>Paste it below and pick a free model. Done.</li>
        </ol>
        <p className="mt-1 text-meta text-ink-3">
          Your key stays in this browser, tied to your account on this
          device. It is never saved to JEE Guru's servers.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="openrouter-api-key">OpenRouter API key</Label>
        <Input
          id="openrouter-api-key"
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="sk-or-…"
          autoComplete="off"
        />
      </div>

      {switchedNote && (
        <p
          role="status"
          className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-meta text-ink-2"
        >
          {switchedNote}
        </p>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-3">
          <Label>Free models right now</Label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11"
            onClick={() => void load()}
            disabled={loading}
          >
            {loading ? 'Checking…' : 'Refresh list'}
          </Button>
        </div>
        <p className="text-meta text-ink-3">
          This list is fetched live from OpenRouter — free models
          change over time, so it is never baked into the app.
        </p>
        {error && (
          <p role="alert" className="text-meta text-destructive">
            {error}
          </p>
        )}
        {list && list.models.length > 0 && (
          <ul
            className="max-h-80 overflow-y-auto rounded-lg border border-border bg-panel py-1"
            role="listbox"
            aria-label="Free models on OpenRouter"
          >
            {list.models.map((model) => (
              <li key={model.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={model.id === activeModel}
                  className={`flex min-h-11 w-full items-start gap-2 px-3 py-2 text-left hover:bg-surface-2 ${
                    model.id === activeModel
                      ? 'bg-highlight/10 text-ink-1'
                      : 'text-ink-2'
                  }`}
                  onClick={() => pick(model.id, model.name)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-ui font-medium">{model.name}</span>
                      {model.recommended && (
                        <span className="rounded-full bg-highlight/15 px-2 py-0.5 text-meta font-medium text-highlight">
                          Recommended
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-meta text-ink-3">
                      {model.why}
                    </span>
                  </span>
                  {model.id === activeModel && (
                    <Check className="mt-1 size-4 shrink-0" aria-hidden />
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        {list && list.models.length === 0 && !error && (
          <p className="text-meta text-ink-3">
            No free models are being served right now. Your JEE Guru
            free model still works — check back later.
          </p>
        )}
      </div>
    </section>
  )
}
