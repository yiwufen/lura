export interface Page<T> {
  items: T[];
  page: number;
  totalPages: number;
  total: number;
}

/** 对数组做内存分页；page 从 1 开始。 */
export function paginate<T>(items: T[], page: number, size: number): Page<T> {
  const total = items.length;
  const totalPages = Math.ceil(total / size);
  const start = (page - 1) * size;
  return { items: items.slice(start, start + size), page, totalPages, total };
}
