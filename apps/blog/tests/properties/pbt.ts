export interface Rng {
  next(): number;
}

export interface Arbitrary<T> {
  generate(rng: Rng): T;
}

export function createMulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return {
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

export const arb = {
  constant<T>(value: T): Arbitrary<T> {
    return { generate: () => value };
  },
  boolean(): Arbitrary<boolean> {
    return { generate: (rng) => rng.next() < 0.5 };
  },
  integer(min: number, max: number): Arbitrary<number> {
    return {
      generate: (rng) => Math.floor(rng.next() * (max - min + 1)) + min,
    };
  },
  float(min: number, max: number): Arbitrary<number> {
    return {
      generate: (rng) => min + rng.next() * (max - min),
    };
  },
  oneOf<T>(...items: readonly T[]): Arbitrary<T> {
    return {
      generate: (rng) => items[Math.floor(rng.next() * items.length)]!,
    };
  },
  pick<T>(...arbs: readonly Arbitrary<T>[]): Arbitrary<T> {
    return {
      generate: (rng) => arbs[Math.floor(rng.next() * arbs.length)]!.generate(rng),
    };
  },
  string(alphabet: string, minLen = 0, maxLen = 24): Arbitrary<string> {
    const chars = Array.from(alphabet);
    return {
      generate(rng) {
        const len = Math.floor(rng.next() * (maxLen - minLen + 1)) + minLen;
        let out = "";
        for (let i = 0; i < len; i++) {
          out += chars[Math.floor(rng.next() * chars.length)]!;
        }
        return out;
      },
    };
  },
  array<T>(item: Arbitrary<T>, minLen = 0, maxLen = 12): Arbitrary<T[]> {
    return {
      generate(rng) {
        const len = Math.floor(rng.next() * (maxLen - minLen + 1)) + minLen;
        const out: T[] = [];
        for (let i = 0; i < len; i++) out.push(item.generate(rng));
        return out;
      },
    };
  },
  record<T extends Record<string, unknown>>(shape: {
    [K in keyof T]: Arbitrary<T[K]>;
  }): Arbitrary<T> {
    const entries = Object.entries(shape) as [keyof T, Arbitrary<T[keyof T]>][];
    return {
      generate(rng) {
        const out = {} as T;
        for (const [k, a] of entries) out[k] = a.generate(rng);
        return out;
      },
    };
  },
  map<A, B>(source: Arbitrary<A>, fn: (value: A) => B): Arbitrary<B> {
    return { generate: (rng) => fn(source.generate(rng)) };
  },
};

export function forAll<T>(
  arbitrary: Arbitrary<T>,
  predicate: (value: T) => void,
  options: { runs?: number; seed?: number } = {},
) {
  const runs = options.runs ?? 120;
  const seed = options.seed ?? 0x517cc1b7;
  const rng = createMulberry32(seed);
  for (let i = 0; i < runs; i++) {
    const sample = arbitrary.generate(rng);
    try {
      predicate(sample);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Property failed on run ${i + 1}/${runs} (seed=${seed}) with input=${JSON.stringify(sample)}: ${detail}`,
      );
    }
  }
}
