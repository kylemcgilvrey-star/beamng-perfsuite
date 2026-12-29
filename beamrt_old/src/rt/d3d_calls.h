#pragma once
// Methods that return a struct. MinGW (used for the self-test on Linux) calls them differently from MSVC.
#if defined(__MINGW32__)
#include <initguid.h>
#endif
#include <d3d12.h>
#if defined(__MINGW32__)
#define BRT_UUID(T) template <> inline const GUID& __mingw_uuidof<T>() { return IID_##T; }
BRT_UUID(ID3D12Resource) BRT_UUID(ID3D12Device) BRT_UUID(ID3D12Device5) BRT_UUID(ID3D12CommandQueue) BRT_UUID(ID3D12CommandAllocator)
BRT_UUID(ID3D12GraphicsCommandList) BRT_UUID(ID3D12GraphicsCommandList4) BRT_UUID(ID3D12Fence) BRT_UUID(ID3D12RootSignature)
BRT_UUID(ID3D12PipelineState) BRT_UUID(ID3D12DescriptorHeap) BRT_UUID(ID3D12QueryHeap)
#undef BRT_UUID
#endif
namespace brt {
#if defined(_MSC_VER) || !defined(_WIN32)
inline D3D12_RESOURCE_DESC desc_of(ID3D12Resource* r) { return r->GetDesc(); }
inline D3D12_CPU_DESCRIPTOR_HANDLE cpu_start(ID3D12DescriptorHeap* h) { return h->GetCPUDescriptorHandleForHeapStart(); }
inline UINT64 allocation_size(ID3D12Device* d, const D3D12_RESOURCE_DESC& r) { return d->GetResourceAllocationInfo(0, 1, &r).SizeInBytes; }
#else
inline D3D12_RESOURCE_DESC desc_of(ID3D12Resource* r) { D3D12_RESOURCE_DESC d; r->GetDesc(&d); return d; }
inline D3D12_CPU_DESCRIPTOR_HANDLE cpu_start(ID3D12DescriptorHeap* h) { D3D12_CPU_DESCRIPTOR_HANDLE c; h->GetCPUDescriptorHandleForHeapStart(&c); return c; }
inline UINT64 allocation_size(ID3D12Device* d, const D3D12_RESOURCE_DESC& r) { D3D12_RESOURCE_ALLOCATION_INFO i; d->GetResourceAllocationInfo(&i, 0, 1, &r); return i.SizeInBytes; }
#endif
}  // namespace brt
