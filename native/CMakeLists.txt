cmake_minimum_required(VERSION 3.20)
project(BNGPerfSuiteNative LANGUAGES C CXX)

# BNGPerfSuite.addon64, BNGFrameWarp.addon64 and BNGFrameWarp_input.exe. MSVC only: ReShade add-ons need its ABI.
# deps/ is filled by CI: nvapi, and framewarp/deps with MinHook and the NGX headers.
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
set(NVAPI_DIR "${CMAKE_CURRENT_SOURCE_DIR}/deps/nvapi" CACHE PATH "NVIDIA/nvapi checkout")
set(PFS_VERSION "dev" CACHE STRING "Version shown in the menu")

add_library(BNGPerfSuite SHARED suite/main.cpp)
target_include_directories(BNGPerfSuite PRIVATE framewarp/third_party/reshade/include framewarp/third_party/imgui "${NVAPI_DIR}")
target_compile_definitions(BNGPerfSuite PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN PFS_VERSION="${PFS_VERSION}")
target_compile_options(BNGPerfSuite PRIVATE /W4 /WX /permissive- /utf-8 /external:W0 /external:I "${NVAPI_DIR}" /external:I "${CMAKE_CURRENT_SOURCE_DIR}/framewarp/third_party")
target_link_libraries(BNGPerfSuite PRIVATE "${NVAPI_DIR}/amd64/nvapi64.lib" dxgi shell32 ole32)
set_target_properties(BNGPerfSuite PROPERTIES PREFIX "" SUFFIX ".addon64")

add_subdirectory(framewarp)

add_executable(native_tests tests/native_tests.cpp)
