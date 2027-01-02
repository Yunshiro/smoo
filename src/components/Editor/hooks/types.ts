export type MutableRef<T> = { current: T }

export type Notify = (message: string, kind?: 'info' | 'success' | 'error') => void
