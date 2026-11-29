/** EDIT-15. A room is selected by a point inside it; its selection id carries that point. */
import type { WorldPoint } from '../types';

export const roomId = (p: WorldPoint): string => `room:${p.x.toFixed(3)},${p.y.toFixed(3)}`;
export const isRoomId = (id: string | null): id is string => !!id && id.startsWith('room:');
export function roomPoint(id: string): WorldPoint {
  const [x, y] = id.slice(5).split(',').map(Number) as [number, number];
  return { x, y };
}
