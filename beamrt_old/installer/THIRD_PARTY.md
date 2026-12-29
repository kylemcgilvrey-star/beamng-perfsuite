# Third-party software

- **MinHook** (Tsuda Kageyu), BSD 2-Clause, compiled into `BeamRT.addon64`. https://github.com/TsudaKageyu/minhook
  Hacker Disassembler Engine 32/64 C (Vyacheslav Patkov), BSD 2-Clause, part of MinHook.
- **ReShade add-on headers** (Patrick Mours), BSD 3-Clause. https://github.com/crosire/reshade
- **Dear ImGui headers** (Omar Cornut), MIT. ReShade provides the implementation. https://github.com/ocornut/imgui
- **NVIDIA NGX SDK headers**, used at build time under NVIDIA's RTX SDKs license. No NVIDIA binary is included: Ray Reconstruction is loaded from this PC.
- **ReShade 6.9.1** itself is not included. Setup downloads it from reshade.me when the game has no ReShade yet.

## MinHook

Copyright (C) 2009-2017 Tsuda Kageyu. All rights reserved.
Hacker Disassembler Engine: Copyright (c) 2008-2009, Vyacheslav Patkov. All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
