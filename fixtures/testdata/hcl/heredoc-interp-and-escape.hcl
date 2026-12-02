locals {
  s = "literal $${x} and ${var.y}"
  h = <<-EOF
    echo $${lit} ${var.name}
  EOF
}
