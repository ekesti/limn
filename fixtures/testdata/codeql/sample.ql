/**
 * @name Untrusted command execution
 * @kind path-problem
 * @id py/command-injection
 */
import python
import semmle.python.dataflow.new.TaintTracking

// Detect tainted strings flowing into shell commands
pragma[inline]
private predicate isDangerousSink(DataFlow::Node sink) {
  exists(CallNode call |
    call.getFunction().toString() = "subprocess.run" and
    sink.asExpr() = call.getArg(0)
  )
}

class RawNode extends @expr {
  string toString() { result = "expr" }
}

class CommandFlow extends DataFlow::ConfigSig {
  predicate isSource(DataFlow::Node source) {
    source instanceof RemoteFlowSource
  }

  predicate isSink(DataFlow::Node sink) {
    isDangerousSink(sink)
  }
}

from CommandFlow::PathNode source, CommandFlow::PathNode sink, int depth, boolean ok
where
  CommandFlow::flowPath(source, sink) and
  depth >= 1 and
  ok = true
select sink.getNode(), source, sink, "Shell command depends on $@.", source.getNode(), "user input"
