# Escaped quotes outside strings must not open strings
echo \'not-a-string\' \"also-not-a-string\" \$HOME
echo \\'real-string' \\"real-double"
echo 'still-normal' "$HOME"
