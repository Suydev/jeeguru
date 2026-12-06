/**
 * Listen: POST /api/tts for MP3 audio; when the server cannot synthesise,
 * ask it for the linearised speech text (mode: "text") and read it with
 * the browser's own voice. Nothing is spoken that the server did not
 * linearise, so maths is read as words on both paths.
 */
export const VOICE_KEY = 'jeerag.voice'
export const VOICE_EVENT = 'jeerag-voice-change'

export function voiceEnabled(): boolean {
  try {
    return localStorage.getItem(VOICE_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setVoiceEnabled(on: boolean) {
  try {
    localStorage.setItem(VOICE_KEY, on ? 'on' : 'off')
  } catch {
    /* device storage unavailable: the switch still applies this session */
  }
  window.dispatchEvent(new Event(VOICE_EVENT))
}

function playAudio(blob: Blob, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const audio = new Audio(url)
    const cleanup = () => URL.revokeObjectURL(url)
    audio.onended = () => {
      cleanup()
      resolve()
    }
    audio.onerror = () => {
      cleanup()
      reject(new Error('Audio playback failed'))
    }
    signal.addEventListener('abort', () => {
      audio.pause()
      cleanup()
      resolve()
    })
    audio.play().catch((err: unknown) => {
      cleanup()
      reject(err instanceof Error ? err : new Error('Audio playback failed'))
    })
  })
}

function speakInBrowser(text: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!('speechSynthesis' in window)) {
      reject(new Error('This browser has no speech voice'))
      return
    }
    const u = new SpeechSynthesisUtterance(text)
    u.lang = 'en-IN'
    u.onend = () => resolve()
    u.onerror = (e) =>
      e.error === 'interrupted' || e.error === 'canceled'
        ? resolve()
        : reject(new Error('Browser speech failed'))
    signal.addEventListener('abort', () => window.speechSynthesis.cancel())
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(u)
  })
}

export async function speakText(text: string, signal: AbortSignal): Promise<void> {
  if (!text.trim()) throw new Error('Nothing to read yet')
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    signal,
  })
  if (res.ok && (res.headers.get('content-type') ?? '').includes('audio')) {
    await playAudio(await res.blob(), signal)
    return
  }
  if (res.status === 400) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error ?? 'Nothing speakable in this answer')
  }
  // MP3 unavailable on this server: same words, browser voice.
  const alt = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, mode: 'text' }),
    signal,
  })
  if (!alt.ok) throw new Error('Voice is unavailable right now')
  const data = (await alt.json()) as { ok?: boolean; text?: string }
  if (!data.ok || !data.text) throw new Error('Voice is unavailable right now')
  await speakInBrowser(data.text, signal)
}
