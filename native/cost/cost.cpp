// Records a frame the way BeamNG does, many draws on several threads, and prints how long the recording took. The lists are never
// executed: on a graphics card that part is the same with and without add-ons, and a software renderer would drown out the rest.
// Named BeamNG.drive.x64.exe in a made-up game folder, ReShade (dxgi.dll) and the add-ons load into it as into the game.
#include <windows.h>
#include <d3d12.h>
#include <d3dcompiler.h>
#include <dxgi1_6.h>
#include <wrl/client.h>
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <thread>
#include <vector>

using Microsoft::WRL::ComPtr;
#define HR(x) do { const HRESULT h_ = (x); if (FAILED(h_)) { std::printf("FAILED %s: 0x%08lx\n", #x, static_cast<unsigned long>(h_)); std::exit(2); } } while (0)

static constexpr UINT W = 1280, H = 720, kThreads = 3, kDraws = 2000, kPipelines = 64, kBatch = 40;
static double now() { static const LONGLONG f = [] { LARGE_INTEGER l; QueryPerformanceFrequency(&l); return l.QuadPart; }(); LARGE_INTEGER c; QueryPerformanceCounter(&c); return double(c.QuadPart) * 1000 / double(f); }

static const char kShader[] =
    "cbuffer C : register(b0) { float4 c; } float4 vs(uint i : SV_VertexID) : SV_Position { return c * i; } float4 ps() : SV_Target { return c; }";

struct Recorder { ComPtr<ID3D12CommandAllocator> alloc[3]; ComPtr<ID3D12GraphicsCommandList> list; ComPtr<ID3D12Resource> target; D3D12_CPU_DESCRIPTOR_HANDLE rtv{}; double ms = 0; };

static D3D12_RESOURCE_BARRIER change(ID3D12Resource* r, D3D12_RESOURCE_STATES a, D3D12_RESOURCE_STATES b) {
    D3D12_RESOURCE_BARRIER x{};
    x.Transition = {r, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, a, b};
    return x;
}

int main(int argc, char** argv) {
    const double seconds = argc > 1 ? std::atof(argv[1]) : 8;
    WNDCLASSW wc{};
    wc.lpfnWndProc = DefWindowProcW; wc.hInstance = GetModuleHandleW(nullptr); wc.lpszClassName = L"cost";
    RegisterClassW(&wc);
    const HWND window = CreateWindowW(L"cost", L"cost", WS_OVERLAPPEDWINDOW | WS_VISIBLE, 0, 0, W, H, nullptr, nullptr, wc.hInstance, nullptr);

    ComPtr<IDXGIFactory4> factory;
    HR(CreateDXGIFactory2(0, IID_PPV_ARGS(&factory)));
    ComPtr<IDXGIAdapter> warp;
    HR(factory->EnumWarpAdapter(IID_PPV_ARGS(&warp)));
    ComPtr<ID3D12Device> dev;
    HR(D3D12CreateDevice(warp.Get(), D3D_FEATURE_LEVEL_11_0, IID_PPV_ARGS(&dev)));
    ComPtr<ID3D12CommandQueue> queue;
    D3D12_COMMAND_QUEUE_DESC qd{};
    HR(dev->CreateCommandQueue(&qd, IID_PPV_ARGS(&queue)));
    DXGI_SWAP_CHAIN_DESC1 sd{};
    sd.Width = W; sd.Height = H; sd.Format = DXGI_FORMAT_R8G8B8A8_UNORM; sd.SampleDesc.Count = 1; sd.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT; sd.BufferCount = 3; sd.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
    ComPtr<IDXGISwapChain1> sc1;
    HR(factory->CreateSwapChainForHwnd(queue.Get(), window, &sd, nullptr, nullptr, &sc1));
    ComPtr<IDXGISwapChain3> sc;
    HR(sc1.As(&sc));

    const D3D12_DESCRIPTOR_RANGE range{D3D12_DESCRIPTOR_RANGE_TYPE_SRV, 4, 0, 0, 0};
    D3D12_ROOT_PARAMETER rp[2]{};
    rp[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS; rp[0].Constants.Num32BitValues = 4;
    rp[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE; rp[1].DescriptorTable = {1, &range};
    D3D12_ROOT_SIGNATURE_DESC rs{2, rp, 0, nullptr, D3D12_ROOT_SIGNATURE_FLAG_NONE};
    ComPtr<ID3DBlob> blob, vs, ps;
    HR(D3D12SerializeRootSignature(&rs, D3D_ROOT_SIGNATURE_VERSION_1, &blob, nullptr));
    ComPtr<ID3D12RootSignature> root;
    HR(dev->CreateRootSignature(0, blob->GetBufferPointer(), blob->GetBufferSize(), IID_PPV_ARGS(&root)));
    HR(D3DCompile(kShader, sizeof(kShader) - 1, nullptr, nullptr, nullptr, "vs", "vs_5_0", 0, 0, &vs, nullptr));
    HR(D3DCompile(kShader, sizeof(kShader) - 1, nullptr, nullptr, nullptr, "ps", "ps_5_0", 0, 0, &ps, nullptr));
    std::vector<ComPtr<ID3D12PipelineState>> pipelines(kPipelines);
    for (UINT i = 0; i < kPipelines; ++i) {
        D3D12_GRAPHICS_PIPELINE_STATE_DESC d{};
        d.pRootSignature = root.Get();
        d.VS = {vs->GetBufferPointer(), vs->GetBufferSize()}; d.PS = {ps->GetBufferPointer(), ps->GetBufferSize()};
        d.BlendState.RenderTarget[0].RenderTargetWriteMask = 15; d.SampleMask = ~0u;
        d.RasterizerState.FillMode = D3D12_FILL_MODE_SOLID; d.RasterizerState.CullMode = D3D12_CULL_MODE_NONE; d.RasterizerState.DepthBias = INT(i);
        d.DepthStencilState.DepthEnable = TRUE; d.DepthStencilState.DepthWriteMask = D3D12_DEPTH_WRITE_MASK_ALL; d.DepthStencilState.DepthFunc = D3D12_COMPARISON_FUNC_GREATER;
        d.PrimitiveTopologyType = D3D12_PRIMITIVE_TOPOLOGY_TYPE_TRIANGLE; d.NumRenderTargets = 1; d.RTVFormats[0] = DXGI_FORMAT_R16G16B16A16_FLOAT; d.DSVFormat = DXGI_FORMAT_D32_FLOAT; d.SampleDesc.Count = 1;
        HR(dev->CreateGraphicsPipelineState(&d, IID_PPV_ARGS(&pipelines[i])));
    }

    ComPtr<ID3D12DescriptorHeap> rtvs, dsvs;
    D3D12_DESCRIPTOR_HEAP_DESC hd{D3D12_DESCRIPTOR_HEAP_TYPE_RTV, 8, D3D12_DESCRIPTOR_HEAP_FLAG_NONE, 0};
    HR(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&rtvs)));
    hd = {D3D12_DESCRIPTOR_HEAP_TYPE_DSV, 1, D3D12_DESCRIPTOR_HEAP_FLAG_NONE, 0};
    HR(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&dsvs)));
    const auto texture = [&](DXGI_FORMAT f, D3D12_RESOURCE_FLAGS flags, D3D12_RESOURCE_STATES state) {
        D3D12_HEAP_PROPERTIES hp{D3D12_HEAP_TYPE_DEFAULT};
        D3D12_RESOURCE_DESC d{};
        d.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D; d.Width = W; d.Height = H; d.DepthOrArraySize = d.MipLevels = 1; d.Format = f; d.SampleDesc.Count = 1; d.Flags = flags;
        ComPtr<ID3D12Resource> r;
        HR(dev->CreateCommittedResource(&hp, D3D12_HEAP_FLAG_NONE, &d, state, nullptr, IID_PPV_ARGS(&r)));
        return r;
    };
    const ComPtr<ID3D12Resource> depth = texture(DXGI_FORMAT_D32_FLOAT, D3D12_RESOURCE_FLAG_ALLOW_DEPTH_STENCIL, D3D12_RESOURCE_STATE_DEPTH_WRITE);
    const D3D12_CPU_DESCRIPTOR_HANDLE dsv = dsvs->GetCPUDescriptorHandleForHeapStart();
    dev->CreateDepthStencilView(depth.Get(), nullptr, dsv);
    // Every draw gets its textures copied into a table of its own, as engines do.
    ComPtr<ID3D12DescriptorHeap> store, tables;
    hd = {D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, 64, D3D12_DESCRIPTOR_HEAP_FLAG_NONE, 0};
    HR(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&store)));
    hd = {D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, kThreads * 3 * kDraws * 4, D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE, 0};
    HR(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&tables)));
    const UINT step = dev->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
    const D3D12_CPU_DESCRIPTOR_HANDLE stored = store->GetCPUDescriptorHandleForHeapStart(), own = tables->GetCPUDescriptorHandleForHeapStart();
    const D3D12_GPU_DESCRIPTOR_HANDLE seen = tables->GetGPUDescriptorHandleForHeapStart();
    D3D12_SHADER_RESOURCE_VIEW_DESC none{};
    none.Format = DXGI_FORMAT_R8G8B8A8_UNORM; none.ViewDimension = D3D12_SRV_DIMENSION_TEXTURE2D; none.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING; none.Texture2D.MipLevels = 1;
    for (UINT i = 0; i < 64; ++i) dev->CreateShaderResourceView(nullptr, &none, {stored.ptr + SIZE_T(i) * step});
    Recorder rec[kThreads + 1];
    for (UINT t = 0; t <= kThreads; ++t) {
        for (auto& a : rec[t].alloc) HR(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&a)));
        HR(dev->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, rec[t].alloc[0].Get(), nullptr, IID_PPV_ARGS(&rec[t].list)));
        HR(rec[t].list->Close());
        rec[t].rtv = rtvs->GetCPUDescriptorHandleForHeapStart();
        rec[t].rtv.ptr += SIZE_T(t) * dev->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_RTV);
        if (t == kThreads) break;
        rec[t].target = texture(DXGI_FORMAT_R16G16B16A16_FLOAT, D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET, D3D12_RESOURCE_STATE_RENDER_TARGET);
        dev->CreateRenderTargetView(rec[t].target.Get(), nullptr, rec[t].rtv);
    }
    ComPtr<ID3D12Fence> fence;
    HR(dev->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence)));
    UINT64 value = 0;

    const auto record = [&](Recorder& r, UINT64 frame) {
        const UINT first = (UINT(&r - rec) * 3 + UINT(frame % 3)) * kDraws * 4;
        HR(r.alloc[frame % 3]->Reset());
        const double from = now();
        ID3D12GraphicsCommandList* l = r.list.Get();
        HR(l->Reset(r.alloc[frame % 3].Get(), nullptr));
        ID3D12DescriptorHeap* heaps[] = {tables.Get()};
        l->SetDescriptorHeaps(1, heaps);
        l->SetGraphicsRootSignature(root.Get());
        l->IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        const D3D12_VIEWPORT v{0, 0, float(W), float(H), 0, 1};
        const D3D12_RECT box{0, 0, LONG(W), LONG(H)};
        l->RSSetViewports(1, &v);
        l->RSSetScissorRects(1, &box);
        for (UINT i = 0; i < kDraws; ++i) {
            if (i % kBatch == 0) {
                const auto a = change(r.target.Get(), D3D12_RESOURCE_STATE_RENDER_TARGET, D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE), b = change(r.target.Get(), D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE, D3D12_RESOURCE_STATE_RENDER_TARGET);
                l->ResourceBarrier(1, &a);
                l->ResourceBarrier(1, &b);
                l->OMSetRenderTargets(1, &r.rtv, FALSE, &dsv);
            }
            l->SetPipelineState(pipelines[(i * 7) % kPipelines].Get());
            const float c[4] = {float(i), 0, 0, 1};
            l->SetGraphicsRoot32BitConstants(0, 4, c, 0);
            dev->CopyDescriptorsSimple(4, {own.ptr + SIZE_T(first + i * 4) * step}, {stored.ptr + SIZE_T(i % 60) * step}, D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
            l->SetGraphicsRootDescriptorTable(1, {seen.ptr + UINT64(first + i * 4) * step});
            l->DrawInstanced(300, 1, 0, 0);
        }
        HR(l->Close());
        r.ms = now() - from;
    };

    std::vector<double> times;
    const double start = now();
    for (UINT64 frame = 0; now() - start < seconds * 1000; ++frame) {
        for (MSG m; PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE);) DispatchMessageW(&m);
        std::thread threads[kThreads];
        for (UINT t = 0; t < kThreads; ++t) threads[t] = std::thread(record, std::ref(rec[t]), frame);
        for (auto& t : threads) t.join();
        double sum = 0;
        for (UINT t = 0; t < kThreads; ++t) sum += rec[t].ms;
        if (now() - start > seconds * 500) times.push_back(sum);   // the first half is for the add-ons to read their settings

        Recorder& last = rec[kThreads];
        ComPtr<ID3D12Resource> back;
        HR(sc->GetBuffer(sc->GetCurrentBackBufferIndex(), IID_PPV_ARGS(&back)));
        dev->CreateRenderTargetView(back.Get(), nullptr, last.rtv);
        HR(last.alloc[frame % 3]->Reset());
        HR(last.list->Reset(last.alloc[frame % 3].Get(), nullptr));
        const auto a = change(back.Get(), D3D12_RESOURCE_STATE_PRESENT, D3D12_RESOURCE_STATE_RENDER_TARGET), b = change(back.Get(), D3D12_RESOURCE_STATE_RENDER_TARGET, D3D12_RESOURCE_STATE_PRESENT);
        const float black[4] = {};
        last.list->ResourceBarrier(1, &a);
        last.list->ClearRenderTargetView(last.rtv, black, 0, nullptr);
        last.list->ResourceBarrier(1, &b);
        HR(last.list->Close());
        ID3D12CommandList* lists[] = {last.list.Get()};
        queue->ExecuteCommandLists(1, lists);
        HR(sc->Present(0, 0));
        HR(queue->Signal(fence.Get(), ++value));
        while (fence->GetCompletedValue() < value) SwitchToThread();
    }
    if (times.size() < 20) { std::printf("FAILED only %zu frames\n", times.size()); return 2; }
    std::sort(times.begin(), times.end());
    std::printf("ns per draw: %.1f  (%zu frames, %u draws each)\n", times[times.size() / 2] * 1e6 / (kThreads * kDraws), times.size(), kThreads * kDraws);
    std::fflush(stdout);
    TerminateProcess(GetCurrentProcess(), 0);   // closing down isn't what is tested here
}
