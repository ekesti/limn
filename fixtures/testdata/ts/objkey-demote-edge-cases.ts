class C {
  static [Symbol.iterator]() {}
  private [k] = 1;
  protected [k] = 2;
  public [k] = 3;
  readonly [k]: number;
  override [k]() {}
  accessor [k] = 4;
  private /* c */ field = 1;
}
namespace N {
  export /* c */ const a = 1;
  export
  function run() {
    void(0);
  }
}
type /* c */ Alias = number;
const r = type / 2;
const x = async /* c */ () => 1;
const d = async / 2;
function cast() {
  return { a: 1 } as (string | number);
}
