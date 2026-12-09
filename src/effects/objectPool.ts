/**
 * Fixed-capacity zero-allocation ObjectPool.
 * Pre-allocates all instances upfront and recycles slots via an O(1) free stack
 * (with oldest-active eviction on exhaustion) to eliminate garbage collection
 * pauses during heavy 60 FPS particle and shockwave bursts.
 */
export class ObjectPool<T> {
  private readonly items: T[];
  private readonly activeOrder: T[] = [];
  private readonly activeSet = new Set<T>();
  private readonly freeList: T[];

  constructor(
    public readonly capacity: number,
    factory: (index: number) => T
  ) {
    this.items = new Array<T>(capacity);
    this.freeList = new Array<T>(capacity);
    for (let i = 0; i < capacity; i++) {
      const item = factory(i);
      this.items[i] = item;
      this.freeList[i] = item;
    }
  }

  get activeCount(): number {
    return this.activeSet.size;
  }

  /** Acquires a pre-allocated slot, recycling the oldest active slot if full. */
  acquire(): T | null {
    if (this.capacity === 0) return null;

    let item = this.freeList.pop();
    if (!item) {
      // Pool exhausted: recycle oldest active item instead of allocating heap memory.
      item = this.activeOrder.shift();
      if (!item) return null;
      this.activeSet.delete(item);
    }

    this.activeSet.add(item);
    this.activeOrder.push(item);
    return item;
  }

  release(item: T): void {
    if (!this.activeSet.has(item)) return;
    this.activeSet.delete(item);
    const idx = this.activeOrder.indexOf(item);
    if (idx !== -1) {
      this.activeOrder.splice(idx, 1);
    }
    this.freeList.push(item);
  }

  releaseAll(onRelease?: (item: T) => void): void {
    while (this.activeOrder.length > 0) {
      const item = this.activeOrder.pop()!;
      this.activeSet.delete(item);
      if (onRelease) onRelease(item);
      this.freeList.push(item);
    }
  }

  forEachActive(callback: (item: T) => void): void {
    // Iterate backwards so callbacks can safely release expired items in-place.
    for (let i = this.activeOrder.length - 1; i >= 0; i--) {
      callback(this.activeOrder[i]);
    }
  }

  getAll(): readonly T[] {
    return this.items;
  }
}
