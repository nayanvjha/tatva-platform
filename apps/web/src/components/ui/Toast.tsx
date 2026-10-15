'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import styles from './toast.module.css';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastMessage {
  id: number;
  text: string;
  action?: ToastAction;
}

type Show = (text: string, action?: ToastAction) => void;

const ToastContext = createContext<Show | null>(null);

/** Visible time (06 §12.34, motion token toast 4000 ms); paused while focused or hovered. */
export const TOAST_MS = 4000;

/**
 * Toast for the console (kit 40.37): one at a time, queued, 4 s, announced politely, ink fill
 * with white text, radius 12, at most one action with a 44 × 44 target (A11Y-15). It confirms
 * what just happened; never the only record of an outcome and never an error that needs action.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<ToastMessage[]>([]);
  const [paused, setPaused] = useState(false);
  const nextId = useRef(1);
  const show = useCallback<Show>((text, action) => {
    setQueue((q) => [...q, { id: nextId.current++, text, action }]);
  }, []);
  const current = queue[0];

  useEffect(() => {
    if (!current || paused) return;
    const t = setTimeout(() => setQueue((q) => q.slice(1)), TOAST_MS);
    return () => clearTimeout(t);
  }, [current, paused]);

  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className={styles.host} role="status" aria-live="polite" aria-atomic="true">
        {current ? (
          <div
            key={current.id}
            className={styles.toast}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
          >
            <span>{current.text}</span>
            {current.action ? (
              <button
                type="button"
                className={styles.action}
                onClick={() => {
                  current.action?.onClick();
                  setQueue((q) => q.slice(1));
                }}
              >
                {current.action.label}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): Show {
  const show = useContext(ToastContext);
  if (!show) throw new Error('useToast must be used inside ToastProvider');
  return show;
}

/** A static toast for the kit gallery and for server-rendered previews. */
export function ToastView({ text, action }: { text: string; action?: string }) {
  return (
    <div className={styles.toast}>
      <span>{text}</span>
      {action ? (
        <button type="button" className={styles.action}>
          {action}
        </button>
      ) : null}
    </div>
  );
}
