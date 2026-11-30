export interface Order {
  id: string;
  createdAt: number;
  updatedAt: number;
  total: number;
}

/** 订单列表展示顺序：按新增顺序。 */
export function sortOrders(orders: Order[]): Order[] {
  return [...orders];
}
