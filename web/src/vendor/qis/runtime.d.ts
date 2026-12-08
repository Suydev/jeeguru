export interface QisRuntime {
  destroy(): void
  html: HTMLElement
  body: HTMLElement
  dead: boolean
}

export function createRuntime(options: {
  frame: HTMLElement
  root: HTMLElement
  version: string
  port: MessagePort
  onEvent?: (...args: unknown[]) => void
}): QisRuntime
