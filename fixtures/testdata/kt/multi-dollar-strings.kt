val price = 9.99
val json = $$"""
{"name": "$$name", "total": "$9.99", "calc": "$${price + 1}"}
"""
val line = $$"literal $x and interpolated $$price"
val triple = $$$"""$$not_interp"""
