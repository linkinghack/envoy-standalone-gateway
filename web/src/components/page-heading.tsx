import type {ReactNode} from "react";

export function PageHeading({eyebrow, title, description, action}: {eyebrow: string; title: string; description: string; action?: ReactNode}) {
  return <header className="mb-5 flex flex-col gap-4 border-b border-line pb-4 md:flex-row md:items-center md:justify-between">
    <div className="min-w-0 max-w-4xl animate-signal-in">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="font-display text-2xl font-semibold leading-tight tracking-[-.02em] md:text-[1.75rem]">{title}</h1>
        <p className="text-xs font-semibold text-signal">{eyebrow}</p>
      </div>
      <p className="mt-1.5 max-w-3xl text-sm leading-5 text-muted">{description}</p>
    </div>
    {action ? <div className="shrink-0 animate-signal-in [animation-delay:100ms]">{action}</div> : null}
  </header>;
}
