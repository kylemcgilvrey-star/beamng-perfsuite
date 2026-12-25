cmake_minimum_required(VERSION 3.20)
project(BNGFrameWarp LANGUAGES C CXX)

# BeamNG Frame Warp (BNGFrameWarp.addon64) and its mouse helper (BNGFrameWarp_input.exe).
# Forked from Reflex2Warp by JeanueOW (MIT), commit 6fc86254bda6ed6ed694a2086c6067dc5973b05c.
# 64-bit Windows, MSVC. The add-on links no D3D import libraries (ReShade may itself be installed as
# d3d12.dll or dxgi.dll); the shader compiler is loaded at run time.

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

# MinHook and the NGX SDK headers are not kept in this repository: build.bat fetches them into deps\.
set(R2W_DEPS ${CMAKE_CURRENT_SOURCE_DIR}/deps CACHE PATH "Folder holding minhook/ and Streamline/ (build.bat fetches both)")
set(MINHOOK_DIR ${R2W_DEPS}/minhook)
set(NGX_INCLUDE ${R2W_DEPS}/Streamline/external/ngx-sdk/include)
set(SL_INCLUDE ${R2W_DEPS}/Streamline/include)  # MIT; only its structs, nothing of Streamline is shipped
if(NOT EXISTS ${MINHOOK_DIR}/include/MinHook.h OR NOT EXISTS ${NGX_INCLUDE}/nvsdk_ngx_defs.h)
    message(FATAL_ERROR "MinHook or the NGX SDK headers are missing from ${R2W_DEPS}. Run build.bat once: it fetches them.")
endif()

add_library(minhook STATIC
    ${MINHOOK_DIR}/src/buffer.c
    ${MINHOOK_DIR}/src/hook.c
    ${MINHOOK_DIR}/src/trampoline.c
    ${MINHOOK_DIR}/src/hde/hde64.c)
target_include_directories(minhook PUBLIC ${MINHOOK_DIR}/include)

add_library(BNGFrameWarp SHARED
    src/main.cpp
    src/camera.cpp
    src/hooks.cpp
    src/ue4_view.cpp
    src/hud_capture.cpp
    src/input_client.cpp
    src/overlay.cpp
    src/settings.cpp
    src/split.cpp
    src/suite_link.cpp
    src/warp.cpp)
set_target_properties(BNGFrameWarp PROPERTIES PREFIX "" SUFFIX ".addon64")
target_include_directories(BNGFrameWarp PRIVATE
    third_party/reshade/include
    third_party/imgui
    ${NGX_INCLUDE}
    ${SL_INCLUDE}
    ${MINHOOK_DIR}/src)  # hde/hde64.h, MinHook's instruction decoder (far hooks in hooks.cpp)
target_compile_definitions(BNGFrameWarp PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN UNICODE _UNICODE)
target_compile_options(BNGFrameWarp PRIVATE /W3 /permissive- /utf-8 /Zc:__cplusplus)
target_link_libraries(BNGFrameWarp PRIVATE minhook mincore ws2_32 shell32 ole32)
if(PFS_VERSION)
    target_compile_definitions(BNGFrameWarp PRIVATE PFS_VERSION="${PFS_VERSION}")
endif()

add_executable(BNGFrameWarp_input WIN32 input_helper/main.cpp)
target_compile_definitions(BNGFrameWarp_input PRIVATE UNICODE _UNICODE)
target_compile_options(BNGFrameWarp_input PRIVATE /W3 /permissive- /utf-8)

# Developer checks stay out of the game directory, even with a custom output path.
add_executable(check_shaders EXCLUDE_FROM_ALL tools/check_shaders.cpp)
add_executable(check_frame_generation EXCLUDE_FROM_ALL tools/check_frame_generation.cpp)
add_executable(check_composite EXCLUDE_FROM_ALL tools/check_composite.cpp
    src/camera.cpp src/hooks.cpp src/ue4_view.cpp src/input_client.cpp src/overlay.cpp src/settings.cpp src/split.cpp src/suite_link.cpp)
target_include_directories(check_composite PRIVATE third_party/reshade/include third_party/imgui ${NGX_INCLUDE} ${SL_INCLUDE} ${MINHOOK_DIR}/src)
target_compile_definitions(check_composite PRIVATE R2W_UPSTREAM_DEFAULTS NOMINMAX WIN32_LEAN_AND_MEAN UNICODE _UNICODE)
target_compile_options(check_composite PRIVATE /W3 /permissive- /utf-8 /Zc:__cplusplus)
target_link_libraries(check_composite PRIVATE minhook d3d12 mincore ws2_32 shell32 ole32)
add_executable(check_split EXCLUDE_FROM_ALL tools/check_split.cpp src/split.cpp)
target_include_directories(check_split PRIVATE ${SL_INCLUDE})
target_compile_definitions(check_split PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN UNICODE _UNICODE)
target_compile_options(check_split PRIVATE /W3 /permissive- /utf-8 /Zc:__cplusplus)
target_link_libraries(check_split PRIVATE d3d12 dxgi)
set_target_properties(check_shaders check_frame_generation check_composite check_split PROPERTIES RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/check")
add_custom_target(check
    COMMAND check_frame_generation
    COMMAND check_shaders
    COMMAND check_composite
    COMMAND check_split
    DEPENDS check_frame_generation check_shaders check_composite check_split
    VERBATIM)
