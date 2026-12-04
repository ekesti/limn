//// Module doc comment
import gleam/list

pub opaque type Token {
  Token(raw: String, line: Int)
}

@external(erlang, "io", "format")
pub fn format_raw(msg: String) -> Nil

pub fn summarize(items: List(Int)) -> Result(Int, String) {
  let assert Ok(first) = list.first(items)
  case first {
    0x00 | 0b0000 -> Error("empty\ninput")
    n -> Ok(n + 1_000)
  }
}
