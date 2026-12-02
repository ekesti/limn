(* OCaml (* nested *) comment *)
type 'a box = { value : 'a }
let hi (x : int) = match Some x with
  | Some n -> ('a', `Ok, n + 1)
  | None -> ('z', `Err, 0)
