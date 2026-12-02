#= Julia #= nested =# comment =#
module Demo
@inline function norm(A::Matrix{Float64})
  return A' * A, 'x', :ok, 3.14
end
end
