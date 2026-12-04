const obj = {
  async [k]() {},
  get [k]() {},
  set [k](v) {},
  void: 1,
  delete(id) {},
};
class C {
  static [Symbol.iterator]() {}
  get [k]() {}
  delete(id) {}
  static /* c */ x = 1;
  async /* c */ run() {}
  get /* c */ value() { return 1; }
}
function f(ok) {
  if (ok) run();
  else
    stop();
  try /* ok */ {
    do
      step();
    while (ok);
  } finally
  {
    void(0);
  }
}
const r = from / 2;
const d = async / 2;
