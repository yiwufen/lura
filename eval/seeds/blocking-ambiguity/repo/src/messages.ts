export interface Message {
  id: string;
  createdAt: number;
  updatedAt: number;
  body: string;
}

/** 消息列表展示顺序：按新增顺序。 */
export function sortMessages(messages: Message[]): Message[] {
  return [...messages];
}
