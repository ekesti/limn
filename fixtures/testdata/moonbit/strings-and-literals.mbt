// Numbers: four bases, `_` separators, and width suffixes
let dec = 1_000_000
let bin = 0b1010_1010
let oct = 0o755
let hex = 0xDEAD_BEEF
let unsigned : UInt32 = 4_294_967_295U
let large : Int64 = 9_223_372_036_854_775_807L
let huge : UInt64 = 18_446_744_073_709_551_615UL
let big = 1234N
let pi = 3.14159
let exp = 6.02e23
let single = 1.5F

// Chars and bytes
let ch = 'A'
let cjk = '兔'
let unicode = '\u{30}'
let short = '\u0030'
let byte = b'a'
let byte_escape = b'\xff'
let byte_octal = b'\o101'
let bytes = b"abcd"
let bytes_interp = b"value=\{dec}"

// Strings with escapes and `\{}` interpolation
let plain = "tab\t newline\n quote\" backslash\\"
let unicode_str = "\u5154\u{1F600}"
let interpolated = "sum = \{1 + 2}, name = \{name}"

// Raw and interpolated multi-line strings
let raw =
  #| Hello
  #| MoonBit\n
  #| \{not_interpolated}
let interp =
  $| Hello
  $| MoonBit\n
  $| \{interpolated}

// Regex literals keep single backslashes
let ident = re"[A-Za-z_][A-Za-z0-9_]*"
let byte_re = reb"\d+"
