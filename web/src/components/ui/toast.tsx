import React, { createContext, useCallback, useContext, useState } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ToastMessage {
  id: string;
  tone: "healthy" | "danger" | "info";
  title: string;
  description?: string;
}

interface ToastContextValue {
  push: (msg: Omit<ToastMessage, "id">) => void;
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  info: (title: string, description?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const remove = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (msg: Omit<ToastMessage, "id">) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { ...msg, id }]);
      window.setTimeout(() => remove(id), msg.tone === "danger" ? 6500 : 4000);
    },
    [remove],
  );

  const value: ToastContextValue = {
    push,
    success: (title, description) => push({ tone: "healthy", title, description }),
    error: (title, description) => push({ tone: "danger", title, description }),
    info: (title, description) => push({ tone: "info", title, description }),
  };

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-full max-w-sm pointer-events-none px-4 sm:px-0"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={cn(
              "pointer-events-auto bg-surface border rounded-[8px] shadow-[var(--shadow-overlay)] px-4 py-3 flex items-start gap-2.5",
              toast.tone === "healthy" && "border-healthy/40",
              toast.tone === "danger" && "border-danger/40",
              toast.tone === "info" && "border-primary/35",
            )}
          >
            {toast.tone === "healthy" && <CheckCircle2 className="h-4 w-4 text-healthy shrink-0 mt-0.5" />}
            {toast.tone === "danger" && <AlertCircle className="h-4 w-4 text-danger shrink-0 mt-0.5" />}
            {toast.tone === "info" && <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />}
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-medium text-ink">{toast.title}</div>
              {toast.description && <div className="text-xs text-muted mt-0.5 break-words">{toast.description}</div>}
            </div>
            <button
              type="button"
              onClick={() => remove(toast.id)}
              aria-label="关闭通知"
              className="p-0.5 text-muted hover:text-ink cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within ToastProvider");
  }
  return ctx;
}
