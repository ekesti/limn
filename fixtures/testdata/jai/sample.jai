// Jai sample with nested comments and #string heredoc
/* outer /* nested */ comment */
#import "Basic";

Vec2 :: struct {
    x: float32;
    y: float32 = ---;
}

add :: (a: Vec2, b: Vec2) -> Vec2 {
    res: Vec2;
    res.x = a.x + b.x;
    res.y = a.y + b.y;
    return res;
}

main :: () {
    bits := 0h3f800000;
    msg := #string DONE
Hello from Jai!
DONE;
    for 0..3 {
        print("%: %\n", it, msg);
    }
}
