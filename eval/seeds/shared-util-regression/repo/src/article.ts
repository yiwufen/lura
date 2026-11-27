import { slugify } from './slug.ts';

export function articleUrl(title: string): string {
  return `/posts/${slugify(title)}`;
}
