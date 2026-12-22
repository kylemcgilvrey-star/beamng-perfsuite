#pragma once
// Finds <BeamNG user folder>\settings\perfsuite\ from inside the game, and small file helpers. Shared by both add-ons.
#include <windows.h>
#include <shlobj.h>
#include <knownfolders.h>
#include <cstdint>
#include <string>
#include <vector>

namespace pfs {

inline std::wstring exe_folder() {
    wchar_t p[MAX_PATH * 2] = {};
    GetModuleFileNameW(nullptr, p, MAX_PATH * 2);
    std::wstring s = p;
    const size_t i = s.find_last_of(L"\\/");
    return i == std::wstring::npos ? std::wstring() : s.substr(0, i + 1);
}

inline bool in_beamng() {
    wchar_t p[MAX_PATH * 2] = {};
    GetModuleFileNameW(nullptr, p, MAX_PATH * 2);
    std::wstring s = p;
    for (auto& c : s) c = wchar_t(towlower(c));
    return s.find(L"beamng.drive") != std::wstring::npos;
}

inline uint64_t write_time(const std::wstring& path) {
    WIN32_FILE_ATTRIBUTE_DATA d;
    if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &d)) return 0;
    return (uint64_t(d.ftLastWriteTime.dwHighDateTime) << 32) | d.ftLastWriteTime.dwLowDateTime;
}

inline bool read_file(const std::wstring& path, std::string& out) {
    const HANDLE f = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
    if (f == INVALID_HANDLE_VALUE) return false;
    LARGE_INTEGER size{};
    bool ok = GetFileSizeEx(f, &size) && size.QuadPart > 0 && size.QuadPart < 1 << 20;
    if (ok) {
        out.resize(size_t(size.QuadPart));
        DWORD got = 0;
        ok = ReadFile(f, &out[0], DWORD(out.size()), &got, nullptr) && got == out.size();
    }
    CloseHandle(f);
    return ok;
}

// Through a temporary file, so the reader never sees half of it.
inline bool write_file(const std::wstring& path, const std::string& text) {
    const std::wstring tmp = path + L".tmp";
    const HANDLE f = CreateFileW(tmp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (f == INVALID_HANDLE_VALUE) return false;
    DWORD n = 0;
    const bool ok = WriteFile(f, text.data(), DWORD(text.size()), &n, nullptr) && n == text.size();
    CloseHandle(f);
    if (ok && MoveFileExW(tmp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING)) return true;
    DeleteFileW(tmp.c_str());
    return false;
}

// The folder in which the Lua mod last wrote `request`; empty until it has. startup.ini can move the user folder.
inline std::wstring find_folder(const wchar_t* request, const wchar_t* settings = L"settings\\perfsuite\\") {
    const std::wstring root = exe_folder() + L"..\\";
    std::vector<std::wstring> bases;
    wchar_t user[MAX_PATH] = {};
    GetPrivateProfileStringW(L"filesystem", L"UserPath", L"", user, MAX_PATH, (root + L"startup.ini").c_str());
    if (user[0]) {
        std::wstring u = user;
        if (u.back() != L'\\' && u.back() != L'/') u += L'\\';
        bases.push_back(u.size() > 1 && u[1] == L':' ? u : root + u);
    }
    PWSTR local = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &local)) && local)
        bases.push_back(std::wstring(local) + L"\\BeamNG\\BeamNG.drive\\");
    CoTaskMemFree(local);
    std::wstring best;
    uint64_t newest = 0;
    const auto consider = [&](const std::wstring& dir) {
        const std::wstring folder = dir + settings;
        const uint64_t t = write_time(folder + request);
        if (t > newest) { newest = t; best = folder; }
    };
    for (const auto& base : bases) {
        consider(base);
        WIN32_FIND_DATAW fd;
        const HANDLE h = FindFirstFileW((base + L"*").c_str(), &fd);
        if (h == INVALID_HANDLE_VALUE) continue;
        do {
            if ((fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) && fd.cFileName[0] != L'.') consider(base + fd.cFileName + L"\\");
        } while (FindNextFileW(h, &fd));
        FindClose(h);
    }
    return best;
}

}  // namespace pfs
