// Version de la TUI : injectée par esbuild au build de publication (`pnpm build:tui`), `dev` sous `pnpm tui`.
declare const __NEURAL_TUI_VERSION__: string | undefined

export const VERSION: string = typeof __NEURAL_TUI_VERSION__ === 'string' ? __NEURAL_TUI_VERSION__ : 'dev'
