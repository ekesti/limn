// CUE schema and configuration sample
package deploy

import (
	"strings"
	"net"
)

#Port: uint16 & >=1 & <=65535
#SemVer: string & =~"^v?[0-9]+\\.[0-9]+\\.[0-9]+$"
_#InternalTag: string & !~"^test-"

#Service: {
	name!:    string & != ""
	image:    string | *"ghcr.io/example/app:latest"
	port:     #Port | *8080
	replicas: int & >=1 & <=32 | *2
	memory:   number & >=64Mi & <=3.5G | *512Mi
	disk:     int & >=1K | *10Gi
	enabled?: bool
	rawKey:   bytes | *'abc\x00\n'
	pattern:  #"^https://\#(name)\.example\.com/(\w+)$"#
	rawTwo:   ##"prefix \##"## \##(name) suffix"## // trailing comment
	notes: """
		Deploying \(name) on port \(port)
		with \(replicas) replicas
		"""
	...
}

_env: string @tag(env)
_defaults: {
	timeout: 30
	retries: 3
	invalid: _|_
}

let baseName = "api"

services: {
	for idx, role in ["frontend", "worker"] {
		"\(baseName)-\(role)": #Service & {
			name:     "\(baseName)-\(role)" @json(service_name)
			port:     8000 + idx
			enabled:  true
			metadata: null
			if role == "worker" {
				replicas: 4
				memory:   2Mi * 256
			}
		}
	}
}
