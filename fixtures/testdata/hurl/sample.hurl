# Authenticate and create a widget
POST https://api.example.com/v1/widgets
Authorization: Bearer {{api_token}}
Content-Type: application/json
[Query]
dry_run: false
limit: 10
[Options]
retry: 3
delay: 500ms
```json
{
  "name": "sprocket",
  "count": 42,
  "active": true
}
```

HTTP/2 201
Content-Type: application/json
[Captures]
widget_id: jsonpath "$.id"
etag: header "ETag"
[Asserts]
status == 201
header "Content-Type" contains "application/json"
jsonpath "$.name" == "sprocket"
jsonpath "$.count" >= 1
jsonpath "$.active" isBoolean
jsonpath "$.tags" isList
duration < 500
not jsonpath "$.error" exists

GET https://api.example.com/v1/widgets/{{widget_id}}
If-None-Match: {{etag}}

HTTP/1.1 200
[Asserts]
body isString
sha256 bytes != ""
