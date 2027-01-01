cmake_minimum_required(VERSION 3.20)
project(BeamRT LANGUAGES C CXX)

# BeamRT.addon64 and its tests. MSVC, 64 bit: ReShade add-ons need its ABI. Configurations: Debug and RelWithDebInfo.
# tools/build.ps1 fetches deps/ (MinHook, the NGX headers, the DirectX shader compiler), all pinned.
set(CMAKE_CONFIGURATION_TYPES "Debug;RelWithDebInfo" CACHE STRING "" FORCE)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
set(BRT_DEPS "${CMAKE_CURRENT_SOURCE_DIR}/deps" CACHE PATH "minhook/, Streamline/, dxc/, headers/")
set(DXC "${BRT_DEPS}/dxc/bin/x64/dxc.exe" CACHE FILEPATH "DirectX shader compiler 1.8")
file(STRINGS VERSION BRT_VERSION LIMIT_COUNT 1)
set(BRT_DEFINES "" CACHE STRING "Extra NAME=value for the shaders and the C++ next to them")
find_package(Python3 REQUIRED COMPONENTS Interpreter)
set(THIRD "${CMAKE_CURRENT_SOURCE_DIR}/../native/framewarp/third_party")

file(GLOB SHADERS CONFIGURE_DEPENDS src/rt/shaders/*.hlsl src/rt/shaders/*.hlsli src/rt/shaders/list.txt src/rt/frame_constants.h)
set(GEN "${CMAKE_BINARY_DIR}/gen")
file(MAKE_DIRECTORY ${GEN})
add_custom_command(OUTPUT ${GEN}/shaders_generated.h
    COMMAND ${Python3_EXECUTABLE} ${CMAKE_CURRENT_SOURCE_DIR}/tools/compile_shaders.py ${DXC} ${GEN}/shaders_generated.h ${BRT_DEFINES}
    DEPENDS ${SHADERS} tools/compile_shaders.py VERBATIM)
add_custom_command(OUTPUT ${GEN}/scene_generated.h
    COMMAND ${DXC} -nologo -T cs_6_0 -E main -HV 2021 -O3 ${CMAKE_CURRENT_SOURCE_DIR}/tools/selftest/scene.hlsl -Fh ${GEN}/scene_generated.h -Vn kScene
    DEPENDS tools/selftest/scene.hlsl VERBATIM)
add_custom_command(OUTPUT ${GEN}/blur_generated.h
    COMMAND ${DXC} -nologo -T cs_6_0 -E blur -HV 2021 -O3 ${CMAKE_CURRENT_SOURCE_DIR}/tools/selftest/scene.hlsl -Fh ${GEN}/blur_generated.h -Vn kBlur
    DEPENDS tools/selftest/scene.hlsl VERBATIM)
add_custom_target(shaders DEPENDS ${GEN}/shaders_generated.h ${GEN}/scene_generated.h ${GEN}/blur_generated.h)

add_library(minhook STATIC ${BRT_DEPS}/minhook/src/buffer.c ${BRT_DEPS}/minhook/src/hook.c ${BRT_DEPS}/minhook/src/trampoline.c ${BRT_DEPS}/minhook/src/hde/hde64.c)
target_include_directories(minhook PUBLIC ${BRT_DEPS}/minhook/include)

add_library(options INTERFACE)
target_compile_definitions(options INTERFACE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN _CRT_SECURE_NO_WARNINGS BRT_VERSION="${BRT_VERSION}")
target_compile_options(options INTERFACE /W4 /WX /permissive- /utf-8 /EHsc /external:W0 /wd4324)

add_library(rt STATIC src/rt/renderer.cpp)
add_dependencies(rt shaders)
target_include_directories(rt SYSTEM PUBLIC ${GEN})
target_link_libraries(rt PUBLIC options)
target_compile_definitions(rt PUBLIC ${BRT_DEFINES})

add_library(frame STATIC src/addon/ngx.cpp src/addon/frame.cpp src/addon/link.cpp src/addon/buffers.cpp)
target_include_directories(frame SYSTEM PUBLIC ${BRT_DEPS}/Streamline/external/ngx-sdk/include)
target_link_libraries(frame PUBLIC rt minhook ws2_32 shell32 ole32)

add_library(BeamRT SHARED src/addon/main.cpp overlay/overlay.cpp)
target_include_directories(BeamRT SYSTEM PRIVATE ${THIRD}/reshade/include ${THIRD}/imgui)
target_link_libraries(BeamRT PRIVATE frame)
set_target_properties(BeamRT PROPERTIES PREFIX "" SUFFIX ".addon64")
target_link_options(BeamRT PRIVATE $<$<CONFIG:RelWithDebInfo>:/OPT:REF /OPT:ICF>)

add_executable(core_tests tests/core_tests.cpp)
target_link_libraries(core_tests PRIVATE options)
add_executable(beamrt_selftest tools/selftest/selftest.cpp)
target_link_libraries(beamrt_selftest PRIVATE rt d3d12 dxgi)
add_library(fake_nvngx SHARED tools/selftest/fake_nvngx.cpp)
target_include_directories(fake_nvngx SYSTEM PRIVATE ${BRT_DEPS}/Streamline/external/ngx-sdk/include)
target_link_libraries(fake_nvngx PRIVATE options)
set_target_properties(fake_nvngx PROPERTIES OUTPUT_NAME "_nvngx")
target_compile_options(fake_nvngx PRIVATE /Gy)   # the linker only makes room in front of functions of their own section; Debug has none by itself
target_link_options(fake_nvngx PRIVATE /INCREMENTAL:NO /FUNCTIONPADMIN:16 /OPT:NOICF)   # room in front of each function for the test's short jump
add_executable(beamrt_hooktest tools/selftest/hooktest.cpp)
target_link_libraries(beamrt_hooktest PRIVATE frame d3d12 dxgi)
add_dependencies(beamrt_hooktest fake_nvngx)
