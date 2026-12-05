type Result<T> = T extends string ? { lang: string; out: T } : never;
type Alias = Foo<Bar>
let flag = true;

interface X {
  a: Foo
  readonly b: Bar<Baz>
  run?(x: Arg): Result<string>
}

export class Highlighter {
  readonly item: Foo<Bar>
  #reg = all();
  format(title: string, code: string, total = 1_000_000n): Result<string> {
    const v = cond ? x as Foo : bar;
    return { lang: title, out: code };
  }
}
