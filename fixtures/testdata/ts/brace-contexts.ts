class Box<T extends { default?: boolean }> extends Base<T> implements I1<T>, I2 {
  static {
    const x = 1;
    delete(x);
  }
  private delete(id: string) {
    delete(id);
    return { default /* c */ : 2, ...this.meta };
  }
  public readonly default: number = 0;
}

function f(x: number): { a: number; void?: boolean } {
  switch (x) {
    case 1: {
      const y = 2;
      delete(y);
      break;
    }
    default:
      return { a: 1, delete(id: string) { delete(id); } };
  }
  try {
    const g = () => { delete(x); };
    const v = x as { default: number };
    return { a: 0 };
  } catch {
    delete(x);
    return { a: 0 };
  }
}

const r1 = from /* c */ / 2;
const r2 = type /* c */ = 1;
const r3 = async /* c */ () => { delete(r1); };
