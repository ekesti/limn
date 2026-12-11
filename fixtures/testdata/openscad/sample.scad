// Parametric mounting bracket in OpenSCAD
include <MCAD/boxes.scad>
use <utils/chamfer.scad>

/* Global tessellation settings */
$fn = $preview ? 24 : 64;
$fa = 5;
$fs = 0.5;

wall = 4.0;
bolt_r = 2.6;
show_guides = true;
label = "M5 \"Bracket\"\n";

function hole_ring(count, radius) = [
    for (i = [0 : count - 1])
        let (a = i * 360 / count)
        [cos(a) * radius, sin(a) * radius]
];

module flange(outer_r = 20, thickness = wall) {
    assert(outer_r > bolt_r, "outer_r must exceed bolt_r");
    echo("Circumference:", 2 * PI * outer_r);
    difference() {
        cylinder(h = thickness, r = outer_r, center = false);
        for (pt = hole_ring(4, outer_r - 5)) {
            translate([pt[0], pt[1], -0.5])
                cylinder(h = thickness + 1, r = bolt_r);
        }
    }
    if ($children > 0) {
        translate([0, 0, thickness]) children();
    }
}

flange(22) {
    if (show_guides != undef) {
        #cube([6, 6, 8], center = true);
    }
}
