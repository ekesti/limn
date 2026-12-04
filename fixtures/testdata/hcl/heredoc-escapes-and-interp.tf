# Indented heredoc with interpolation and escaped directives
resource "aws_s3_bucket" "logs" {
  bucket = "logs-${var.env}"
  policy = <<-EOF
    {
      "env": "${var.env}",
      "literal": "$${not_interp}",
      "template": "%%{if true}"
    }
  EOF
}
