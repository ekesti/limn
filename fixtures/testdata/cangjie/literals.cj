package demo.literals

// Numbers: four bases, `_` separators, and width suffixes
let dec = 1_000_000
let bin = 0b1010_1010
let oct = 0o755
let hex = 0xDEAD_BEEF
let i8: Int8 = 12i8
let u64 = 18_446_744_073_709_551_615u64
let f32 = 1.5f32
let f16 = 0.25f16
let sci = 6.02e23
let fraction = .5
let hexFloat = 0x1.8p+3

// Runes and bytes
let rune = r'中'
let runeDouble = r"A"
let escapedRune = r'\n'
let unicodeRune = r'\u{4e2d}'
let byte = b'A'
let byteEscape = b'\u{41}'
let bytes = b"\u{0}\u{1}"

// Single-quoted and double-quoted line strings with escapes and ${} interpolation
let plain = "tab\t newline\n quote\" dollar\$"
let singleQuoted = 'Hello, ${name}!'
let unicode = "\u{4e2d}文"
let interpolated = "sum = ${1 + 2}, name = ${name}"

// Multi-line strings (double and single triple quotes)
let block = """
    first ${1 + 2}
    second
    """
let singleBlock = '''
    line ${1 + 2}
    '''

// Raw strings keep quotes and backslashes
let raw = #"raw "quoted" text with \n"#
let rawNested = ##"outer "inner" ## still raw"##
let rawSingle = #'raw 'quoted' \n'#

// JString literals for Java interop
let jstr = J"java \n string"
