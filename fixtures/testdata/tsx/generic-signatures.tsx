interface Fn {
  <T>(value: T): T;
  name: string;
}
type Callable = {
  <T>(x: T): T;
  fn: <T>(x: T) => T;
};
type Mapper = <T>(value: T) => T;
const x = 1;
const el = { a: <Foo />, b: <><Bar /></> };
