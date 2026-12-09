import { describe, expect, it } from 'vitest';
import { ObjectPool } from './objectPool';

interface DummyParticle {
  id: number;
  active: boolean;
  life: number;
}

describe('ObjectPool zero-allocation reuse', () => {
  it('pre-allocates fixed capacity and reuses slots without creating new objects', () => {
    let allocations = 0;
    const pool = new ObjectPool<DummyParticle>(4, () => {
      allocations += 1;
      return { id: allocations, active: false, life: 0 };
    });

    expect(allocations).toBe(4);
    expect(pool.activeCount).toBe(0);

    const a = pool.acquire();
    const b = pool.acquire();
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(pool.activeCount).toBe(2);

    a!.active = true;
    b!.active = true;
    pool.release(a!);
    expect(pool.activeCount).toBe(1);

    const c = pool.acquire();
    expect(c).toBe(a); // Exact object identity reused
    expect(allocations).toBe(4); // Zero additional allocations
  });

  it('recycles oldest slot safely when exhausted without growing capacity', () => {
    let allocations = 0;
    const pool = new ObjectPool<DummyParticle>(2, () => {
      allocations += 1;
      return { id: allocations, active: false, life: 0 };
    });

    const first = pool.acquire();
    const second = pool.acquire();
    const third = pool.acquire(); // Exhausted: should recycle oldest (first)

    expect(third).toBe(first);
    expect(second).not.toBe(third);
    expect(allocations).toBe(2);
    expect(pool.activeCount).toBe(2);
  });
});
