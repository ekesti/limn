=begin pod
Raku POD documentation block
=end pod

# Line comment
class Greeter {
    has Str $.name is required;
    has Int $!count = 0;

    method greet(Str $prefix = 'Hello') {
        $!count++;
        say "$prefix, $.name! (#{$!count})";
    }
}

my @items = 1, 2, 3;
my %meta = ok => True, empty => Nil;
my $g = Greeter.new(name => 'Raku');
$g.greet;
