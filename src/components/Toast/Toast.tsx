import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import './Toast.css'

type ToastKind = 'info' | 'success' | 'error'

type ToastItem = {
  id: number
  message: string
  kind: ToastKind
}

type ToastApi = {
  notify: (message: string, kind?: ToastKind) => void
}

const ToastContext = createContext<ToastApi>({ notify: () => {} })

export function useToast() {
  return useContext(ToastContext)
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const nextId = useRef(1)
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer) clearTimeout(timer)
    timers.current.delete(id)
    setItems((current) => current.filter((item) => item.id !== id))
  }, [])

  const notify = useCallback(
    (message: string, kind: ToastKind = 'info') => {
      const text = message.trim()
      if (!text) return
      const id = nextId.current++
      setItems((current) => [...current.slice(-2), { id, message: text, kind }])
      const timer = setTimeout(() => dismiss(id), kind === 'error' ? 5200 : 3400)
      timers.current.set(id, timer)
    },
    [dismiss],
  )

  const api = useMemo(() => ({ notify }), [notify])

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-viewport" aria-live="polite">
        {items.map((item) => {
          const Icon = item.kind === 'error' ? AlertCircle : item.kind === 'success' ? CheckCircle2 : Info
          return (
            <div key={item.id} className={`toast toast-${item.kind}`} role="status">
              <Icon size={15} strokeWidth={1.9} className="toast-icon" />
              <span className="toast-message">{item.message}</span>
              <button
                type="button"
                className="toast-close"
                aria-label="关闭提示"
                onClick={() => dismiss(item.id)}
              >
                <X size={13} />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}
