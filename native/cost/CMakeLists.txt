cmake_minimum_required(VERSION 3.20)
project(Cost LANGUAGES CXX)
# A stand-in for the game that only records draws, to time what ReShade and the add-ons add to them. See tools/test_speed.ps1.
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded")
add_executable(cost cost.cpp)
target_compile_definitions(cost PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN)
target_link_libraries(cost PRIVATE d3d12 dxgi d3dcompiler user32)
