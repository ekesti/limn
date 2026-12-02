# build
cmake_minimum_required(VERSION 3.20)
project(limn)
set(SRC "main.c")
target_link_libraries(app PRIVATE ${SRC})
