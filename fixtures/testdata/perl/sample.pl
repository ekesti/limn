=pod
Perl POD doc
=cut
use strict;
my $line = "hello 42";
if ($line =~ /\d+/i) { print $line, $_; }
