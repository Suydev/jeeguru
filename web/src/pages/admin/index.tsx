import { useEffect, useMemo, useState } from 'react'

/* Super-admin panel — owner only, read-only.
   The server decides: non-admin gets 403 and no data. This page
   only shows what /api/admin-panel/* returns, one page at a time.
   A blocked visitor sees only the refusal — no search box, no
   student list shell. Fingerprint: solid content panels, glass
   only on the top bar, lavender accent. */

type Student = {
  id: string; name: string; email: string | null
  created_at: string; chats: number; exchanges: number
  last_active: string | null; genuine_active: boolean
}
type ChatRow = {
  id: string; title: string; created_at: string
  updated_at: string; exchanges: number
}

async function get(path: string) {
  const r = await fetch(path, { credentials: 'same-origin' })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(body.message || 'Could not load.')
  return body
}

export function AdminPage() {
  const [students, setStudents] = useState<Student[]>([])
  const [studentsMore, setStudentsMore] = useState(false)
  const [meta, setMeta] = useState('')
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [query, setQuery] = useState('')
  const [detail, setDetail] = useState<any>(null)
  const [chat, setChat] = useState<any>(null)

  useEffect(() => {
    get('/api/admin-panel/students')
      .then((d) => {
        setStudents(d.students)
        setStudentsMore(!!d.has_more)
        setMeta(`${d.genuine_active} genuine active students · ${d.total} accounts`)
        setLoaded(true)
      })
      .catch((e) => setError(e.message))
  }, [])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return students
    return students.filter((s) =>
      `${s.name} ${s.email ?? ''}`.toLowerCase().includes(q))
  }, [students, query])

  const moreStudents = async () => {
    const d = await get(
      `/api/admin-panel/students?offset=${students.length}`)
      .catch((e) => { setError(e.message); return null })
    if (!d) return
    setStudents((prev) => [...prev, ...d.students])
    setStudentsMore(!!d.has_more)
  }
  const openStudent = async (id: string) => {
    setChat(null)
    setDetail(await get(`/api/admin-panel/students/${encodeURIComponent(id)}`)
      .catch((e) => { setError(e.message); return null }))
  }
  const moreChats = async () => {
    if (!detail) return
    const d = await get(
      `/api/admin-panel/students/${encodeURIComponent(detail.student.id)}` +
      `?offset=${detail.chats.length}`)
      .catch((e) => { setError(e.message); return null })
    if (!d) return
    setDetail({ ...d, chats: [...detail.chats, ...d.chats] })
  }
  const openChat = async (id: string) => {
    setChat(await get(`/api/admin-panel/chats/${encodeURIComponent(id)}`)
      .catch((e) => { setError(e.message); return null }))
  }
  const moreExchanges = async () => {
    if (!chat) return
    const d = await get(
      `/api/admin-panel/chats/${encodeURIComponent(chat.chat.id)}` +
      `?offset=${chat.exchanges.length}`)
      .catch((e) => { setError(e.message); return null })
    if (!d) return
    setChat({ ...d, exchanges: [...chat.exchanges, ...d.exchanges] })
  }

  const header = (
    <header className="glass-surface sticky top-0 z-10 flex min-h-14 items-center gap-3 px-4">
      <a href="/" className="text-sm text-muted-foreground">← JEE Guru</a>
      <h1 className="text-base font-semibold">Super Admin</h1>
      <span className="text-xs text-muted-foreground">Read only</span>
    </header>
  )

  /* Blocked (or failed first load): refusal only. No search box, no
     list shell, nothing that hints at what the panel holds. */
  if (!loaded) {
    return (
      <div className="min-h-dvh bg-background text-foreground">
        {header}
        <main className="mx-auto max-w-6xl p-4">
          <section className="rounded-2xl bg-panel p-4">
            <p className="text-sm text-muted-foreground">
              {error || 'Loading…'}
            </p>
          </section>
        </main>
      </div>
    )
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {header}
      <main className="mx-auto grid max-w-6xl gap-4 p-4 lg:grid-cols-[380px_1fr]">
        <section className="rounded-2xl bg-panel p-4">
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Students
          </p>
          <p className="mt-1 text-sm text-muted-foreground">{meta}</p>
          <input
            value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or email"
            className="mt-3 min-h-11 w-full rounded-full bg-raised px-4 text-sm outline-none"
          />
          {error && <p className="mt-3 text-sm text-red-300">{error}</p>}
          <div className="mt-3 space-y-2">
            {shown.map((s) => (
              <button key={s.id} onClick={() => openStudent(s.id)}
                className="block min-h-11 w-full rounded-2xl bg-raised p-3 text-left">
                <span className="flex items-center gap-2 text-sm font-medium">
                  {s.name}
                  {s.genuine_active && (
                    <span className="rounded-full bg-highlight px-2 py-0.5 text-[11px] text-black">
                      genuine active
                    </span>)}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {s.email ?? 'no email'} · {s.chats} chats · {s.exchanges} exchanges
                </span>
                <span className="block text-xs text-muted-foreground">
                  Last active {s.last_active?.slice(0, 10) ?? 'never'}
                </span>
              </button>
            ))}
          </div>
          {studentsMore && (
            <button onClick={moreStudents}
              className="mt-3 min-h-11 w-full rounded-full bg-raised px-4 text-sm">
              Load more students
            </button>)}
        </section>

        <section className="rounded-2xl bg-panel p-4">
          {!detail && !chat && (
            <p className="text-sm text-muted-foreground">
              Pick a student to see their chats.
            </p>)}
          {detail && !chat && (
            <>
              <h2 className="text-lg font-semibold">{detail.student.name}</h2>
              <p className="text-sm text-muted-foreground">
                {detail.student.email} · joined {detail.student.created_at?.slice(0, 10)}
              </p>
              <p className="mt-2 text-sm">
                {detail.counts.chats} chats · {detail.counts.exchanges} exchanges ·{' '}
                {detail.counts.deck} deck · {detail.counts.pyq_attempts} PYQ attempts ·{' '}
                {detail.counts.reports} reports
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Settings keys: {detail.settings_keys.join(', ') || 'none'}
              </p>
              <div className="mt-4 space-y-2">
                {detail.chats.map((c: ChatRow) => (
                  <button key={c.id} onClick={() => openChat(c.id)}
                    className="block min-h-11 w-full rounded-2xl bg-raised p-3 text-left">
                    <span className="block text-sm font-medium">
                      {c.title || 'Untitled chat'}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {c.exchanges} exchanges · {c.updated_at?.slice(0, 10)}
                    </span>
                  </button>
                ))}
              </div>
              {detail.has_more && (
                <button onClick={moreChats}
                  className="mt-3 min-h-11 w-full rounded-full bg-raised px-4 text-sm">
                  Load more chats
                </button>)}
            </>)}
          {chat && (
            <>
              <button onClick={() => setChat(null)}
                className="min-h-11 text-sm text-muted-foreground">
                ← Back to student
              </button>
              <h2 className="text-lg font-semibold">
                {chat.chat.title || 'Untitled chat'}
              </h2>
              <p className="text-sm text-muted-foreground">
                {chat.chat.student_name} · {chat.chat.student_email}
              </p>
              <div className="mt-4 space-y-4">
                {chat.exchanges.map((e: any) => (
                  <article key={e.id} className="rounded-2xl bg-raised p-4">
                    <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                      Student asked
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm">
                      {e.question || ''}
                    </p>
                    <p className="mt-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                      Teacher answered
                    </p>
                    <p className="mt-1 whitespace-pre-wrap font-serif text-base leading-relaxed">
                      {e.answer || ''}
                    </p>
                  </article>
                ))}
              </div>
              {chat.has_more && (
                <button onClick={moreExchanges}
                  className="mt-3 min-h-11 w-full rounded-full bg-raised px-4 text-sm">
                  Load more exchanges
                </button>)}
            </>)}
        </section>
      </main>
    </div>
  )
}
