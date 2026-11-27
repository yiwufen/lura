import { slugify } from './slug.ts';

export function tagUrl(name: string): string {
  return `/tags/${slugify(name)}`;
}
