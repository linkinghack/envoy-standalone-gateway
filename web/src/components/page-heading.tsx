import type {ReactNode} from "react";

export function PageHeading({eyebrow, title, description, action}: {eyebrow: string; title: string; description: string; action?: ReactNode}) {
  return <header className="mb-7 grid gap-5 border-b border-line pb-6 md:grid-cols-[1fr_auto] md:items-end">
    <div className="max-w-3xl animate-signal-in">
      <p className="mb-2 text-sm font-semibold text-signal">{eyebrow}</p>
      <h1 className="font-display text-3xl font-semibold leading-tight tracking-[-.025em] md:text-4xl">{title}</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-muted md:text-[.9375rem]">{description}</p>
    </div>
    {action ? <div className="animate-signal-in [animation-delay:100ms]">{action}</div> : null}
  </header>;
}
