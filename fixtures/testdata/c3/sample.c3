module demo::calc;

import std::io;

// Line comment
/* Nested /* block */ comment */
<*
  Doc comment describing Vec2.
  @param x "horizontal coordinate"
*>
struct Vec2 {
	double x;
	double y;
}

fault MathError {
	DIV_ZERO
}

def Scalar = double;

macro @double_val(#x) {
	return #x * 2;
}

fn Scalar! safe_div(Scalar a, Scalar b) @inline {
	$if $defined(DEBUG):
		$echo("debug build");
	$endif
	if (b == 0.0) return MathError.DIV_ZERO?;
	return a / b;
}

fn void main() {
	var raw = `raw ``backtick`` string`;
	var bytes = x"dead beef";
	var b64 = b64"SGVsbG8=";
	String msg = "sum\n";
	char ch = '\n';
	usz n = 42usz;
	$if $sizeof(Vec2) == 16:
		io::printfn("%s %d", msg, @double_val(n));
	$else
		$assert(false);
	$endif
	var ok = safe_div(10.0, 2.0) ?? 0.0;
	io::printfn("%f %s %s %s %c", ok, raw, bytes, b64, ch);
}
