(**
  Doc comment with (* nested comment *) inside.
**)
module StringEdgeCases

let ``my special func`` (x: 'a) =
    let emptyTriple = """"""
    let esc = '\U0001F47D'
    let verb = @"line ""quoted"" \path"
    let interp = $"""value={x} and {{literal}}"""
    (emptyTriple, esc, verb, interp)
