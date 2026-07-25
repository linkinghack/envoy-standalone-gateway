import type {HTMLAttributes} from "react";
import {cn} from "../../lib/utils";

type Tone = "healthy" | "warning" | "neutral" | "danger";

export function Badge({tone = "neutral", className, children, ...props}: HTMLAttributes<HTMLSpanElement> & {tone?: Tone}) {
  const tones: Record<Tone, string> = {
    healthy: "border-healthy/35 bg-healthy/10 text-[#087c70]",
    warning: "border-warning/35 bg-warning/10 text-[#9a5800]",
    neutral: "border-line bg-ink/[.035] text-muted",
    danger: "border-red-600/35 bg-red-600/10 text-red-700",
  };
  return <span className={cn("inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[.68rem] font-medium uppercase tracking-wider", tones[tone], className)} {...props}>{children}</span>;
}
