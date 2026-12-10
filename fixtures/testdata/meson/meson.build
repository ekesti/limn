# Build definition for a Vala + C GTK application
project('demo', 'vala', 'c',
  version : '0.1.0',
  meson_version : '>= 1.2.0',
  default_options : ['warning_level=2'],
)

gtk_dep = dependency('gtk4', version : '>= 4.10')
gio_dep = dependency('gio-2.0')
deps = [gtk_dep, gio_dep]

sources = files(
  'src/main.vala',
  'src/window.vala',
)

if host_machine.system() == 'linux' and not get_option('minimal')
  add_project_arguments('-D', 'USE_GTK4', language : 'vala')
elif host_machine.system() == 'windows'
  message('building on windows')
else
  warning('unsupported platform')
endif

targets = ['app', 'cli']
foreach name : targets
  if name == 'cli'
    continue
  endif
  msg = f'building @name@ for @version@'
  multi = f'''
  target: @name@
  it's raw
  '''
  message(msg)
endforeach

flags = 0x10 + 0o755 + 0b1010
enabled = get_option('docs') ? true : false
escaped = 'it\'s a line\nwith \u0041 escape'
raw_doc = '''
verbatim \n block
'''

executable('demo',
  sources,
  dependencies : deps,
  install : true,
)

subdir('tests')
