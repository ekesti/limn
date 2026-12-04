my $s = "hello";
$s =~ s(e)(a)gr;
$s =~ s[l][L]g;
$s =~ s<o><0>g;
$s =~ s@a@A@g;
my $ok = $s =~ m(A+)i && $s =~ m[L+] && $s =~ m@0@;
my $v = $obj->m(1, 2);
