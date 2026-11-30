export interface Item {
  id: string;
  createdAt: number;
  title: string;
}

/** 列表展示顺序：按新增顺序（先创建的在前）。 */
export function sortItems(items: Item[]): Item[] {
  return [...items];
}
