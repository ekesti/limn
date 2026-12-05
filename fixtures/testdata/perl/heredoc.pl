print <<'EOF';
literal $text
EOF
print <<"EOT";
interp $text
EOT
my $a = <<END;
bare $text
END
my $b = <<~INDENT;
    indented $text
    INDENT
my $sql = <<\SQL;
SELECT * FROM users WHERE id = $id;
SQL
my $mask = 1<<BIT;
say $mask;
