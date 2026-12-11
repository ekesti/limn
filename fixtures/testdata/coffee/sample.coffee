###
CoffeeScript 2 sample:
block comments, strings, heregex, classes, comprehensions.
###

# Configuration constants
DEFAULT_LIMIT = 50
ENABLED = yes
DEBUG = off
EMPTY = null

VERSION_RE = ///
  ^v(\d+)\.(\d+)\.(\d+)   # major.minor.patch
  (?:-([a-z0-9.]+))?      # optional prerelease
  $
///i

class ItemStore extends EventTarget
  constructor: (@name, @items = []) ->
    super()

  find: (pattern) ->
    re = /^[a-z0-9_-]+$/i
    return [] unless pattern? and re.test pattern
    item for item in @items when item.title.includes pattern

  summary: =>
    count = @items.length
    ratio = count / 2 + .5
    """
    Store: #{@name}
    Count: #{count} (ratio: #{ratio})
    """

  rawNote: ->
    '''
    Single-quoted heredoc: #{not_interpolated}
    '''

run = (store) ->
  label = if ENABLED and not DEBUG then "live" else 'test'
  switch label
    when "live" then console.log store.summary()
    else console.warn "disabled"

  for own key, val of { a: 1, b: true, c: undefined, d: Infinity }
    console.log key, val unless val is NaN

ItemStore::clear = -> @items = []
