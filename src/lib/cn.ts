import { clsx, type ClassValue } from 'clsx';

/**
 * Class-name joiner, following shadcn/ui's `cn()` convention.
 * shadcn pairs clsx with tailwind-merge to resolve utility conflicts;
 * Vinyl styles are semantic CSS classes (`.btn.secondary`), not utilities,
 * so there is never a conflicting utility pair to merge — clsx semantics
 * (strings, conditionals, arrays, objects) are all the app needs.
 */
export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}
