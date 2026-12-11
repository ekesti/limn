# Puppet manifest for web service
/* Configures nginx and application unit */
class profile::web (
  String[1] $server_name = 'app.example.com',
  Integer[1, 65535] $port = 8080,
  Boolean $enable_tls = true,
  Optional[String] $cert_path = undef,
  Array[String] $upstreams = ['127.0.0.1:9000'],
) {
  $config_dir = '/etc/nginx/conf.d'
  $full_url = "https://${server_name}:${port}/health"

  package { 'nginx':
    ensure => 'installed',
  }

  file { "${config_dir}/app.conf":
    ensure  => 'file',
    owner   => 'root',
    mode    => '0644',
    content => "upstream app { server ${upstreams[0]}; }\n",
    require => Package['nginx'],
    notify  => Service['nginx'],
  }

  if $enable_tls and $cert_path != undef {
    notice("TLS enabled for $server_name using ${cert_path}")
  } elsif !$enable_tls {
    warning('TLS disabled')
  } else {
    fail('Missing certificate path')
  }

  case $facts['os']['family'] {
    'Debian', 'RedHat': {
      service { 'nginx':
        ensure => 'running',
        enable => true,
      }
    }
    default: {
      notify { 'unsupported-os': }
    }
  }

  Package['nginx'] -> File["${config_dir}/app.conf"] ~> Service['nginx']
}
