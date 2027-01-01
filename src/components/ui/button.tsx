import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/cn';

/**
 * Button primitive following shadcn/ui's API and composition model
 * (cva variant × size matrix, `cn()` class merging, `data-slot` hooks),
 * mapped onto Vinyl's semantic token classes instead of Tailwind utilities:
 *   default     -> .btn                 (accent fill)
 *   secondary   -> .btn.secondary       (quiet surface + hairline)
 *   outline     -> .btn.secondary       (Vinyl has one quiet-button look)
 *   ghost       -> .btn.ghost           (transparent + hairline)
 *   destructive -> .btn.danger          (danger fill)
 *   size sm     -> .btn.small
 * shadcn's Radix `Slot`/`asChild` is deliberately omitted: Vinyl has no
 * anchor-as-button cases, and the rendered DOM stays a plain <button>
 * so existing queries, tests and CSS keep working unchanged.
 */
const buttonVariants = cva('btn', {
  variants: {
    variant: {
      default: '',
      secondary: 'secondary',
      outline: 'secondary',
      ghost: 'ghost',
      destructive: 'danger',
    },
    size: {
      default: '',
      sm: 'small',
    },
  },
  defaultVariants: {
    variant: 'default',
    size: 'default',
  },
});

export interface ButtonProps
  extends React.ComponentProps<'button'>,
    VariantProps<typeof buttonVariants> {}

function Button({ className, variant = 'default', size = 'default', ...props }: ButtonProps) {
  return (
    <button
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Button, buttonVariants };
