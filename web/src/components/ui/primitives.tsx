import React, { useEffect } from "react";
import { AlertCircle, CheckCircle2, Info, Loader2, X, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

// Button
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "outline";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "secondary", size = "md", loading, disabled, children, type = "button", ...props }, ref) => {
    const variants: Record<NonNullable<ButtonProps["variant"]>, string> = {
      primary:
        "bg-primary text-white hover:bg-primary-strong border border-transparent shadow-xs disabled:bg-primary/50",
      secondary:
        "bg-surface text-ink border border-line hover:border-primary/50 hover:bg-primary-soft/60 disabled:opacity-50",
      outline:
        "bg-transparent text-ink border border-line hover:bg-surface-subtle disabled:opacity-50",
      ghost:
        "bg-transparent text-muted hover:text-ink hover:bg-surface-subtle border border-transparent disabled:opacity-50",
      danger:
        "bg-danger text-white hover:bg-danger/90 border border-transparent disabled:bg-danger/50",
    };

    const sizes: Record<NonNullable<ButtonProps["size"]>, string> = {
      sm: "h-8 px-3 text-xs gap-1.5 rounded-[6px]",
      md: "h-10 px-4 text-sm gap-2 rounded-[7px]",
      lg: "h-11 px-5 text-sm gap-2 rounded-[7px]",
    };

    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        className={cn(
          "inline-flex items-center justify-center font-medium transition-colors cursor-pointer select-none whitespace-nowrap disabled:cursor-not-allowed",
          variants[variant],
          sizes[size],
          className,
        )}
        {...props}
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {children}
      </button>
    );
  },
);
Button.displayName = "Button";

// Badge
export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: "neutral" | "primary" | "healthy" | "warning" | "danger";
  mono?: boolean;
}

export function Badge({ className, tone = "neutral", mono, children, ...props }: BadgeProps) {
  const tones: Record<NonNullable<BadgeProps["tone"]>, string> = {
    neutral: "bg-surface-subtle text-muted border-line",
    primary: "bg-primary-soft text-primary-strong border-primary/20",
    healthy: "bg-healthy-soft text-healthy border-healthy/25",
    warning: "bg-warning-soft text-warning border-warning/30",
    danger: "bg-danger-soft text-danger border-danger/25",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-[5px] border",
        tones[tone],
        mono && "font-mono",
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}

// Card
export function Card({
  className,
  raised = false,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { raised?: boolean }) {
  return (
    <div
      className={cn(
        "bg-surface border border-line rounded-[8px]",
        raised && "shadow-[var(--shadow-panel)]",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("px-5 py-4 border-b border-line flex items-center justify-between gap-3", className)}
      {...props}
    />
  );
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5", className)} {...props} />;
}

// Form Controls
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "w-full h-10 px-3 text-sm bg-surface text-ink border border-line rounded-[7px]",
        "placeholder:text-muted/60 focus:border-primary focus:ring-3 focus:ring-primary/15 focus:outline-none",
        "disabled:bg-surface-subtle disabled:text-muted disabled:cursor-not-allowed",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      "w-full px-3 py-2.5 text-sm bg-surface text-ink border border-line rounded-[7px]",
      "placeholder:text-muted/60 focus:border-primary focus:ring-3 focus:ring-primary/15 focus:outline-none",
      "disabled:bg-surface-subtle disabled:text-muted disabled:cursor-not-allowed",
      className,
    )}
    {...props}
  />
));
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      "w-full h-10 px-3 text-sm bg-surface text-ink border border-line rounded-[7px]",
      "focus:border-primary focus:ring-3 focus:ring-primary/15 focus:outline-none",
      "disabled:bg-surface-subtle disabled:text-muted disabled:cursor-not-allowed",
      className,
    )}
    {...props}
  />
));
Select.displayName = "Select";

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn("block text-xs font-medium text-ink mb-1.5", className)}
      {...props}
    />
  );
}

export function FieldHint({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn("text-xs text-muted mt-1", className)}>{children}</p>;
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="text-xs text-danger mt-1 flex items-center gap-1" role="alert">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

// Alert Banner
export function AlertBanner({
  tone = "info",
  title,
  children,
  action,
  className,
}: {
  tone?: "info" | "healthy" | "warning" | "danger";
  title?: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  const styles = {
    info: "bg-primary-soft border-primary/25 text-ink",
    healthy: "bg-healthy-soft border-healthy/30 text-ink",
    warning: "bg-warning-soft border-warning/35 text-ink",
    danger: "bg-danger-soft border-danger/30 text-ink",
  };
  const icons = {
    info: <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />,
    healthy: <CheckCircle2 className="h-4 w-4 text-healthy shrink-0 mt-0.5" />,
    warning: <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />,
    danger: <AlertCircle className="h-4 w-4 text-danger shrink-0 mt-0.5" />,
  };

  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn("border rounded-[8px] px-4 py-3 flex items-start justify-between gap-3", styles[tone], className)}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {icons[tone]}
        <div className="min-w-0 text-sm">
          {title && <div className="font-semibold text-ink">{title}</div>}
          {children && <div className="text-muted mt-0.5 break-words">{children}</div>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

// Tabs
export interface TabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
}

export function Tabs<T extends string>({
  items,
  active,
  onChange,
  className,
}: {
  items: TabItem<T>[];
  active: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={cn("flex items-center gap-1 border-b border-line overflow-x-auto", className)}
    >
      {items.map((item) => {
        const isActive = item.id === active;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(item.id)}
            className={cn(
              "px-3.5 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-2",
              isActive
                ? "border-primary text-primary"
                : "border-transparent text-muted hover:text-ink hover:border-line-strong",
            )}
          >
            <span>{item.label}</span>
            {item.count !== undefined && (
              <span
                className={cn(
                  "px-1.5 py-0.5 text-[11px] font-mono rounded-[4px] tabular-nums",
                  isActive ? "bg-primary-soft text-primary" : "bg-surface-subtle text-muted",
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// Empty State
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="py-12 px-6 text-center flex flex-col items-center justify-center">
      {icon && (
        <div className="h-11 w-11 rounded-[8px] bg-surface-subtle border border-line flex items-center justify-center text-muted mb-3">
          {icon}
        </div>
      )}
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      {description && <p className="text-sm text-muted max-w-md mt-1">{description}</p>}
      {action && <div className="mt-4 flex items-center gap-2">{action}</div>}
    </div>
  );
}

// Spinner
export function PageLoading({ label = "正在加载..." }: { label?: string }) {
  return (
    <div className="py-16 flex flex-col items-center justify-center gap-3 text-muted">
      <Loader2 className="h-6 w-6 animate-spin text-primary" />
      <span className="text-sm">{label}</span>
    </div>
  );
}

// Modal Dialog
export function ModalDialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  maxWidth = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/50"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          "w-full bg-surface border border-line rounded-[10px] shadow-[var(--shadow-overlay)] flex flex-col max-h-[90vh]",
          maxWidth,
        )}
      >
        <div className="px-5 py-4 border-b border-line flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-ink">{title}</h2>
            {description && <p className="text-xs text-muted mt-0.5">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="p-1.5 rounded-[6px] text-muted hover:text-ink hover:bg-surface-subtle cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
        {footer && (
          <div className="px-5 py-3.5 border-t border-line bg-surface-subtle/60 flex items-center justify-end gap-2.5 rounded-b-[10px]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

// Slide-Over Drawer
export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  headerExtra,
  children,
  footer,
  widthClass = "max-w-3xl",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerExtra?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  widthClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-ink/45"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          "w-full h-full bg-surface border-l border-line shadow-[var(--shadow-overlay)] flex flex-col",
          widthClass,
        )}
      >
        <div className="px-6 py-4 border-b border-line flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-ink truncate">{title}</h2>
            {subtitle && <p className="text-xs text-muted font-mono truncate mt-0.5">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerExtra}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭抽屉"
              className="p-2 rounded-[6px] text-muted hover:text-ink hover:bg-surface-subtle cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="px-6 py-3.5 border-t border-line bg-surface-subtle flex items-center justify-between gap-3 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

// Page Header
export function PageHeader({
  title,
  description,
  actions,
  meta,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  meta?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          {meta}
        </div>
        {description && <p className="text-sm text-muted mt-1 max-w-3xl">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2.5 shrink-0 flex-wrap">{actions}</div>}
    </div>
  );
}
