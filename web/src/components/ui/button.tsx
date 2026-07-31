import {cva, type VariantProps} from "class-variance-authority";
import {forwardRef, type ButtonHTMLAttributes} from "react";
import {cn} from "../../lib/utils";

const buttonVariants = cva(
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border px-4 text-sm font-semibold transition-[background,color,border-color,transform,box-shadow] focus-visible:ring-2 focus-visible:ring-signal/30 disabled:pointer-events-none disabled:opacity-50 active:translate-y-px",
  {
    variants: {
      variant: {
        primary: "border-signal bg-signal text-white shadow-sm hover:border-signal-strong hover:bg-signal-strong",
        secondary: "border-ink/20 bg-paper text-ink hover:border-signal/40 hover:bg-signal/[.06]",
        ghost: "border-transparent bg-transparent text-current hover:border-line hover:bg-ink/[.04]",
        danger: "border-red-600 bg-red-600 text-white hover:border-red-700 hover:bg-red-700",
      },
      size: {
        sm: "min-h-9 px-3 text-sm",
        md: "min-h-10 px-4",
        lg: "min-h-12 px-6 text-base",
        icon: "h-10 w-10 p-0",
      },
    },
    defaultVariants: {variant: "primary", size: "md"},
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({className, variant, size, ...props}, ref) => (
  <button ref={ref} className={cn(buttonVariants({variant, size}), className)} {...props} />
));
Button.displayName = "Button";
