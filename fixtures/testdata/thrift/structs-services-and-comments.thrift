# Hash comment
// Slash comment
/* Block comment */
namespace go demo

include "shared.thrift"

typedef i64 Timestamp

exception NotFound {
  1: required string message = 'missing'
}

struct Record {
  1: required uuid id,
  2: optional map<string, list<binary>> tags,
}

service Store {
  oneway void ping()
  Record fetch(1: Timestamp ts) throws (1: NotFound err)
}
