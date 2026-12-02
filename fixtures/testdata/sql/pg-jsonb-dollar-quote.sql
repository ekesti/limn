SELECT data #>> '{a,b}', data #> '{c}', $tag$hi 'quoted'$tag$ FROM t;
