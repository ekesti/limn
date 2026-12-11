// Jsonnet service configuration
# Shell-style comment
/* Block comment */
local utils = import 'utils.libsonnet';
local rawBanner = importstr 'banner.txt';

local BaseService(name, replicas=2) = {
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  hidden:: true,
  metadata: {
    name: name,
    labels+: {
      app: name,
    },
  },
  spec: {
    replicas: replicas,
    enabled: true,
    fallback: null,
  },
};

local greet = function(who)
  assert std.isString(who) : 'expected string';
  if who == '' then error 'empty name' else 'hello, ' + who;

BaseService('api', 3) + {
  visible::: greet('world'),
  verbatim: @'escaped ''quote'' and \n literal',
  script: |||
    #!/bin/sh
    echo "running service"
  |||,
  ports: [8080 + i for i in std.range(0, 2)],
  superName: super.metadata.name,
  selfRef: self.spec.replicas >= 1 && self.spec.enabled != false,
}
