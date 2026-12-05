x: Foo[Bar]
type Alias[T] = Foo[T]

def f(a: pkg.Foo[Bar] | Baz) -> Out:
    pass
