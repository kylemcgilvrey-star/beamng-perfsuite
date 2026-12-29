# BeamRT on one page

**Found on the target PC** (from this repository's own measurements: RTX 5070 12 GB, driver 621.47, 2560x1440, BeamNG 0.41 on D3D12):

| In Bin64 | Role | What BeamRT does with it |
|---|---|---|
| `dxgi.dll` | ReShade 6.9.1, add-on build | Loads through it. No DLL slot taken |
| `version.dll`, `BeamNGNative.dll`, `nvngx.dll_BeamNGBridge.dll` | Zip's DLSS 5 mod | Left alone |
| `nvngx_dlss.dll`, `nvngx_dlssnr.dll`, `BeamNGNative\streamline\sl.*`, `nvngx_dlssg.dll` | Upscaler, neural pass, frame generation | Files left alone. The upscaler is asked for the model picked in the F3 menu when it is created |
| `BNGFrameWarp.addon64`, `BNGPerfSuite.addon64` | FrameWarp and the suite | Stay after BeamRT |

This session could not reach that PC. Setup and the add-on detect everything again, with versions, and write it to the log.

**Where it hooks.** One place: NGX's `D3D12_CreateFeature` and `D3D12_EvaluateFeature` in `_nvngx.dll`. When the game asks its upscaler for a frame, everything BeamRT needs is on that call: linear HDR colour, depth, motion vectors, jitter. BeamRT records its work into the same command list, hands the upscaler its own colour texture, and restores the game's pointer afterwards. `Present`, Streamline and the swap chain are never hooked.

```
game: G-buffer, direct light, shadow maps          (render resolution, jittered)
  BeamRT, on the upscaler's own call:
   1 linear depth, depth normals, material estimate, albedo and specular albedo (EnvBRDFApprox2)
   2 screen mesh -> BLAS; world and car surface cache -> BLAS; TLAS      every frame
   3 DXR 1.1: shadows, reflections (clear coat / base), 2-bounce GI
   4 DLSS Ray Reconstruction at 1:1, the only denoiser
   5 composite: game light x shadow change + reflections + GI
DLSS 5 upscaler (yours) -> HUD -> frame generation, if on -> FrameWarp, last
```

**The honest limit.** BeamNG's meshes and materials are not available to an outside program. BeamRT builds its own geometry: an exact mesh of what is on screen, plus a cache of surfaces it has seen before (262,144 for the world, 8,192 for each of 8 cars, moving with the car). Rays do leave the screen and hit what is behind the camera, if it has been seen. What was never seen is unknown and falls back to the sky. This is hardware ray tracing with multi-bounce GI, **not** a path tracer of the engine's scene.

**Nothing is assumed about conventions.** Reversed depth, motion vector signs, camera delay and the sun's direction are measured from the picture while driving. Each stays off or at DLSS's own convention until confirmed.

**Fails open.** Any error, a missing `nvngx_dlssd.dll`, no camera data, a BeamMP server that doesn't hand out the mod, or safe mode: the upscaler gets the game's own picture and the overlay shows one line saying why. If the game dies in the first seconds of ray tracing, the next start is in safe mode.

**Files.** `src/rt` renderer and shaders, `src/addon` NGX hook and frame logic, `overlay` ImGui window, `mod` the Lua mod that sends camera, sun, cars and lamps over localhost, `installer`, `tools/selftest`, `tests`.
