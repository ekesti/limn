% Erlang sample
-module(demo).
-export([hi/1]).
-define(TAG, 'ok-tag').
hi(Name) when is_list(Name) ->
  {?TAG, "hi", $A, #state{}}.
