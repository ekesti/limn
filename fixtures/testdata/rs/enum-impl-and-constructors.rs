#[derive(Debug, Clone)]
pub enum Error<T> where T: Clone + Send {
    Worker(JoinError, T),
    InvalidPath = 1,
    Named {
        #[serde(default)]
        a: u8,
        b: PathBuf,
        c: T,
    },
}

struct Tuple<T>(#[attr] pub(crate) T, JoinError) where T: Debug;
struct Row<T> where T: Copy {
    pub(in crate::io) value: Foo<T>,
}

impl<T: Display> Display for Error<T>
where
    T: Clone + Fn(U) -> V,
    [u8; N]: Sized,
{
    fn fmt(&self) {
        let e = Error::Worker(err);
        let p = Point(1, 2);
        let q = Point { x: 1, y: 2 };
        let w = MyWrapper::<i32>(42);
        let n = parse::<i32>("42");
        let Error::Worker(x) = e;
        match e {
            Error::Worker(x) => MyMacro!(x),
            Error::InvalidPath => println!("{}", MAX_SIZE),
            Error::Named { a, b } => FFI_CALL(a, b),
        }
        let s = Self(1);
    }
}

impl !Send for MyType<T> {}
