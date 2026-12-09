#deprecated("Use Bar2 instead")
pub(all) enum Bar {
  Ctor1
  Ctor2
}

#derive(Show, Eq)
#alias(old_name, deprecated)
pub fn new_name() -> Int32 {
  42
}

#custom.attribute(key="value", flag=true)
#inline
fn helper(x : Int) -> Int {
  x + 1
}

///|
/// Package-qualified access.
fn use_packages() -> Unit {
  let buf = @buffer.Buffer()
  let parsed = @string.parse_int("42")
  let items = @moonbitlang/core/array.Array::new()
  @test.assert_eq(parsed, 42)
}
