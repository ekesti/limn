package demo;

// Haxe geometry example
/* Multi-line comment */

typedef Point2D = {
	var x: Float;
	var y: Float;
}

enum Color {
	Rgb(r: Int, g: Int, b: Int);
	Named(name: String);
}

@:keep
class Greeter {
	final prefix: String;

	public function new(prefix: String) {
		this.prefix = prefix;
	}

	@:inline
	public function format(name: String, count: Int): String {
		#if debug
		var mode = "debug\n";
		#elseif release
		var mode = "release";
		#else
		var mode = "default";
		#end
		var re = ~/^[A-Za-z]+$/i;
		var valid: Bool = re.match(name);
		return '${prefix} $name ($mode, $$100, ok=${valid}, n=${count + 1})';
	}

	static public function main(): Void {
		var g = new Greeter("Hello");
		trace(g.format("Haxe", 3), true, null);
	}
}
