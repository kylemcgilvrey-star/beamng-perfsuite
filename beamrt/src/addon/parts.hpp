#pragma once
// Which graphics mods are in the game right now. Read only: nothing here changes any of them.
#include "log.hpp"
#include <psapi.h>
#include <vector>

namespace brt {

struct Part { std::string name, version, path; int order = 0; };

inline std::string file_version(const std::wstring& path) {
    // Not through version.dll: that name belongs to the DLSS 5 mod's loader in this folder.
    using Size = DWORD(WINAPI*)(DWORD, LPCWSTR, LPDWORD);
    using Info = BOOL(WINAPI*)(DWORD, LPCWSTR, DWORD, DWORD, LPVOID);
    using Query = BOOL(WINAPI*)(LPCVOID, LPCWSTR, LPVOID*, PUINT);
    static const HMODULE k = GetModuleHandleW(L"kernelbase.dll");
    static const auto size = reinterpret_cast<Size>(reinterpret_cast<void*>(GetProcAddress(k, "GetFileVersionInfoSizeExW")));
    static const auto info = reinterpret_cast<Info>(reinterpret_cast<void*>(GetProcAddress(k, "GetFileVersionInfoExW")));
    static const auto query = reinterpret_cast<Query>(reinterpret_cast<void*>(GetProcAddress(k, "VerQueryValueW")));
    if (!size || !info || !query) return "?";
    DWORD zero = 0;
    const DWORD n = size(0, path.c_str(), &zero);
    std::vector<uint8_t> b(n);
    VS_FIXEDFILEINFO* f = nullptr;
    UINT len = 0;
    if (!n || !info(0, path.c_str(), 0, n, b.data()) || !query(b.data(), L"\\", reinterpret_cast<void**>(&f), &len) || !f) return "?";
    char t[48];
    std::snprintf(t, sizeof(t), "%u.%u.%u.%u", unsigned(HIWORD(f->dwFileVersionMS)), unsigned(LOWORD(f->dwFileVersionMS)), unsigned(HIWORD(f->dwFileVersionLS)), unsigned(LOWORD(f->dwFileVersionLS)));
    return t;
}

inline std::vector<Part> parts() {
    std::vector<Part> out;
    HMODULE m[1024];
    DWORD bytes = 0;
    if (!K32EnumProcessModules(GetCurrentProcess(), m, sizeof(m), &bytes)) return out;
    for (DWORD i = 0; i < std::min<DWORD>(bytes / sizeof(HMODULE), 1024); ++i) {
        wchar_t p[MAX_PATH * 2] = {};
        GetModuleFileNameW(m[i], p, MAX_PATH * 2);
        const std::wstring path = p, name = path.substr(path.find_last_of(L"\\/") + 1);
        std::wstring low = name;
        for (auto& c : low) c = wchar_t(towlower(c));
        const auto has = [&](const wchar_t* t) { return low.find(t) != std::wstring::npos; };
        const bool in_game = path.compare(0, pfs::exe_folder().size(), pfs::exe_folder()) == 0;
        if (has(L"nvngx") || low.rfind(L"sl.", 0) == 0 || has(L".addon64") || has(L"optiscaler") || has(L"renodx") || has(L"beamngnative") || has(L"nvlowlatency") ||
            (in_game && (low == L"dxgi.dll" || low == L"d3d12.dll" || low == L"version.dll" || low == L"winmm.dll" || low == L"dbghelp.dll")))
            out.push_back({utf8(name), file_version(path), utf8(path), int(i)});
    }
    return out;
}

inline const Part* find_part(const std::vector<Part>& all, const char* text) {
    for (const auto& p : all) {
        std::string low = p.name;
        for (auto& c : low) c = char(std::tolower(static_cast<unsigned char>(c)));
        if (low.find(text) != std::string::npos) return &p;
    }
    return nullptr;
}
inline const Part* find_warp(const std::vector<Part>& all) {
    for (const auto& p : all) {
        std::string low = p.name;
        for (auto& c : low) c = char(std::tolower(static_cast<unsigned char>(c)));
        if (low.find(".addon64") != std::string::npos && low.find("warp") != std::string::npos) return &p;
    }
    return nullptr;
}

}  // namespace brt
