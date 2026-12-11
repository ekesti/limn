# Task runner in Crystal
require "json"

alias TaskId = Int64

module Runner
  enum Status
    Pending
    Done
  end

  macro define_getter(name)
    def {{ name }}
      @{{ name }}
    end
  end

  class Task
    @@count : Int32 = 0
    @id : TaskId
    @title : String
    @status : Status

    def initialize(@id : TaskId, @title : String)
      @status = Status::Pending
      @@count += 1
    end

    def summary(prefix : String = "Task") : String
      tags = %w(core fast)
      raw = %q(no #{interp})
      ch = '\n'
      sym = :ready
      if @status.is_a?(Status) && !@title.nil?
        "#{prefix} ##{@id}: #{@title} (#{tags.size}, #{sym}, #{raw}, #{ch})"
      else
        "unknown"
      end
    end
  end
end

task = Runner::Task.new(1_i64, "Build")
puts task.summary(prefix: "Job")
