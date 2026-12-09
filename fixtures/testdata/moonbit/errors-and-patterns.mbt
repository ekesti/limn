suberror ParseError {
  InvalidChar(Char)
  UnexpectedEof
}

fn parse(input : String) -> Int raise ParseError {
  for c in input {
    if c == 'x' {
      raise ParseError::InvalidChar(c)
    }
  }
  raise ParseError::UnexpectedEof
}

fn safe_parse(input : String) -> Int {
  try parse(input) catch {
    ParseError::InvalidChar(c) => {
      println("bad char \{c}")
      0
    }
    ParseError::UnexpectedEof => -1
  } noraise {
    value => value
  }
}

test "safe_parse" {
  inspect(safe_parse("12"), content="12")
}

fn ranges(n : Int) -> Unit {
  for i in 0..<n {
    println(i)
  }
  for i in n>..0 {
    println(i)
  }
  for i in 1..<=n {
    println(i)
  }
}

fn pipeline() -> Unit {
  let xs = [1, 2, 3]
  xs |> Array::push(4) |> ignore
  let doubled = double <| 21
  let ys = [..xs, 5]
  let sum = xs..fold(0, fn(acc, x) { acc + x })
  let label = fn(x~ : Int, y? : Int) -> Int { x + y.unwrap_or(0) }
}

async fn fetch(url : String) -> String {
  defer println("done")
  @http.get(url).text()
}
