def name = 'Groovy'
def dollarSlashy = $/
  path: C:\dir\file
  escaped: $$ and $/
  expr: ${name.toUpperCase()} $name
/$
def tripleSingle = '''raw 'quotes' and \n escape'''
trait Greeter {
    String greet() { "hi $name" }
}
