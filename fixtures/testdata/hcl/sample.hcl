# infra
resource "aws_s3_bucket" "b" { bucket = "limn-${var.env}" count = 1 }
